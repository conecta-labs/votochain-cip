import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  UiAlertComponent,
  UiButtonComponent,
  UiIconComponent,
  UiPageHeaderComponent,
  UiSpinnerComponent,
} from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { safeReturnUrl } from '../../core/auth/auth.guards';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { homeForRole } from '../../core/models/electoral.models';
import { WalletService } from '../../core/wallet/wallet.service';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { VotoWalletConnectComponent } from '../../shared/components/voto-wallet-connect/voto-wallet-connect.component';

/**
 * Pantalla de acceso con MetaMask. Bloquea los paneles autenticados hasta que
 * `window.ethereum` esté conectado y la red coincida con `config.chainId`.
 */
@Component({
  selector: 'app-wallet-gate-page',
  standalone: true,
  imports: [
    UiAlertComponent,
    UiButtonComponent,
    UiIconComponent,
    UiPageHeaderComponent,
    UiSpinnerComponent,
    DemoModeBannerComponent,
    VotoWalletConnectComponent,
  ],
  templateUrl: './wallet-gate.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WalletGatePage {
  readonly wallet = inject(WalletService);
  readonly runtime = inject(RuntimeConfigService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly installUrl = 'https://metamask.io/download/';
  readonly redirecting = signal(false);
  readonly destination = computed(() => {
    const role = this.auth.role();
    const fallback = role ? homeForRole(role) : '/app/votante';
    return safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'), fallback);
  });
  readonly destinationLabel = computed(() => {
    const url = this.destination();
    if (url.startsWith('/app/admin')) return 'Gestión electoral';
    if (url.startsWith('/app/auditoria')) return 'Auditoría y resultados';
    if (url.startsWith('/app/votante')) return 'Panel del votante';
    if (url.startsWith('/app/limites')) return 'Límites del MVP';
    return 'tu panel';
  });

  constructor() {
    effect(() => {
      const ready = this.wallet.isConnected() && this.wallet.isCorrectChain();
      if (!ready) return;
      this.redirecting.set(true);
      void this.router.navigateByUrl(this.destination(), { replaceUrl: true });
    });
  }

  reload(): void {
    window.location.reload();
  }
}
