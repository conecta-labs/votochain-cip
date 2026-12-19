import { TestBed } from '@angular/core/testing';
import { Wallet, getBytes, verifyMessage } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { WalletError } from './wallet.models';
import { WalletService, parseChainId, toChainHex } from './wallet.service';

type Listener = (...args: unknown[]) => void;

/** Clave efímera solo para la prueba; se genera en runtime y no se persiste. */
function ephemeralWallet(): Wallet {
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  return new Wallet(`0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`);
}

interface FakeProviderOptions {
  account: string;
  chainId: number;
}

function createFakeProvider(initial: FakeProviderOptions) {
  let account = initial.account;
  let chainId = initial.chainId;
  let connectError: unknown = null;
  let switchError: unknown = null;
  let signError: unknown = null;
  const listeners = new Map<string, Set<Listener>>();
  const calls: Array<{ method: string; params?: unknown }> = [];

  const provider = {
    isMetaMask: true,
    async request(args: { method: string; params?: unknown[] | object }): Promise<unknown> {
      calls.push({ method: args.method, params: args.params });
      switch (args.method) {
        case 'eth_accounts':
          return account ? [account] : [];
        case 'eth_requestAccounts':
          if (connectError) throw connectError;
          return [account];
        case 'eth_chainId':
          return toChainHex(chainId);
        case 'wallet_switchEthereumChain': {
          if (switchError) throw switchError;
          const first = (args.params as Array<{ chainId: string }>)[0];
          chainId = parseChainId(first.chainId);
          return null;
        }
        case 'wallet_addEthereumChain': {
          const first = (args.params as Array<{ chainId: string }>)[0];
          chainId = parseChainId(first.chainId);
          return null;
        }
        case 'personal_sign': {
          if (signError) throw signError;
          const [messageHex] = args.params as [string, string];
          // Usa una clave efímera generada en runtime; no hay claves en el repo.
          return ephemeral.signMessage(getBytes(messageHex));
        }
        default:
          throw new Error(`Método no simulado en el fake EIP-1193: ${args.method}`);
      }
    },
    on(event: string, listener: Listener): void {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },
    removeListener(event: string, listener: Listener): void {
      listeners.get(event)?.delete(listener);
    },
  };

  const ephemeral = ephemeralWallet();
  // La cuenta simulada debe coincidir con la clave efímera para firmar.
  account = ephemeral.address;

  return {
    provider,
    ephemeralWallet: ephemeral,
    calls,
    emit(event: string, ...args: unknown[]): void {
      listeners.get(event)?.forEach((listener) => listener(...args));
    },
    setAccount(next: string | null): void {
      account = next ?? '';
    },
    setChainId(next: number): void {
      chainId = next;
    },
    setConnectError(error: unknown): void {
      connectError = error;
    },
    setSwitchError(error: unknown): void {
      switchError = error;
    },
    setSignError(error: unknown): void {
      signError = error;
    },
  };
}

const runtimeStub = {
  chain: () => ({
    chainId: 31337,
    chainName: 'Hardhat Local',
    rpcUrl: 'http://127.0.0.1:8545',
    contractAddress: '',
    explorerBaseUrl: '',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  }),
};

function injectWallet(): WalletService {
  TestBed.configureTestingModule({
    providers: [WalletService, { provide: RuntimeConfigService, useValue: runtimeStub }],
  });
  return TestBed.inject(WalletService);
}

describe('WalletService (EIP-1193 / MetaMask)', () => {
  beforeEach(() => {
    delete (window as unknown as { ethereum?: unknown }).ethereum;
  });

  afterEach(() => {
    delete (window as unknown as { ethereum?: unknown }).ethereum;
  });

  it('informa billetera no instalada sin proveedor inyectado', async () => {
    const wallet = injectWallet();
    expect(wallet.available()).toBe(false);
    await expect(wallet.connect()).rejects.toMatchObject({ code: 'WALLET_NOT_INSTALLED' });
    expect(wallet.error()?.code).toBe('WALLET_NOT_INSTALLED');
  });

  it('conecta, lee chainId y reacciona a accountsChanged', async () => {
    const fake = createFakeProvider({ account: '', chainId: 31337 });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();

    const address = await wallet.connect();
    expect(address).toBe(fake.ephemeralWallet.address);
    expect(wallet.isConnected()).toBe(true);
    expect(wallet.isCorrectChain()).toBe(true);
    expect(wallet.hasWrongChain()).toBe(false);

    const other = ephemeralWallet().address;
    fake.emit('accountsChanged', [other]);
    expect(wallet.account()).toBe(other);
    expect(wallet.lastEvent()).toBe('accountsChanged');

    fake.emit('accountsChanged', []);
    expect(wallet.account()).toBeNull();
    expect(wallet.status()).toBe('disconnected');
  });

  it('detecta red incorrecta y cambia a la red configurada', async () => {
    const fake = createFakeProvider({ account: '', chainId: 1 });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();
    await wallet.connect();
    expect(wallet.hasWrongChain()).toBe(true);

    await wallet.ensureCorrectChain();
    expect(wallet.chainId()).toBe(31337);
    expect(wallet.isCorrectChain()).toBe(true);
    expect(wallet.hasWrongChain()).toBe(false);
    const switchCall = fake.calls.find((call) => call.method === 'wallet_switchEthereumChain');
    expect(switchCall?.params).toEqual([{ chainId: '0x7a69' }]);
  });

  it('agrega la red con wallet_addEthereumChain cuando MetaMask responde 4902', async () => {
    const fake = createFakeProvider({ account: '', chainId: 1 });
    fake.setSwitchError({ code: 4902, message: 'Unrecognized chain ID' });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();
    await wallet.connect();

    await wallet.ensureCorrectChain();
    const addCall = fake.calls.find((call) => call.method === 'wallet_addEthereumChain');
    expect(addCall).toBeTruthy();
    const params = (addCall?.params as Array<Record<string, unknown>>)[0];
    expect(params['chainName']).toBe('Hardhat Local');
    expect(params['rpcUrls']).toEqual(['http://127.0.0.1:8545']);
    expect(wallet.isCorrectChain()).toBe(true);
  });

  it('maneja rechazo de cambio de red (4001) sin marcar red correcta', async () => {
    const fake = createFakeProvider({ account: '', chainId: 1 });
    fake.setSwitchError({ code: 4001, message: 'User rejected' });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();
    await wallet.connect();

    await expect(wallet.ensureCorrectChain()).rejects.toMatchObject({ code: 'WALLET_REJECTED' });
    expect(wallet.isCorrectChain()).toBe(false);
    expect(wallet.error()?.code).toBe('WALLET_REJECTED');
  });

  it('maneja rechazo de conexión y solicitud pendiente', async () => {
    const fake = createFakeProvider({ account: '', chainId: 31337 });
    fake.setConnectError({ code: 4001, message: 'User rejected' });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();

    await expect(wallet.connect()).rejects.toMatchObject({ code: 'WALLET_REJECTED' });
    expect(wallet.status()).toBe('disconnected');

    fake.setConnectError({ code: -32002, message: 'Request already pending' });
    await expect(wallet.connect()).rejects.toMatchObject({ code: 'WALLET_REQUEST_PENDING' });
  });

  it('maneja MetaMask bloqueada o extensión no disponible', async () => {
    const fake = createFakeProvider({ account: '', chainId: 31337 });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();

    fake.setConnectError({ code: -32603, message: 'MetaMask is locked' });
    await expect(wallet.connect()).rejects.toMatchObject({ code: 'WALLET_LOCKED' });

    fake.setConnectError({ code: -32603, message: 'Extension context invalidated' });
    await expect(wallet.connect()).rejects.toMatchObject({ code: 'WALLET_UNAVAILABLE' });
  });

  it('firma el desafío con la cuenta conectada y valida la firma recuperada', async () => {
    const fake = createFakeProvider({ account: '', chainId: 31337 });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();
    await wallet.connect();

    const message = 'VotoChain CIP · desafío de vinculación · nonce 123';
    const result = await wallet.signMessage(message);
    expect(result.address).toBe(fake.ephemeralWallet.address);
    expect(verifyMessage(message, result.signature)).toBe(fake.ephemeralWallet.address);
  });

  it('propaga rechazo de firma y detecta cambio de cuenta antes de firmar', async () => {
    const fake = createFakeProvider({ account: '', chainId: 31337 });
    (window as unknown as { ethereum?: unknown }).ethereum = fake.provider;
    const wallet = injectWallet();
    await wallet.connect();

    fake.setSignError({ code: 4001, message: 'User rejected' });
    await expect(wallet.signMessage('desafío')).rejects.toMatchObject({ code: 'WALLET_REJECTED' });

    fake.setSignError(null);
    fake.setAccount(ephemeralWallet().address);
    await expect(wallet.signMessage('desafío')).rejects.toMatchObject({ code: 'WALLET_ACCOUNT_CHANGED' });
  });

  it('parsea chainId hexadecimal/decimal y construye hex', () => {
    expect(parseChainId('0x7a69')).toBe(31337);
    expect(parseChainId('31337')).toBe(31337);
    expect(toChainHex(31337)).toBe('0x7a69');
    expect(() => parseChainId('no-es-red')).toThrow(WalletError);
    expect(() => parseChainId(0)).toThrow(WalletError);
  });
});
