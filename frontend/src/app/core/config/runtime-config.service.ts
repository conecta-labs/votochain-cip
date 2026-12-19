import { Injectable, computed, signal } from '@angular/core';
import {
  ChainConfig,
  FALLBACK_CHAIN,
  FALLBACK_RUNTIME_CONFIG,
  RuntimeConfig,
} from './runtime-config.models';

/**
 * Configuración pública de runtime cargada desde `/config.json` antes del
 * bootstrap. Nunca contiene secretos, tokens ni claves privadas.
 */
@Injectable({ providedIn: 'root' })
export class RuntimeConfigService {
  private readonly state = signal<RuntimeConfig | null>(null);
  private readonly loadErrorState = signal<string | null>(null);
  private loadPromise: Promise<void> | null = null;

  readonly config = computed<RuntimeConfig>(() => this.state() ?? FALLBACK_RUNTIME_CONFIG);
  readonly loadError = this.loadErrorState.asReadonly();
  readonly loaded = computed(() => this.state() !== null);
  readonly dataSource = computed(() => this.config().dataSource);
  readonly isTemporaryDemo = computed(() => this.dataSource() === 'temporary-demo');
  readonly chain = computed<ChainConfig>(() => this.config().chain);
  readonly apiUrl = computed(() => trimTrailingSlash(this.config().apiUrl));
  readonly explorerBaseUrl = computed(() => trimTrailingSlash(this.config().chain.explorerBaseUrl));

  load(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = this.fetchConfig();
    }
    return this.loadPromise;
  }

  /** Snapshot síncrono para servicios construidos después del bootstrap. */
  snapshot(): RuntimeConfig {
    return this.config();
  }

  explorerTxUrl(hash: string | null | undefined): string | null {
    return this.explorerUrl('tx', hash);
  }

  explorerAddressUrl(address: string | null | undefined): string | null {
    return this.explorerUrl('address', address);
  }

  private explorerUrl(kind: 'tx' | 'address', value: string | null | undefined): string | null {
    const base = this.explorerBaseUrl();
    if (!base || !value) return null;
    return `${base}/${kind}/${encodeURIComponent(value)}`;
  }

  private async fetchConfig(): Promise<void> {
    let error: string | null = null;
    try {
      const url = new URL('config.json', document.baseURI).toString();
      const response = await fetch(url, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const raw: unknown = await response.json();
      const parsed = parseRuntimeConfig(raw);
      if (parsed.dataSource === 'temporary-demo' && !parsed.allowTemporaryDemo) {
        error =
          'El modo demostración temporal está deshabilitado por configuración; se usará el modo integrado.';
        this.state.set({ ...parsed, dataSource: 'api' });
        this.loadErrorState.set(error);
        return;
      }
      this.state.set(parsed);
      this.loadErrorState.set(null);
      return;
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : 'respuesta inválida';
      error = `No se pudo cargar config.json (${detail}). Se usarán valores seguros por defecto.`;
    }
    this.state.set(FALLBACK_RUNTIME_CONFIG);
    this.loadErrorState.set(error);
  }
}

/** Normaliza y valida la configuración pública. Lanza Error si es inválida. */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  if (!isRecord(raw)) throw new Error('La configuración debe ser un objeto JSON.');
  const dataSource = raw['dataSource'] === 'temporary-demo' ? 'temporary-demo' : 'api';
  const apiUrl = optionalString(raw['apiUrl']) || FALLBACK_RUNTIME_CONFIG.apiUrl;
  const rawChain = isRecord(raw['chain']) ? raw['chain'] : {};
  const chainId = Number(rawChain['chainId']);
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new Error('chain.chainId debe ser un entero positivo.');
  }
  const rawCurrency = isRecord(rawChain['nativeCurrency']) ? rawChain['nativeCurrency'] : {};
  const chain: ChainConfig = {
    chainId,
    chainName: optionalString(rawChain['chainName']) || FALLBACK_CHAIN.chainName,
    rpcUrl: optionalString(rawChain['rpcUrl']) || FALLBACK_CHAIN.rpcUrl,
    contractAddress: optionalString(rawChain['contractAddress']),
    credentialContractAddress: optionalString(rawChain['credentialContractAddress']),
    explorerBaseUrl: trimTrailingSlash(optionalString(rawChain['explorerBaseUrl'])),
    nativeCurrency: {
      name: optionalString(rawCurrency['name']) || 'Ether',
      symbol: optionalString(rawCurrency['symbol']) || 'ETH',
      decimals: Number.isInteger(Number(rawCurrency['decimals']))
        ? Number(rawCurrency['decimals'])
        : 18,
    },
  };
  return {
    dataSource,
    allowTemporaryDemo: raw['allowTemporaryDemo'] === true,
    apiUrl: trimTrailingSlash(apiUrl),
    chain,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}
