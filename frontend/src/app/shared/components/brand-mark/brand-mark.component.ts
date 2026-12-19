import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Marca gráfica de VotoChain CIP (activo propio de la app, fuera del kit). */
@Component({
  selector: 'app-brand-mark',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <img
      [src]="source()"
      [alt]="alt()"
      [style.width.px]="size()"
      [style.height.px]="size()"
      class="shrink-0 select-none object-contain"
      loading="eager"
    />
  `,
})
export class BrandMarkComponent {
  readonly light = input(false);
  readonly size = input(40);
  readonly alt = input('VotoChain CIP');
  readonly source = computed(() =>
    this.light() ? 'brand/votochain-mark-light.svg' : 'brand/votochain-mark.svg',
  );
}
