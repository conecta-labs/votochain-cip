import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCopyButtonComponent,
  UiIconComponent,
} from '@conecta-labs/ui';
import { RuntimeConfigService } from '../../../core/config/runtime-config.service';
import { WalletLinkService } from '../../../core/wallet/wallet-link.service';
import { WalletService } from '../../../core/wallet/wallet.service';
import { shortenHex } from '../../utils/format';

/**
 * Conexión EIP-1193/MetaMask, cambio de red y vinculación mediante desafío
 * firmado. Componente específico de VotoChain (no pertenece al kit).
 */
@Component({
  selector: 'voto-wallet-connect',
  standalone: true,
  imports: [
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiCopyButtonComponent,
    UiIconComponent,
  ],
  templateUrl: './voto-wallet-connect.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VotoWalletConnectComponent {
  readonly runtime = inject(RuntimeConfigService);
  readonly wallet = inject(WalletService);
  readonly walletLink = inject(WalletLinkService);

  readonly linkedAddress = input<string | null>(null);
  readonly showLink = input(true);
  readonly linkBlocked = input(false);
  readonly linkBlockedMessage = input(
    'Tu identidad ya tiene una billetera vinculada y la elección está abierta. Por seguridad no se permite reemplazarla durante la votación.',
  );
  readonly title = input('Billetera y red');

  readonly linked = output<string>();
  readonly connecting = signal(false);

  readonly chain = computed(() => this.runtime.chain());
  readonly account = this.wallet.account;
  readonly connected = this.wallet.isConnected;
  readonly correctChain = this.wallet.isCorrectChain;
  readonly wrongChain = this.wallet.hasWrongChain;
  readonly linkedMatches = computed(() => {
    const linked = this.linkedAddress();
    const account = this.account();
    return !!linked && !!account && linked.toLowerCase() === account.toLowerCase();
  });
  readonly accountMismatch = computed(() => {
    const linked = this.linkedAddress();
    const account = this.account();
    return this.connected() && !!linked && !!account && linked.toLowerCase() !== account.toLowerCase();
  });
  readonly needsLink = computed(() => {
    if (!this.showLink() || !this.connected() || !this.correctChain() || !this.account()) return false;
    if (this.linkedMatches()) return false;
    if (this.linkedAddress() && this.linkBlocked()) return false;
    return true;
  });
  readonly explorerAccountUrl = computed(() => this.runtime.explorerAddressUrl(this.account()));
  readonly linkStepLabel = computed(() => {
    switch (this.walletLink.step()) {
      case 'connecting':
        return 'Conectando con MetaMask…';
      case 'challenge':
        return 'Solicitando desafío de un solo uso al backend…';
      case 'signing':
        return 'Firma el mensaje en MetaMask. No se comparte tu clave privada.';
      case 'verifying':
        return 'Verificando la firma con el backend…';
      default:
        return '';
    }
  });
  readonly activeError = computed(() => this.wallet.error() ?? this.walletLink.error());

  async connect(): Promise<void> {
    if (this.connecting()) return;
    this.connecting.set(true);
    try {
      await this.wallet.connect();
    } catch {
      // El error se refleja en wallet.error().
    } finally {
      this.connecting.set(false);
    }
  }

  async switchNetwork(): Promise<void> {
    try {
      await this.wallet.ensureCorrectChain();
    } catch {
      // El error se refleja en wallet.error().
    }
  }

  async link(): Promise<void> {
    this.walletLink.clearError();
    const ok = await this.walletLink.link();
    if (ok) {
      this.linked.emit(this.wallet.account() ?? '');
    }
  }

  disconnect(): void {
    this.wallet.disconnect();
  }

  clearErrors(): void {
    this.wallet.clearError();
    this.walletLink.clearError();
  }

  short(address: string | null): string {
    return shortenHex(address, 8, 6);
  }
}
