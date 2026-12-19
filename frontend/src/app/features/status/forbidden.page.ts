import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { UiButtonComponent, UiEmptyStateComponent } from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { homeForRole } from '../../core/models/electoral.models';
import { BrandMarkComponent } from '../../shared/components/brand-mark/brand-mark.component';

@Component({
  selector: 'app-forbidden-page',
  standalone: true,
  imports: [RouterLink, UiButtonComponent, UiEmptyStateComponent, BrandMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <a routerLink="/" class="mb-8 flex items-center gap-2.5" aria-label="VotoChain CIP">
        <app-brand-mark [size]="40" />
        <span class="text-base font-bold text-foreground">VotoChain CIP</span>
      </a>
      <div class="w-full max-w-lg rounded-card border border-border bg-surface p-6 shadow-sm sm:p-8">
        <ui-empty-state
          type="empty"
          icon="lock"
          title="No tienes autorización para esta sección"
          [message]="message"
        />
        <div class="mt-2 flex justify-center">
          <ui-button variant="primary" icon="arrow-left" (btnClick)="goHome()">Ir a mi panel</ui-button>
        </div>
        <p class="mt-5 text-center text-xs leading-relaxed text-muted-foreground">
          La UI solo muestra u oculta secciones según tu rol. La autorización definitiva la validan el backend
          y el contrato inteligente.
        </p>
      </div>
    </div>
  `,
})
export class ForbiddenPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly message = (() => {
    const role = this.auth.role();
    if (!role) return 'Inicia sesión con una cuenta autorizada para continuar.';
    return `Tu rol actual no tiene permitido acceder a esta pantalla. Si crees que es un error, contacta al administrador electoral.`;
  })();

  goHome(): void {
    const role = this.auth.role();
    void this.router.navigateByUrl(role ? homeForRole(role) : '/login');
  }
}
