import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiCardComponent,
  UiIconComponent,
  UiPageHeaderComponent,
} from '@conecta-labs/ui';

@Component({
  selector: 'app-limits-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiCardComponent,
    UiIconComponent,
    UiPageHeaderComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-6">
      <ui-page-header
        title="Límites y alcance del MVP"
        description="Lo que este prototipo académico sí garantiza y lo que debes presentar con transparencia."
        icon="info"
        tag="Transparencia"
      />

      <ui-alert
        tone="warning"
        icon="eye"
        title="El voto EVM convencional no es anónimo"
        message="La billetera que firma la transacción y la opción registrada quedan vinculadas en datos públicos de la cadena. Aunque la interfaz no muestre resultados parciales, la cadena puede exponerlos. Este MVP no implementa cifrado del voto, pruebas de conocimiento cero ni nullifiers anónimos."
      />

      <div class="grid gap-5 lg:grid-cols-2">
        <ui-card title="Sí garantiza el MVP" subtitle="Verificabilidad y reglas en cadena" icon="shield-check" variant="default" padding="lg">
          <span card-actions><ui-badge label="Implementado" variant="success" /></span>
          <ul class="space-y-3 text-sm text-foreground" role="list">
            <li class="flex items-start gap-2.5">
              <ui-icon name="check-circle" svgClass="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <span>Estado electoral, habilitación, credencial y conteo consultados al contrato como fuente de verdad.</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="check-circle" svgClass="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <span>Un solo voto por billetera, elección y cédula, incluido el voto en blanco (<code class="font-mono">bytes32(0)</code>).</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="check-circle" svgClass="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <span>El voto se envía desde la billetera del votante directo al contrato; el backend no recibe la selección.</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="check-circle" svgClass="mt-0.5 h-4 w-4 shrink-0 text-success" />
              <span>Comprobante con hash real, bloque, logIndex, recibo y verificación del evento <code class="font-mono">VoteCast</code>.</span>
            </li>
          </ul>
        </ui-card>

        <ui-card title="No implementa esta primera entrega" subtitle="Límites que deben explicarse" icon="alert-triangle" variant="outlined" padding="lg">
          <span card-actions><ui-badge label="Fuera de alcance" variant="warning" /></span>
          <ul class="space-y-3 text-sm text-foreground" role="list">
            <li class="flex items-start gap-2.5">
              <ui-icon name="circle-x" svgClass="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>Anonimato fuerte del voto: no hay cifrado hasta el cierre, ZKP, relayer ni nullifiers criptográficos.</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="circle-x" svgClass="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>Integración con el padrón oficial del CIP ni validación de identidad real; los datos de prueba son ficticios.</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="circle-x" svgClass="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>Recuperación segura de billetera: no se permite reemplazar una billetera vinculada desde la interfaz.</span>
            </li>
            <li class="flex items-start gap-2.5">
              <ui-icon name="circle-x" svgClass="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>Consorcio Hyperledger Besu, anclaje público, proclamación reglamentaria, impugnaciones o votación asistida.</span>
            </li>
          </ul>
        </ui-card>
      </div>

      <div class="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-4">
        <a
          routerLink="/"
          class="inline-flex min-h-11 items-center gap-2 rounded-ui border border-border bg-surface px-4 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
        >
          <ui-icon name="home" svgClass="h-4 w-4" />
          Ir al portal público
        </a>
        <span class="text-xs text-muted-foreground">Prototipo académico · no apto para elecciones reales.</span>
      </div>
    </div>
  `,
})
export class LimitsPage {}
