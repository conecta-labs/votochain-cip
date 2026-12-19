import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  UiAppShellComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiDescriptionListComponent,
  UiDescriptionItem,
  UiModalComponent,
  UiNavSection,
  UiShellBrand,
  UiShellUser,
  UiToastService,
} from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { Permission, homeForRole, roleLabel } from '../../core/models/electoral.models';
import { WalletService } from '../../core/wallet/wallet.service';
import { WalletMenuComponent } from '../../shared/components/wallet-menu/wallet-menu.component';

@Component({
  selector: 'app-shell-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAppShellComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiDescriptionListComponent,
    UiModalComponent,
    WalletMenuComponent,
  ],
  templateUrl: './app-shell.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShellPage {
  readonly auth = inject(AuthService);
  readonly runtime = inject(RuntimeConfigService);
  readonly wallet = inject(WalletService);
  private readonly router = inject(Router);
  private readonly toast = inject(UiToastService);

  readonly collapsed = signal(false);
  readonly profileOpen = signal(false);

  readonly brand: UiShellBrand = {
    name: 'VotoChain CIP',
    subtitle: 'Portal electoral',
    homeRoute: '/app/inicio',
    logoUrl: 'brand/votochain-mark.svg',
    logoUrlOnDark: 'brand/votochain-mark-light.svg',
  };

  readonly sections: UiNavSection[] = [
    {
      id: 'principal',
      title: 'Proceso electoral',
      items: [
        {
          id: 'votante',
          label: 'Panel del votante',
          icon: 'check-square',
          route: '/app/votante',
          permission: 'vote',
        },
        {
          id: 'admin',
          label: 'Gestión electoral',
          icon: 'settings',
          route: '/app/admin',
          permission: 'admin',
        },
        {
          id: 'auditoria',
          label: 'Auditoría y resultados',
          icon: 'bar-chart',
          route: '/app/auditoria',
          permission: 'audit',
        },
      ],
    },
    {
      id: 'institucional',
      title: 'Institucional',
      items: [
        { id: 'portal', label: 'Portal público', icon: 'home', route: '/' },
        {
          id: 'limites',
          label: 'Límites del MVP',
          icon: 'info',
          route: '/app/limites',
          permission: 'limits',
        },
      ],
    },
  ];

  readonly user = computed<UiShellUser | null>(() => {
    const current = this.auth.user();
    if (!current) return null;
    return { name: current.fullName, subtitle: roleLabel(current.role) };
  });

  readonly canSee = (permission?: string): boolean => {
    if (permission === 'limits') return true;
    return this.auth.canSee(permission as Permission | undefined);
  };

  readonly homeRoute = computed(() => {
    const role = this.auth.role();
    return role ? homeForRole(role) : '/login';
  });

  readonly profileItems = computed<UiDescriptionItem[]>(() => {
    const current = this.auth.user();
    if (!current) return [];
    return [
      { id: 'name', label: 'Nombre', value: current.fullName },
      { id: 'email', label: 'Correo', value: current.email },
      { id: 'role', label: 'Rol electoral', value: roleLabel(current.role) },
      { id: 'cip', label: 'Código CIP (demo)', value: current.cipCode ?? 'No registrado' },
      { id: 'region', label: 'Región', value: current.region ?? 'No registrada' },
      { id: 'chapter', label: 'Capítulo', value: current.chapter ?? 'No registrado' },
      { id: 'wallet', label: 'Billetera vinculada', value: current.walletAddress ?? 'Sin billetera vinculada', span: 2 },
    ];
  });

  constructor() {
    void this.wallet.trySilentReconnect();
    // Si la billetera se desconecta o cambia a una red incorrecta estando en un
    // panel, se vuelve a exigir el gate de MetaMask sin perder el destino.
    effect(() => {
      const ready = this.wallet.isConnected() && this.wallet.isCorrectChain();
      if (!this.auth.isAuthenticated() || ready) return;
      const currentUrl = this.router.url;
      if (currentUrl.startsWith('/app/conectar')) return;
      const returnUrl = currentUrl.startsWith('/app/') ? currentUrl : this.homeRoute();
      void this.router.navigate(['/app/conectar'], { queryParams: { returnUrl } });
    });
  }

  logout(): void {
    this.profileOpen.set(false);
    this.wallet.disconnect();
    this.auth.logout();
    this.toast.info('Sesión cerrada', 'Tu billetera local se desconectó de esta aplicación.');
    void this.router.navigate(['/login']);
  }
}
