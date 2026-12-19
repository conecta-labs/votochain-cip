import { Injectable, computed, inject, signal } from '@angular/core';
import { BrowserProvider, verifyMessage, type Eip1193Provider } from 'ethers';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { WalletError, WalletRpcError, WalletStatus } from './wallet.models';

interface InjectedProvider {
  isMetaMask?: boolean;
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

/**
 * Wrapper EIP-1193 / MetaMask. No custodia claves ni las envía al backend:
 * solo solicita cuentas, red y firmas (`personal_sign`) al proveedor inyectado.
 */
@Injectable({ providedIn: 'root' })
export class WalletService {
  private readonly runtime = inject(RuntimeConfigService);
  private provider: InjectedProvider | null = null;
  private listenersAttached = false;

  private readonly statusState = signal<WalletStatus>('disconnected');
  private readonly accountsState = signal<string[]>([]);
  private readonly chainIdState = signal<number | null>(null);
  private readonly errorState = signal<WalletError | null>(null);
  private readonly lastEventState = signal<string>('');

  readonly status = this.statusState.asReadonly();
  readonly accounts = this.accountsState.asReadonly();
  readonly account = computed(() => this.accountsState()[0] ?? null);
  readonly chainId = this.chainIdState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly lastEvent = this.lastEventState.asReadonly();
  readonly isConnected = computed(() => this.statusState() === 'connected' && !!this.account());
  readonly configuredChainId = computed(() => this.runtime.chain().chainId);
  readonly isCorrectChain = computed(
    () => this.chainIdState() !== null && this.chainIdState() === this.configuredChainId(),
  );
  readonly hasWrongChain = computed(
    () => this.isConnected() && this.chainIdState() !== null && !this.isCorrectChain(),
  );

  private readonly availableState = signal(false);
  readonly available = this.availableState.asReadonly();

  constructor() {
    this.provider = this.detectProvider();
    this.availableState.set(this.provider !== null);
  }

  /** Reintenta conexión silenciosa con cuentas ya autorizadas (sin abrir MetaMask). */
  async trySilentReconnect(): Promise<void> {
    const provider = this.ensureProvider();
    if (!provider) return;
    try {
      const rawAccounts = await provider.request({ method: 'eth_accounts' });
      const accounts = normalizeAccounts(rawAccounts);
      if (accounts.length === 0) return;
      const rawChain = await provider.request({ method: 'eth_chainId' });
      this.accountsState.set(accounts);
      this.chainIdState.set(parseChainId(rawChain));
      this.statusState.set('connected');
      this.errorState.set(null);
      this.lastEventState.set('reconnected');
      this.attachListeners(provider);
    } catch {
      // La reconexión silenciosa es best-effort; no bloquea el arranque.
    }
  }

  async connect(): Promise<string> {
    const provider = this.ensureProvider();
    if (!provider) {
      const error = new WalletError(
        'WALLET_NOT_INSTALLED',
        'No se detectó MetaMask. Instala la extensión o abre la app en un navegador compatible con EIP-1193.',
      );
      this.errorState.set(error);
      this.statusState.set('unavailable');
      throw error;
    }
    this.statusState.set('connecting');
    this.errorState.set(null);
    try {
      const rawAccounts = await provider.request({ method: 'eth_requestAccounts' });
      const accounts = normalizeAccounts(rawAccounts);
      if (accounts.length === 0) {
        throw new WalletError(
          'WALLET_NO_ACCOUNT',
          'MetaMask no devolvió ninguna cuenta. Desbloquea la billetera e inténtalo otra vez.',
        );
      }
      const rawChain = await provider.request({ method: 'eth_chainId' });
      this.accountsState.set(accounts);
      this.chainIdState.set(parseChainId(rawChain));
      this.statusState.set('connected');
      this.lastEventState.set('connected');
      this.attachListeners(provider);
      return accounts[0];
    } catch (cause) {
      const error = mapProviderError(cause, 'No se pudo conectar con MetaMask.');
      this.errorState.set(error);
      this.statusState.set(this.account() ? 'connected' : 'disconnected');
      throw error;
    }
  }

  disconnect(): void {
    this.accountsState.set([]);
    this.chainIdState.set(null);
    this.statusState.set(this.provider ? 'disconnected' : 'unavailable');
    this.errorState.set(null);
    this.lastEventState.set('disconnected');
  }

  clearError(): void {
    this.errorState.set(null);
  }

  /**
   * Asegura que MetaMask esté en la red configurada. Si la red no existe en la
   * billetera (4902), solicita agregarla con los parámetros públicos de config.
   */
  async ensureCorrectChain(): Promise<void> {
    const provider = this.ensureProvider();
    if (!provider) {
      throw new WalletError('WALLET_NOT_INSTALLED', 'No se detectó MetaMask en este navegador.');
    }
    const configured = this.runtime.chain();
    const targetHex = toChainHex(configured.chainId);
    try {
      const current = parseChainId(await provider.request({ method: 'eth_chainId' }));
      this.chainIdState.set(current);
      if (current === configured.chainId) {
        this.errorState.set(null);
        return;
      }
      try {
        await provider.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: targetHex }],
        });
      } catch (cause) {
        if (isUserRejection(cause)) {
          throw new WalletError('WALLET_REJECTED', 'Rechazaste el cambio de red en MetaMask.');
        }
        if (providerErrorCode(cause) === 4902) {
          const addParams: Record<string, unknown> = {
            chainId: targetHex,
            chainName: configured.chainName,
            rpcUrls: [configured.rpcUrl],
            nativeCurrency: configured.nativeCurrency,
          };
          if (configured.explorerBaseUrl) addParams['blockExplorerUrls'] = [configured.explorerBaseUrl];
          await provider.request({ method: 'wallet_addEthereumChain', params: [addParams] });
        } else {
          throw cause;
        }
      }
      const updated = parseChainId(await provider.request({ method: 'eth_chainId' }));
      this.chainIdState.set(updated);
      if (updated !== configured.chainId) {
        throw new WalletError(
          'WALLET_WRONG_CHAIN',
          `MetaMask sigue en otra red. Cambia manualmente a ${configured.chainName} (chainId ${configured.chainId}).`,
        );
      }
      this.errorState.set(null);
      this.lastEventState.set('chain-switched');
    } catch (cause) {
      if (cause instanceof WalletError) {
        this.errorState.set(cause);
        throw cause;
      }
      const error = isUserRejection(cause)
        ? new WalletError('WALLET_REJECTED', 'Rechazaste el cambio de red en MetaMask.')
        : new WalletError(
            'WALLET_UNSUPPORTED_CHAIN',
            `No se pudo cambiar MetaMask a ${configured.chainName} (chainId ${configured.chainId}). Puedes agregarla manualmente con el RPC configurado.`,
            cause,
          );
      this.errorState.set(error);
      throw error;
    }
  }

  /**
   * Firma un mensaje con la cuenta conectada. Se usa para el desafío de
   * vinculación de un solo uso; nunca se pide ni se maneja la clave privada.
   */
  async signMessage(message: string): Promise<{ address: string; signature: string }> {
    const provider = this.ensureProvider();
    if (!provider) {
      throw new WalletError('WALLET_NOT_INSTALLED', 'No se detectó MetaMask en este navegador.');
    }
    const expected = this.account();
    if (!expected) {
      throw new WalletError('WALLET_NO_ACCOUNT', 'Conecta tu billetera antes de firmar.');
    }
    try {
      const liveAccounts = normalizeAccounts(await provider.request({ method: 'eth_accounts' }));
      if (liveAccounts[0]?.toLowerCase() !== expected.toLowerCase()) {
        this.handleAccountsChanged(liveAccounts);
        throw new WalletError(
          'WALLET_ACCOUNT_CHANGED',
          'La cuenta activa cambió en MetaMask. Conecta y verifica la cuenta correcta antes de firmar.',
        );
      }
      const browserProvider = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await browserProvider.getSigner(expected);
      const signature = await signer.signMessage(message);
      const recovered = verifyMessage(message, signature);
      if (recovered.toLowerCase() !== expected.toLowerCase()) {
        throw new WalletError(
          'WALLET_SIGNATURE_INVALID',
          'La firma devuelta no corresponde a la cuenta conectada. Inténtalo nuevamente.',
        );
      }
      return { address: expected, signature };
    } catch (cause) {
      if (cause instanceof WalletError) {
        this.errorState.set(cause);
        throw cause;
      }
      const error = mapProviderError(
        cause,
        'No se pudo firmar el mensaje con MetaMask. Inténtalo nuevamente.',
      );
      this.errorState.set(error);
      throw error;
    }
  }

  /** Llamado por listeners de cuenta; permite reaccionar a cambios de cuenta. */
  private handleAccountsChanged(rawAccounts: unknown): void {
    const accounts = normalizeAccounts(rawAccounts);
    this.accountsState.set(accounts);
    this.lastEventState.set('accountsChanged');
    if (accounts.length === 0) {
      this.statusState.set('disconnected');
      this.chainIdState.set(null);
    } else {
      this.statusState.set('connected');
    }
  }

  private handleChainChanged(rawChainId: unknown): void {
    try {
      this.chainIdState.set(parseChainId(rawChainId));
    } catch {
      this.chainIdState.set(null);
    }
    this.lastEventState.set('chainChanged');
  }

  private handleDisconnect(): void {
    this.accountsState.set([]);
    this.chainIdState.set(null);
    this.statusState.set('disconnected');
    this.lastEventState.set('disconnect');
  }

  private attachListeners(provider: InjectedProvider): void {
    if (this.listenersAttached || typeof provider.on !== 'function') return;
    this.listenersAttached = true;
    provider.on('accountsChanged', (accounts: unknown) => this.handleAccountsChanged(accounts));
    provider.on('chainChanged', (chainId: unknown) => this.handleChainChanged(chainId));
    provider.on('disconnect', () => this.handleDisconnect());
  }

  private detectProvider(): InjectedProvider | null {
    if (typeof window === 'undefined') return null;
    const candidate = window.ethereum as InjectedProvider | undefined;
    return candidate && typeof candidate.request === 'function' ? candidate : null;
  }

  private ensureProvider(): InjectedProvider | null {
    if (!this.provider) this.provider = this.detectProvider();
    if (this.provider) {
      this.availableState.set(true);
      this.attachListeners(this.provider);
      if (this.statusState() === 'unavailable') this.statusState.set('disconnected');
    }
    return this.provider;
  }
}

function normalizeAccounts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const accounts: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(item)) continue;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      accounts.push(item);
    }
  }
  return accounts;
}

export function parseChainId(raw: unknown): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new WalletError('WALLET_UNKNOWN', 'MetaMask devolvió un chainId inválido.');
  }
  const trimmed = raw.trim();
  const parsed = trimmed.startsWith('0x') ? Number.parseInt(trimmed, 16) : Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new WalletError('WALLET_UNKNOWN', 'MetaMask devolvió un chainId inválido.');
  }
  return parsed;
}

export function toChainHex(chainId: number): string {
  return `0x${chainId.toString(16)}`;
}

function mapProviderError(cause: unknown, fallbackMessage: string): WalletError {
  if (cause instanceof WalletError) return cause;
  const rpc = (cause ?? {}) as WalletRpcError & { error?: { message?: string } };
  if (isUserRejection(cause)) {
    return new WalletError('WALLET_REJECTED', 'Rechazaste la solicitud en MetaMask. No se envió nada.', cause);
  }
  if (providerErrorCode(cause) === -32002) {
    return new WalletError(
      'WALLET_REQUEST_PENDING',
      'MetaMask ya tiene una solicitud pendiente. Abre la extensión, resuélvela e inténtalo de nuevo.',
      cause,
    );
  }
  const message =
    typeof rpc.message === 'string' && rpc.message.trim() ? rpc.message.trim().slice(0, 220) : fallbackMessage;
  const rawMessage = `${message} ${String(rpc.error?.message ?? '')}`;
  if (/locked|bloquead|unlock|desbloquea/i.test(rawMessage)) {
    return new WalletError(
      'WALLET_LOCKED',
      'MetaMask está bloqueada. Desbloquea la extensión con tu contraseña e inténtalo de nuevo.',
      cause,
    );
  }
  if (/extension|context invalidated|no disponible|blocked|bloqueada por el navegador/i.test(rawMessage)) {
    return new WalletError(
      'WALLET_UNAVAILABLE',
      'La extensión MetaMask no está disponible o fue bloqueada por el navegador. Revisa la extensión y recarga la página.',
      cause,
    );
  }
  return new WalletError('WALLET_UNKNOWN', message, cause);
}

function providerErrorCode(cause: unknown): number | string | undefined {
  const rpc = (cause ?? {}) as WalletRpcError & {
    error?: { code?: number | string };
    info?: { error?: { code?: number | string } };
  };
  return rpc.code ?? rpc.error?.code ?? rpc.info?.error?.code;
}

function isUserRejection(cause: unknown): boolean {
  const rpc = (cause ?? {}) as { code?: unknown; reason?: unknown };
  return (
    rpc.code === 'ACTION_REJECTED' ||
    rpc.reason === 'userRejected' ||
    Number(providerErrorCode(cause)) === 4001
  );
}
