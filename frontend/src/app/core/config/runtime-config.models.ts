export type DataSourceMode = 'api' | 'temporary-demo';

export interface NativeCurrencyConfig {
  name: string;
  symbol: string;
  decimals: number;
}

export interface ChainConfig {
  chainId: number;
  chainName: string;
  rpcUrl: string;
  contractAddress: string;
  /** Dirección del SBT VotoChainCredential (se puede omitir y resolver vía credentialContract()). */
  credentialContractAddress: string;
  explorerBaseUrl: string;
  nativeCurrency: NativeCurrencyConfig;
}

export interface RuntimeConfig {
  dataSource: DataSourceMode;
  allowTemporaryDemo: boolean;
  apiUrl: string;
  chain: ChainConfig;
}

export const FALLBACK_CHAIN: ChainConfig = {
  chainId: 31337,
  chainName: 'Red EVM local',
  rpcUrl: 'http://127.0.0.1:8545',
  contractAddress: '',
  credentialContractAddress: '',
  explorerBaseUrl: '',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
};

export const FALLBACK_RUNTIME_CONFIG: RuntimeConfig = {
  dataSource: 'api',
  allowTemporaryDemo: false,
  apiUrl: 'http://localhost:8000/api/v1',
  chain: FALLBACK_CHAIN,
};
