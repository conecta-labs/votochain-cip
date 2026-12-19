import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  UiIconComponent,
  UiModalComponent,
} from '@conecta-labs/ui';
import { WalletService } from '../../../core/wallet/wallet.service';
import { RuntimeConfigService } from '../../../core/config/runtime-config.service';
import { VotoWalletConnectComponent } from '../voto-wallet-connect/voto-wallet-connect.component';
import { shortenHex } from '../../utils/format';

/** Indicador compacto de billetera/red en el navbar; abre el panel reutilizable de conexión. */
@Component({
  selector: 'app-wallet-menu',
  standalone: true,
  imports: [UiIconComponent, UiModalComponent, VotoWalletConnectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="inline-flex min-h-11 items-center gap-2 rounded-ui border px-3 text-xs font-semibold transition-colors cursor-pointer"
      [class.border-warning-border]="wallet.hasWrongChain()"
      [class.bg-warning-soft]="wallet.hasWrongChain()"
      [class.text-warning]="wallet.hasWrongChain()"
      [class.border-border]="!wallet.hasWrongChain()"
      [class.bg-surface]="!wallet.hasWrongChain()"
      [class.text-foreground]="!wallet.hasWrongChain()"
      [class.hover:bg-muted]="!wallet.hasWrongChain()"
      (click)="open.set(true)"
      [attr.aria-label]="buttonLabel()"
    >
      <span
        class="h-2 w-2 shrink-0 rounded-full"
        [class.bg-success]="wallet.isConnected() && wallet.isCorrectChain()"
        [class.bg-warning]="wallet.hasWrongChain()"
        [class.bg-muted-foreground]="!wallet.isConnected()"
        aria-hidden="true"
      ></span>
      <ui-icon [name]="wallet.hasWrongChain() ? 'alert-triangle' : 'wallet'" svgClass="h-4 w-4 shrink-0" />
      <span class="hidden sm:inline">{{ buttonLabel() }}</span>
    </button>

    <ui-modal
      [isOpen]="open()"
      title="Billetera y red"
      subtitle="Conexión EIP-1193 con MetaMask"
      icon="wallet"
      maxWidth="lg"
      (closeModal)="open.set(false)"
    >
      <voto-wallet-connect [showLink]="false" title="Conexión de la billetera" />
    </ui-modal>
  `,
})
export class WalletMenuComponent {
  readonly wallet = inject(WalletService);
  private readonly runtime = inject(RuntimeConfigService);
  readonly open = signal(false);

  readonly buttonLabel = computed(() => {
    if (!this.wallet.isConnected()) return 'Conectar MetaMask';
    if (this.wallet.hasWrongChain()) return 'Red incorrecta';
    return shortenHex(this.wallet.account(), 6, 4);
  });

  readonly chainName = computed(() => this.runtime.chain().chainName);
}
