import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCardComponent,
  UiIconComponent,
} from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { BALLOT_KINDS, homeForRole } from '../../core/models/electoral.models';
import { BrandMarkComponent } from '../../shared/components/brand-mark/brand-mark.component';
import { WalletMenuComponent } from '../../shared/components/wallet-menu/wallet-menu.component';

interface ProcessStep {
  number: string;
  title: string;
  description: string;
  icon: string;
}

@Component({
  selector: 'app-portal-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiCardComponent,
    UiIconComponent,
    BrandMarkComponent,
    WalletMenuComponent,
  ],
  templateUrl: './portal.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalPage {
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);

  readonly ballotKinds = BALLOT_KINDS;
  readonly steps: readonly ProcessStep[] = [
    {
      number: '01',
      title: 'Accede con tu cuenta',
      description: 'Inicia sesión con tu cuenta de colegiado de prueba. La API valida tus credenciales y tu rol electoral.',
      icon: 'log-in',
    },
    {
      number: '02',
      title: 'Vincula tu billetera',
      description: 'Conecta MetaMask y firma un desafío temporal de un solo uso. Tu clave privada nunca sale de la billetera.',
      icon: 'wallet',
    },
    {
      number: '03',
      title: 'Emite tu voto por cédula',
      description: 'Elige una lista o voto en blanco en cada cédula aplicable y confirma la transacción directamente al contrato.',
      icon: 'check-square',
    },
    {
      number: '04',
      title: 'Verifica tu comprobante',
      description: 'Recibe el hash real, bloque, recibo y evidencia del evento. La cadena es la fuente de verdad del conteo.',
      icon: 'receipt',
    },
  ];

  get authenticatedHome(): string {
    const role = this.auth.role();
    return role ? homeForRole(role) : '/login';
  }

  go(path: string): void {
    void this.router.navigateByUrl(path);
  }
}
