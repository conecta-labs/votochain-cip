import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import {
  UiBadgeComponent,
  UiCopyButtonComponent,
  UiIconComponent,
} from '@conecta-labs/ui';
import { ELECTION_STATE_LABELS, ElectionState } from '../../../core/models/electoral.models';
import { shortenHex } from '../../utils/format';

/** Tarjeta de credencial electoral SBT (presentacional; datos desde cadena/contexto). */
@Component({
  selector: 'voto-credential-status',
  standalone: true,
  imports: [UiBadgeComponent, UiCopyButtonComponent, UiIconComponent],
  templateUrl: './voto-credential-status.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VotoCredentialStatusComponent {
  readonly walletAddress = input<string | null>(null);
  readonly listed = input(false);
  readonly eligible = input(false);
  readonly credentialValid = input(false);
  readonly electionState = input<ElectionState>(0);
  readonly demo = input(false);

  readonly shortWallet = computed(() => shortenHex(this.walletAddress(), 10, 6));
  readonly stateLabel = computed(() => ELECTION_STATE_LABELS[this.electionState()]);
  readonly credentialLabel = computed(() => {
    if (!this.walletAddress()) return 'Sin billetera vinculada';
    return this.credentialValid() ? 'Credencial válida' : 'No válida o revocada';
  });
  readonly credentialVariant = computed(() => {
    if (!this.walletAddress()) return 'neutral';
    return this.credentialValid() ? 'success' : 'danger';
  });
  readonly credentialIcon = computed(() => {
    if (!this.walletAddress()) return 'wallet';
    return this.credentialValid() ? 'shield-check' : 'shield-alert';
  });
  readonly ballotUnlocked = computed(
    () => this.electionState() === 1 && this.eligible() && this.credentialValid() && !!this.walletAddress(),
  );
  readonly lockReason = computed(() => {
    if (this.electionState() === 0) return 'La elección aún está en preparación.';
    if (this.electionState() === 2) return 'La elección está cerrada; ya no se reciben votos.';
    if (!this.walletAddress()) return 'Vincula tu billetera para habilitar la emisión.';
    if (!this.eligible()) return 'Tu billetera no figura habilitada en el padrón de la cadena.';
    if (!this.credentialValid()) return 'Tu credencial electoral no es válida o fue revocada.';
    return '';
  });
}
