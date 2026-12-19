import { Injectable, computed, inject, signal } from '@angular/core';
import { AppError, toAppError } from '../errors/app-error';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { ElectoralApi } from '../api/electoral-api';
import { AuthService } from '../auth/auth.service';
import { WalletService } from '../wallet/wallet.service';

export type WalletLinkStep = 'idle' | 'connecting' | 'challenge' | 'signing' | 'verifying';

/**
 * Vinculación de billetera con desafío nonce de un solo uso firmado con
 * MetaMask (`personal_sign`). La clave privada nunca sale de la billetera ni
 * llega al backend; la autorización definitiva la valida FastAPI.
 */
@Injectable({ providedIn: 'root' })
export class WalletLinkService {
  private readonly runtime = inject(RuntimeConfigService);
  private readonly wallet = inject(WalletService);
  private readonly api = inject(ElectoralApi);
  private readonly auth = inject(AuthService);

  private readonly stepState = signal<WalletLinkStep>('idle');
  private readonly errorState = signal<AppError | null>(null);

  readonly step = this.stepState.asReadonly();
  readonly linking = computed(() => this.stepState() !== 'idle');
  readonly error = this.errorState.asReadonly();

  clearError(): void {
    this.errorState.set(null);
  }

  async link(): Promise<boolean> {
    if (this.stepState() !== 'idle') return false;
    this.errorState.set(null);
    try {
      if (this.runtime.isTemporaryDemo()) {
        throw new AppError(
          'DEMO_READ_ONLY',
          'La vinculación de billetera requiere el backend real. El modo demostración temporal es solo lectura.',
        );
      }
      this.stepState.set('connecting');
      if (!this.wallet.isConnected()) {
        await this.wallet.connect();
      }
      const address = this.wallet.account();
      if (!address) {
        throw new AppError('WALLET_NOT_CONNECTED', 'Conecta tu billetera antes de vincularla.');
      }

      this.stepState.set('challenge');
      const challenge = await this.api.createWalletChallenge(address);
      if (challenge.address && challenge.address.toLowerCase() !== address.toLowerCase()) {
        throw new AppError(
          'CHALLENGE_MISMATCH',
          'El desafío recibido pertenece a otra dirección. Conecta la cuenta correcta e inténtalo de nuevo.',
        );
      }
      const expiresAt = Date.parse(challenge.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        throw new AppError('CHALLENGE_EXPIRED', 'El desafío de vinculación expiró. Solicita uno nuevo.');
      }

      this.stepState.set('signing');
      if (this.wallet.account()?.toLowerCase() !== address.toLowerCase()) {
        throw new AppError(
          'WALLET_ACCOUNT_CHANGED',
          'La cuenta cambió antes de firmar. Conecta la cuenta correcta e inténtalo otra vez.',
        );
      }
      const signed = await this.wallet.signMessage(challenge.message);

      this.stepState.set('verifying');
      const result = await this.api.verifyWalletChallenge(challenge.id, signed.address, signed.signature);
      if (result.walletAddress.toLowerCase() !== address.toLowerCase()) {
        throw new AppError(
          'WALLET_LINK_MISMATCH',
          'El backend verificó una dirección distinta a la conectada. No se actualizó la vinculación.',
        );
      }
      this.auth.updateUser({ walletAddress: result.walletAddress });
      return true;
    } catch (cause) {
      this.errorState.set(toAppError(cause, 'WALLET_LINK_FAILED', 'No se pudo vincular la billetera.'));
      return false;
    } finally {
      this.stepState.set('idle');
    }
  }
}
