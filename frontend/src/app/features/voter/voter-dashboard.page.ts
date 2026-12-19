import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCardComponent,
  UiEmptyStateComponent,
  UiFormFieldComponent,
  UiIconComponent,
  UiPageHeaderComponent,
  UiProgressComponent,
  UiSearchableSelectComponent,
  UiSkeletonComponent,
  UiSpinnerComponent,
  UiToastService,
} from '@conecta-labs/ui';
import { AuthService } from '../../core/auth/auth.service';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { toAppError } from '../../core/errors/app-error';
import {
  ELECTION_STATE,
  ELECTION_STATE_LABELS,
  ballotKindMeta,
} from '../../core/models/electoral.models';
import { TransactionTrackerService } from '../../core/operations/transaction-tracker.service';
import { voteKey } from '../../core/operations/tx.models';
import { WalletService } from '../../core/wallet/wallet.service';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { VotoCredentialStatusComponent } from '../../shared/components/voto-credential-status/voto-credential-status.component';
import { VotoWalletConnectComponent } from '../../shared/components/voto-wallet-connect/voto-wallet-connect.component';
import {
  VoterDashboardData,
  ElectoralViewService,
} from '../../shared/electoral-view.service';

type RowTone = 'success' | 'info' | 'neutral' | 'warning' | 'danger';

interface BallotRow {
  ballotId: string;
  kindLabel: string;
  title: string;
  description: string;
  icon: string;
  statusLabel: string;
  statusVariant: RowTone;
  hasVoted: boolean;
  route: string | null;
  queryParams: Record<string, string> | null;
  actionLabel: string;
  iconClass: string;
}

const TONE_CLASSES: Record<RowTone, string> = {
  success: 'bg-success-soft text-success border-success-border',
  info: 'bg-primary-soft text-primary border-primary-border',
  neutral: 'bg-muted text-muted-foreground border-border',
  warning: 'bg-warning-soft text-warning border-warning-border',
  danger: 'bg-danger-soft text-danger border-danger-border',
};

@Component({
  selector: 'app-voter-dashboard-page',
  standalone: true,
  imports: [
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiCardComponent,
    UiEmptyStateComponent,
    UiFormFieldComponent,
    UiIconComponent,
    UiPageHeaderComponent,
    UiProgressComponent,
    UiSearchableSelectComponent,
    UiSkeletonComponent,
    UiSpinnerComponent,
    DemoModeBannerComponent,
    VotoCredentialStatusComponent,
    VotoWalletConnectComponent,
  ],
  templateUrl: './voter-dashboard.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoterDashboardPage implements OnInit {
  readonly auth = inject(AuthService);
  readonly runtime = inject(RuntimeConfigService);
  readonly wallet = inject(WalletService);
  readonly tracker = inject(TransactionTrackerService);
  private readonly view = inject(ElectoralViewService);
  private readonly toast = inject(UiToastService);

  readonly data = signal<VoterDashboardData | null>(null);
  readonly loading = signal(true);
  readonly refreshing = signal(false);
  readonly error = signal<string | null>(null);
  readonly selectedElectionId = signal<string | null>(null);

  readonly election = computed(() => this.data()?.election ?? null);
  readonly snapshot = computed(() => this.data()?.snapshot ?? null);
  readonly voterContext = computed(() => this.data()?.voterContext ?? null);
  readonly voterStatus = computed(() => this.data()?.voterStatus ?? null);
  readonly linkedAddress = computed(() => this.voterContext()?.walletAddress ?? null);
  readonly electionStateLabel = computed(() => {
    const state = this.snapshot()?.state;
    return state === undefined ? '—' : ELECTION_STATE_LABELS[state];
  });
  readonly electionStateVariant = computed<RowTone>(() => {
    switch (this.snapshot()?.state) {
      case ELECTION_STATE.OPEN:
        return 'success';
      case ELECTION_STATE.CLOSED:
        return 'neutral';
      default:
        return 'warning';
    }
  });
  readonly electionOpen = computed(() => this.snapshot()?.state === ELECTION_STATE.OPEN);
  readonly electionPreparing = computed(() => this.snapshot()?.state === ELECTION_STATE.PREPARATION);
  readonly electionClosed = computed(() => this.snapshot()?.state === ELECTION_STATE.CLOSED);
  readonly eligible = computed(() => this.voterStatus()?.eligible ?? false);
  readonly credentialValid = computed(() => this.voterStatus()?.credentialValid ?? false);
  readonly hasLinkedWallet = computed(() => !!this.linkedAddress());
  readonly accountMismatch = computed(() => {
    const linked = this.linkedAddress();
    const account = this.wallet.account();
    return !!linked && !!account && linked.toLowerCase() !== account.toLowerCase();
  });

  readonly ballotRows = computed<BallotRow[]>(() => {
    const current = this.data();
    if (!current) return [];
    const statusByBallot = new Map(
      (current.voterStatus?.ballots ?? []).map((item) => [item.ballotId, item]),
    );
    const applicableIds = new Set(current.voterContext.applicableBallotIds);
    return current.election.ballots.map((ballot) => {
      const meta = ballotKindMeta(ballot.kind);
      const chain = statusByBallot.get(ballot.id);
      const hasVoted = chain?.hasVoted === true;
      const confirmedOp = this.tracker.latestConfirmedFor(voteKey(current.election.id, ballot.id));
      const appliesByContext = applicableIds.has(ballot.id);
      const appliesOnChain = chain?.eligible ?? false;
      const walletLinked = !!current.voterContext.walletAddress;
      const globallyEligible = current.voterStatus?.eligible ?? false;
      const credentialOk = current.voterStatus?.credentialValid ?? false;
      const open = current.snapshot.state === ELECTION_STATE.OPEN;
      let statusLabel = 'Disponible';
      let statusVariant: RowTone = 'info';
      if (hasVoted) {
        statusLabel = 'Votada';
        statusVariant = 'success';
      } else if (!appliesByContext) {
        statusLabel = 'No aplica';
        statusVariant = 'neutral';
      } else if (!walletLinked) {
        statusLabel = 'Sin billetera';
        statusVariant = 'neutral';
      } else if (!globallyEligible || !appliesOnChain) {
        statusLabel = 'No habilitada';
        statusVariant = 'danger';
      } else if (!credentialOk) {
        statusLabel = 'Credencial no válida';
        statusVariant = 'danger';
      } else if (current.snapshot.state === ELECTION_STATE.PREPARATION) {
        statusLabel = 'En preparación';
        statusVariant = 'warning';
      } else if (current.snapshot.state === ELECTION_STATE.CLOSED) {
        statusLabel = 'Cerrada';
        statusVariant = 'neutral';
      }
      const canVote =
        !hasVoted && open && appliesByContext && appliesOnChain && globallyEligible && credentialOk && walletLinked;
      const usesReceipt = hasVoted && !!confirmedOp?.receipt;
      const route = usesReceipt
        ? `/app/votante/comprobante/${confirmedOp?.id}`
        : hasVoted || canVote
          ? `/app/votante/cedula/${ballot.id}`
          : null;
      const queryParams = route && route.includes('/cedula/') ? { electionId: current.election.id } : null;
      const actionLabel = confirmedOp?.receipt
        ? 'Ver comprobante'
        : canVote
          ? 'Abrir cédula'
          : hasVoted
            ? 'Ver estado'
            : 'No disponible';
      return {
        ballotId: ballot.id,
        kindLabel: meta.shortLabel,
        title: ballot.title,
        description: ballot.description,
        icon: meta.icon,
        statusLabel,
        statusVariant,
        hasVoted,
        route,
        queryParams,
        actionLabel,
        iconClass: TONE_CLASSES[statusVariant],
      };
    });
  });

  readonly applicableRows = computed(() => this.ballotRows().filter((row) => row.route !== null || row.hasVoted));
  readonly votedCount = computed(() => this.ballotRows().filter((row) => row.hasVoted).length);
  readonly applicableCount = computed(() => {
    const ids = new Set(this.voterContext()?.applicableBallotIds ?? []);
    return this.ballotRows().filter((row) => ids.has(row.ballotId)).length;
  });
  readonly progressPercent = computed(() => {
    const total = this.applicableCount();
    if (total <= 0) return 0;
    return Math.round((this.votedCount() / total) * 100);
  });
  readonly progressLabel = computed(() => `${this.votedCount()} de ${this.applicableCount()}`);

  ngOnInit(): void {
    void this.load(null);
  }

  reload(): void {
    const id = this.data()?.election.id ?? this.selectedElectionId();
    void this.load(id, this.data() !== null);
  }

  onElectionSelected(value: unknown): void {
    if (typeof value !== 'string' || !value || value === this.data()?.election.id) return;
    this.selectedElectionId.set(value);
    void this.load(value);
  }

  onWalletLinked(address: string): void {
    this.toast.success('Billetera vinculada', `La firma de ${short(address)} fue verificada por el backend.`);
    void this.load(this.data()?.election.id ?? null, true);
  }

  async load(electionId: string | null, preserve = false): Promise<void> {
    if (preserve) this.refreshing.set(true);
    else this.loading.set(true);
    this.error.set(null);
    try {
      const result = await this.view.loadVoterDashboard(electionId);
      this.data.set(result);
      this.selectedElectionId.set(result.election.id);
    } catch (cause) {
      const appError = toAppError(cause, 'VOTER_DASHBOARD_FAILED', 'No se pudo cargar el panel del votante.');
      this.error.set(appError.message);
      if (!preserve) this.data.set(null);
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }
}

function short(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
