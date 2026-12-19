import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiCopyButtonComponent,
  UiDescriptionListComponent,
  UiDescriptionItem,
  UiIconComponent,
} from '@conecta-labs/ui';
import { RouterLink } from '@angular/router';
import { RuntimeConfigService } from '../../../core/config/runtime-config.service';
import { VoteReceipt } from '../../../core/operations/tx.models';
import { ballotKindMeta } from '../../../core/models/electoral.models';
import {
  formatDateTime,
  formatNumber,
  ordinalLabel,
  shortenHex,
} from '../../utils/format';

/** Comprobante verificable de voto: evidencia on-chain real, sin prometer anonimato. */
@Component({
  selector: 'voto-receipt-card',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiCopyButtonComponent,
    UiDescriptionListComponent,
    UiIconComponent,
  ],
  templateUrl: './voto-receipt-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VotoReceiptCardComponent {
  private readonly runtime = inject(RuntimeConfigService);

  readonly receipt = input.required<VoteReceipt>();

  readonly explorerTxUrl = computed(() => this.runtime.explorerTxUrl(this.receipt().txHash));
  readonly explorerAddressUrl = computed(() => this.runtime.explorerAddressUrl(this.receipt().voterAddress));
  readonly explorerContractUrl = computed(() =>
    this.runtime.explorerAddressUrl(this.receipt().contractAddress),
  );
  readonly kindLabel = computed(() => ballotKindMeta(this.receipt().ballotKind).title);
  readonly selectionLabel = computed(() => {
    const current = this.receipt();
    return current.isBlank
      ? 'Voto en blanco (sin preferencia)'
      : `${ordinalLabel(current.optionNumber)} · ${current.optionName}`;
  });
  readonly evidenceItems = computed<UiDescriptionItem[]>(() => {
    const r = this.receipt();
    return [
      { id: 'election', label: 'Elección', value: r.electionName, span: 2 },
      { id: 'ballot', label: 'Cédula', value: `${kindLabelFor(r)} · ${r.ballotTitle}` },
      { id: 'selection', label: 'Selección registrada', value: this.selectionLabel() },
      { id: 'wallet', label: 'Billetera emisora', value: r.voterAddress, span: 2 },
      {
        id: 'voter-id',
        label: 'Identidad electoral (voterId on-chain)',
        value: r.voterId ? shortenHex(r.voterId, 14, 10) : '—',
      },
      { id: 'contract', label: 'Contrato electoral', value: r.contractAddress, span: 2 },
      { id: 'chain', label: 'Red', value: `${r.chainName} · chainId ${r.chainId}` },
      { id: 'block', label: 'Bloque', value: `#${formatNumber(r.blockNumber)}` },
      { id: 'log', label: 'logIndex del evento VoteCast', value: String(r.logIndex) },
      { id: 'gas', label: 'Gas usado', value: formatNumber(Number(r.gasUsed)) },
      { id: 'recorded', label: 'Fecha de confirmación', value: formatDateTime(r.recordedAt) },
      { id: 'status', label: 'Estado del recibo', value: 'Confirmado (status 1)' },
    ];
  });

  shortHash(value: string, start = 14, end = 10): string {
    return shortenHex(value, start, end);
  }
}

function kindLabelFor(receipt: VoteReceipt): string {
  return ballotKindMeta(receipt.ballotKind).title;
}
