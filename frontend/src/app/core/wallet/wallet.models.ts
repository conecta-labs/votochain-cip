import { AppError } from '../errors/app-error';

export type WalletStatus = 'unavailable' | 'disconnected' | 'connecting' | 'connected';

export type WalletErrorCode =
  | 'WALLET_NOT_INSTALLED'
  | 'WALLET_REQUEST_PENDING'
  | 'WALLET_REJECTED'
  | 'WALLET_WRONG_CHAIN'
  | 'WALLET_UNSUPPORTED_CHAIN'
  | 'WALLET_ACCOUNT_CHANGED'
  | 'WALLET_NO_ACCOUNT'
  | 'WALLET_LOCKED'
  | 'WALLET_UNAVAILABLE'
  | 'WALLET_SIGNATURE_INVALID'
  | 'WALLET_UNKNOWN';

export class WalletError extends AppError {
  constructor(
    override readonly code: WalletErrorCode,
    message: string,
    cause?: unknown,
  ) {
    super(code, message, undefined, cause);
    this.name = 'WalletError';
  }
}

export interface WalletRpcError {
  code?: number | string;
  message?: string;
  data?: unknown;
}
