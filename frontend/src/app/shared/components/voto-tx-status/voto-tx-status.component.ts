import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiCopyButtonComponent,
  UiIconComponent,
  UiSpinnerComponent,
} from '@conecta-labs/ui';
import { RuntimeConfigService } from '../../../core/config/runtime-config.service';
import {
  TxOperation,
  TxPhase,
  phaseLabel,
} from '../../../core/operations/tx.models';
import { shortenHex } from '../../utils/format';

/** Estado de una operación de cadena: firma, pendiente, recibo, error o reemplazo. */
@Component({
  selector: 'voto-tx-status',
  standalone: true,
  imports: [UiAlertComponent, UiBadgeComponent, UiCopyButtonComponent, UiIconComponent, UiSpinnerComponent],
  templateUrl: './voto-tx-status.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VotoTxStatusComponent {
  private readonly runtime = inject(RuntimeConfigService);

  readonly operation = input<TxOperation | null>(null);
  readonly heading = input('Estado de la transacción');

  readonly label = computed(() => {
    const op = this.operation();
    return op ? phaseLabel(op.phase) : '';
  });
  readonly isActive = computed(() => {
    const phase = this.operation()?.phase;
    return phase === 'signing' || phase === 'pending';
  });
  readonly tone = computed<'info' | 'success' | 'danger' | 'warning'>(() => {
    const phase = this.operation()?.phase;
    return toneForPhase(phase);
  });
  readonly badgeVariant = computed(() => badgeVariantForPhase(this.operation()?.phase));
  readonly phaseIcon = computed(() => iconForPhase(this.operation()?.phase));
  readonly explorerUrl = computed(() => this.runtime.explorerTxUrl(this.operation()?.txHash));

  readonly helperText = computed(() => {
    const op = this.operation();
    if (!op) return '';
    switch (op.phase) {
      case 'signing':
        return 'MetaMask debe estar abierto para que confirmes o rechaces la firma. No cierres esta ventana.';
      case 'pending':
        return 'La transacción ya tiene hash y está pendiente de minado. El estado solo pasará a confirmado cuando exista recibo verificado.';
      case 'confirmed':
        return 'Recibo verificado en la cadena configurada. Evidencia registrada con hash y número de bloque.';
      case 'failed':
        return 'No se marcó ninguna confirmación. Revisa el motivo y el estado actual antes de reintentar.';
      case 'rejected':
        return 'No se envió ninguna transacción al contrato. Puedes intentarlo de nuevo cuando quieras.';
    }
  });

  shortHash(value: string | null): string {
    return shortenHex(value, 12, 8);
  }
}

function toneForPhase(phase: TxPhase | undefined): 'info' | 'success' | 'danger' | 'warning' {
  switch (phase) {
    case 'confirmed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'rejected':
      return 'warning';
    default:
      return 'info';
  }
}

function badgeVariantForPhase(phase: TxPhase | undefined): string {
  switch (phase) {
    case 'confirmed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'rejected':
      return 'warning';
    case 'pending':
      return 'info';
    default:
      return 'neutral';
  }
}

function iconForPhase(phase: TxPhase | undefined): string {
  switch (phase) {
    case 'confirmed':
      return 'check-circle';
    case 'failed':
      return 'alert-circle';
    case 'rejected':
      return 'ban';
    case 'pending':
      return 'clock';
    default:
      return 'fingerprint';
  }
}
