import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { UiAlertComponent } from '@conecta-labs/ui';
import { RuntimeConfigService } from '../../../core/config/runtime-config.service';

/**
 * Aviso obligatorio del adaptador temporal. Solo aparece si `config.json`
 * declara `dataSource: "temporary-demo"`.
 */
@Component({
  selector: 'app-demo-mode-banner',
  standalone: true,
  imports: [UiAlertComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (runtime.isTemporaryDemo()) {
      <ui-alert
        tone="warning"
        icon="alert-triangle"
        title="Modo demostración temporal · sin backend ni cadena reales"
        message="Esta pantalla usa un adaptador temporal de solo lectura para revisar el diseño. Los usuarios, cifras y eventos son de ejemplo y no constituyen votos, credenciales ni transacciones verificables. Las acciones de escritura y los comprobantes reales se habilitan al configurar dataSource: &quot;api&quot;, el backend FastAPI y el contrato desplegado."
      />
    }
  `,
})
export class DemoModeBannerComponent {
  readonly runtime = inject(RuntimeConfigService);
}
