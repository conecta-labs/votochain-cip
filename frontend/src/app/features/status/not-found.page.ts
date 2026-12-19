import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { UiEmptyStateComponent } from '@conecta-labs/ui';
import { BrandMarkComponent } from '../../shared/components/brand-mark/brand-mark.component';

@Component({
  selector: 'app-not-found-page',
  standalone: true,
  imports: [RouterLink, UiEmptyStateComponent, BrandMarkComponent],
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
          size="lg"
          icon="search"
          title="No encontramos esta página"
          message="La ruta solicitada no existe o cambió. Puedes volver al portal electoral o ingresar a tu panel."
          actionLabel="Volver al portal"
          actionIcon="home"
          (actionClick)="goPortal()"
        />
      </div>
    </div>
  `,
})
export class NotFoundPage {
  private readonly router = inject(Router);
  goPortal(): void {
    void this.router.navigateByUrl('/');
  }
}
