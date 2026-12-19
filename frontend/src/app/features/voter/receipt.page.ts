import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiEmptyStateComponent,
  UiIconComponent,
  UiPageHeaderComponent,
  UiSpinnerComponent,
} from '@conecta-labs/ui';
import { TransactionTrackerService } from '../../core/operations/transaction-tracker.service';
import { phaseIsActive } from '../../core/operations/tx.models';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { VotoReceiptCardComponent } from '../../shared/components/voto-receipt-card/voto-receipt-card.component';
import { VotoTxStatusComponent } from '../../shared/components/voto-tx-status/voto-tx-status.component';

@Component({
  selector: 'app-receipt-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiEmptyStateComponent,
    UiIconComponent,
    UiPageHeaderComponent,
    UiSpinnerComponent,
    DemoModeBannerComponent,
    VotoReceiptCardComponent,
    VotoTxStatusComponent,
  ],
  templateUrl: './receipt.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceiptPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly tracker = inject(TransactionTrackerService);

  readonly operationId = this.route.snapshot.paramMap.get('operationId') ?? '';
  readonly operation = computed(() => (this.operationId ? this.tracker.find(this.operationId) : null));
  readonly receipt = computed(() => this.operation()?.receipt ?? null);
  readonly isWorking = computed(() => {
    const op = this.operation();
    return !!op && phaseIsActive(op.phase);
  });
  readonly isFailed = computed(() => {
    const phase = this.operation()?.phase;
    return phase === 'failed' || phase === 'rejected';
  });

  goPanel(): void {
    void this.router.navigate(['/app/votante']);
  }
}
