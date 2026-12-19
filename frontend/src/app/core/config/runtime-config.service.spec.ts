import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRuntimeConfig, RuntimeConfigService } from './runtime-config.service';

const RAW = {
  dataSource: 'temporary-demo',
  allowTemporaryDemo: true,
  apiUrl: 'http://localhost:8000/api/v1/',
  chain: {
    chainId: 31337,
    chainName: 'Hardhat Local',
    rpcUrl: 'http://127.0.0.1:8545',
    contractAddress: '',
    credentialContractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
    explorerBaseUrl: 'https://explorer.example/',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  },
};

describe('parseRuntimeConfig', () => {
  it('normaliza la configuración pública y quita slash final', () => {
    const parsed = parseRuntimeConfig(RAW);
    expect(parsed.dataSource).toBe('temporary-demo');
    expect(parsed.allowTemporaryDemo).toBe(true);
    expect(parsed.apiUrl).toBe('http://localhost:8000/api/v1');
    expect(parsed.chain.chainId).toBe(31337);
    expect(parsed.chain.explorerBaseUrl).toBe('https://explorer.example');
    expect(parsed.chain.credentialContractAddress).toBe('0x5FbDB2315678afecb367f032d93F642f64180aa3');
  });

  it('rechaza chainId inválido y valores no-objeto', () => {
    expect(() => parseRuntimeConfig({ chain: { chainId: 'abc' } })).toThrow(/chainId/);
    expect(() => parseRuntimeConfig({ chain: { chainId: 0 } })).toThrow(/chainId/);
    expect(() => parseRuntimeConfig(null)).toThrow(/objeto JSON/);
  });

  it('usa valores seguros por defecto para campos opcionales', () => {
    const parsed = parseRuntimeConfig({ chain: { chainId: 1 } });
    expect(parsed.dataSource).toBe('api');
    expect(parsed.allowTemporaryDemo).toBe(false);
    expect(parsed.apiUrl).toBe('http://localhost:8000/api/v1');
    expect(parsed.chain.nativeCurrency.symbol).toBe('ETH');
  });
});

describe('RuntimeConfigService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('carga config.json y construye URLs de explorador solo si está configurado', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => RAW } as unknown as Response),
    );
    const service = TestBed.inject(RuntimeConfigService);
    await service.load();
    expect(service.isTemporaryDemo()).toBe(true);
    expect(service.chain().chainId).toBe(31337);
    expect(service.explorerTxUrl('0xabc')).toBe('https://explorer.example/tx/0xabc');
    expect(service.explorerAddressUrl('0x123')).toBe('https://explorer.example/address/0x123');
  });

  it('deshabilita el modo demo si allowTemporaryDemo no está permitido', async () => {
    const raw = { ...RAW, allowTemporaryDemo: false };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => raw } as unknown as Response),
    );
    const service = TestBed.inject(RuntimeConfigService);
    await service.load();
    expect(service.isTemporaryDemo()).toBe(false);
    expect(service.loadError()).toMatch(/deshabilitado/);
  });

  it('cae a configuración segura si config.json no está disponible', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 } as Response));
    const service = TestBed.inject(RuntimeConfigService);
    await service.load();
    expect(service.isTemporaryDemo()).toBe(false);
    expect(service.loadError()).toMatch(/HTTP 404/);
    expect(service.explorerTxUrl('0xabc')).toBeNull();
  });
});
