import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCheckboxComponent,
  UiChoiceGroupComponent,
  UiChoiceOption,
  UiDescriptionItem,
  UiDescriptionListComponent,
  UiEmptyStateComponent,
  UiIconComponent,
  UiModalComponent,
  UiSkeletonComponent,
  UiToastService,
} from '@conecta-labs/ui';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { toAppError } from '../../core/errors/app-error';
import {
  ELECTION_STATE,
  ELECTION_STATE_LABELS,
  ballotKindMeta,
} from '../../core/models/electoral.models';
import { ElectoralOperationsService } from '../../core/operations/electoral-operations.service';
import { TransactionTrackerService } from '../../core/operations/transaction-tracker.service';
import {
  TxOperation,
  VoteReceiptContext,
  phaseIsActive,
  voteKey,
} from '../../core/operations/tx.models';
import { WalletService } from '../../core/wallet/wallet.service';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { VotoTxStatusComponent } from '../../shared/components/voto-tx-status/voto-tx-status.component';
import { BallotViewData, ElectoralViewService } from '../../shared/electoral-view.service';
import { shortenHex, ordinalLabel } from '../../shared/utils/format';

interface SelectedChoice {
  id: string;
  number: number | null;
  name: string;
  candidateName: string | null;
  description: string;
  isBlank: boolean;
}

interface BlockingAlert {
  tone: 'info' | 'success' | 'warning' | 'danger';
  title: string;
  message: string;
}

@Component({
  selector: 'app-ballot-page',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiCheckboxComponent,
    UiChoiceGroupComponent,
    UiDescriptionListComponent,
    UiEmptyStateComponent,
    UiIconComponent,
    UiModalComponent,
    UiSkeletonComponent,
    DemoModeBannerComponent,
    VotoTxStatusComponent,
  ],
  templateUrl: './ballot.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BallotPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly view = inject(ElectoralViewService);
  private readonly operations = inject(ElectoralOperationsService);
  readonly tracker = inject(TransactionTrackerService);
  readonly wallet = inject(WalletService);
  readonly runtime = inject(RuntimeConfigService);
  private readonly toast = inject(UiToastService);

  private readonly ballotId = this.route.snapshot.paramMap.get('ballotId') ?? '';
  private readonly electionId = this.route.snapshot.queryParamMap.get('electionId') ?? '';

  readonly data = signal<BallotViewData | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly selection = signal('');
  readonly modalOpen = signal(false);
  readonly confirmed = signal(false);
  readonly submitting = signal(false);
  readonly attemptOpId = signal<string | null>(null);

  readonly kindMeta = computed(() => {
    const ballot = this.data()?.ballot;
    return ballot ? ballotKindMeta(ballot.kind) : null;
  });
  readonly stateLabel = computed(() => {
    const state = this.data()?.snapshot.state;
    return state === undefined ? '' : ELECTION_STATE_LABELS[state];
  });
  readonly stateVariant = computed(() => {
    switch (this.data()?.snapshot.state) {
      case ELECTION_STATE.OPEN:
        return 'success';
      case ELECTION_STATE.CLOSED:
        return 'neutral';
      default:
        return 'warning';
    }
  });
  readonly choiceOptions = computed<UiChoiceOption[]>(() => {
    const ballot = this.data()?.ballot;
    if (!ballot) return [];
    return [
      ...ballot.options.map<UiChoiceOption>((option) => ({
        value: option.id,
        eyebrow: `Lista N.° ${option.number}`,
        title: option.name,
        description: [option.candidateName, option.description].filter(Boolean).join(' · '),
        icon: 'users',
        badgeLabel: 'Lista',
        badgeVariant: 'neutral',
      })),
      {
        value: 'blank',
        eyebrow: 'Voto en blanco',
        title: 'Sin preferencia',
        description:
          'No marca ninguna lista en esta cédula. Cuenta como voto válido y se registra en el contrato como bytes32(0).',
        icon: 'file-text',
        badgeLabel: 'En blanco',
        badgeVariant: 'neutral',
      },
    ];
  });
  readonly selectedChoice = computed<SelectedChoice | null>(() => {
    const value = this.selection();
    const ballot = this.data()?.ballot;
    if (!value || !ballot) return null;
    if (value === 'blank') {
      return {
        id: 'blank',
        number: null,
        name: 'Voto en blanco',
        candidateName: null,
        description: 'No marca ninguna lista en esta cédula y cuenta como voto válido.',
        isBlank: true,
      };
    }
    const option = ballot.options.find((item) => item.id === value);
    if (!option) return null;
    return {
      id: option.id,
      number: option.number,
      name: option.name,
      candidateName: option.candidateName,
      description: option.description ?? '',
      isBlank: false,
    };
  });
  readonly voteKey = computed(() => {
    const current = this.data();
    return current ? voteKey(current.election.id, current.ballot.id) : null;
  });
  readonly activeVote = computed(() => {
    const key = this.voteKey();
    return key ? this.tracker.findActive(key) : null;
  });
  readonly confirmedVoteOp = computed(() => {
    const key = this.voteKey();
    return key ? this.tracker.latestConfirmedFor(key) : null;
  });
  readonly alreadyVoted = computed(
    () => this.data()?.ballotStatus?.hasVoted === true || !!this.confirmedVoteOp(),
  );
  readonly liveOperation = computed<TxOperation | null>(() => {
    const id = this.attemptOpId();
    return id ? this.tracker.find(id) : null;
  });
  readonly modalBusy = computed(() => {
    const op = this.liveOperation();
    return this.submitting() || (!!op && phaseIsActive(op.phase));
  });
  readonly accountMismatch = computed(() => {
    const linked = this.data()?.voterContext.walletAddress;
    const account = this.wallet.account();
    return !!linked && !!account && linked.toLowerCase() !== account.toLowerCase();
  });
  readonly blockingAlert = computed<BlockingAlert | null>(() => {
    const current = this.data();
    if (!current) return null;
    if (this.activeVote()) {
      return {
        tone: 'info',
        title: 'Transacción en curso para esta cédula',
        message:
          'Ya existe una operación pendiente de firma o de recibo. Espera a que termine para evitar un doble envío; si recargas, se reconcilia con la cadena.',
      };
    }
    const state = current.snapshot.state;
    if (state !== ELECTION_STATE.OPEN) {
      return {
        tone: state === ELECTION_STATE.PREPARATION ? 'warning' : 'info',
        title: `La elección está en ${state === ELECTION_STATE.PREPARATION ? 'preparación' : 'cerrada'}`,
        message:
          state === ELECTION_STATE.PREPARATION
            ? 'El contrato aún no permite recibir votos. Podrás emitir tu voto cuando el administrador electoral abra la elección.'
            : 'La elección está cerrada; el contrato ya no acepta votos nuevos.',
      };
    }
    const appliesByContext = current.voterContext.applicableBallotIds.includes(current.ballot.id);
    const appliesOnChain = current.ballotStatus?.eligible === true;
    if (!appliesByContext || !appliesOnChain) {
      return {
        tone: 'warning',
        title: 'Esta cédula no aplica a tu jurisdicción',
        message:
          'Tu registro no corresponde al ámbito de esta cédula. El contrato también valida la elegibilidad por cédula y rechazaría el voto.',
      };
    }
    const linked = current.voterContext.walletAddress;
    if (!linked) {
      return {
        tone: 'info',
        title: 'Vincula tu billetera antes de votar',
        message: 'Vuelve al panel del votante, conecta MetaMask y firma el desafío para habilitar la emisión.',
      };
    }
    const demo = this.runtime.isTemporaryDemo();
    if (!demo && this.accountMismatch()) {
      return {
        tone: 'danger',
        title: 'La cuenta conectada no coincide con tu billetera vinculada',
        message:
          'Cambia en MetaMask a la cuenta vinculada. El voto debe salir de la billetera de tu identidad; el contrato rechazará otra cuenta.',
      };
    }
    if (!demo && !this.wallet.available()) {
      return {
        tone: 'warning',
        title: 'MetaMask no está disponible',
        message: 'Instala la extensión MetaMask y recarga la página para firmar el voto.',
      };
    }
    if (current.voterStatus?.registered === false) {
      return {
        tone: 'danger',
        title: 'No estás registrado en el padrón on-chain',
        message: 'El contrato no reconoce tu identidad electoral en esta elección. Solicita al administrador electoral tu registro en el padrón.',
      };
    }
    if (current.voterStatus?.registered === true && current.voterStatus?.enabled === false) {
      return {
        tone: 'danger',
        title: 'Tu habilitación en el padrón está desactivada',
        message: 'El contrato rechazará tu voto mientras tu habilitación permanezca deshabilitada (VoterNotEnabled).',
      };
    }
    if (current.voterStatus?.eligible !== true) {
      return {
        tone: 'danger',
        title: 'Billetera no habilitada en el padrón on-chain',
        message: 'El contrato no reconoce tu billetera como habilitada. Solicita la habilitación al administrador electoral.',
      };
    }
    if (current.voterStatus?.credentialValid !== true) {
      return {
        tone: 'danger',
        title: 'Credencial electoral no válida o revocada',
        message: 'Sin una credencial SBT vigente el contrato rechazará el voto (NoCredentialForWallet / CredentialNotValid). Consulta con el administrador electoral.',
      };
    }
    return null;
  });
  readonly canInteract = computed(() => !this.alreadyVoted() && !this.blockingAlert());
  readonly canOpenConfirm = computed(
    () => this.canInteract() && !!this.selectedChoice() && !this.modalBusy(),
  );
  readonly canSubmit = computed(() => this.canOpenConfirm() && !this.runtime.isTemporaryDemo());
  readonly linkedWallet = computed(() => this.data()?.voterContext.walletAddress ?? null);
  readonly receiptRoute = computed(() => {
    const op = this.confirmedVoteOp();
    return op?.receipt ? `/app/votante/comprobante/${op.id}` : null;
  });
  readonly modalSubtitle = computed(() => {
    const current = this.data();
    return current ? `${current.election.name} · ${current.ballot.title}` : '';
  });
  readonly confirmItems = computed<UiDescriptionItem[]>(() => {
    const current = this.data();
    const choice = this.selectedChoice();
    if (!current || !choice) return [];
    const meta = ballotKindMeta(current.ballot.kind);
    return [
      { id: 'election', label: 'Elección', value: current.election.name, span: 2 },
      { id: 'ballot', label: 'Cédula', value: `${meta.title} · ${current.ballot.title}`, span: 2 },
      {
        id: 'selection',
        label: 'Selección',
        value: choice.isBlank ? 'Voto en blanco (sin preferencia)' : `${ordinalLabel(choice.number)} · ${choice.name}`,
      },
      {
        id: 'candidate',
        label: 'Candidato/a',
        value: choice.isBlank ? 'No aplica' : (choice.candidateName ?? 'No registrado'),
      },
      {
        id: 'wallet',
        label: 'Billetera emisora que firmará',
        value: current.voterContext.walletAddress ?? 'Sin billetera vinculada',
        span: 2,
      },
    ];
  });

  ngOnInit(): void {
    void this.load();
  }

  retry(): void {
    void this.load();
  }

  openConfirm(): void {
    if (!this.canOpenConfirm()) return;
    this.confirmed.set(false);
    this.attemptOpId.set(null);
    this.modalOpen.set(true);
  }

  closeModal(): void {
    if (this.modalBusy()) return;
    this.modalOpen.set(false);
    this.confirmed.set(false);
    this.attemptOpId.set(null);
  }

  async submitVote(): Promise<void> {
    if (this.submitting() || this.runtime.isTemporaryDemo() || !this.data() || !this.selectedChoice()) return;
    const current = this.data();
    const choice = this.selectedChoice();
    const linked = current?.voterContext.walletAddress ?? null;
    if (!current || !choice || !linked) return;
    if (this.activeVote()) {
      this.toast.warning('Transacción en curso', 'Ya hay una operación pendiente para esta cédula.');
      return;
    }
    const context: VoteReceiptContext = {
      electionId: current.election.id,
      electionName: current.election.name,
      ballotId: current.ballot.id,
      ballotTitle: current.ballot.title,
      ballotKind: current.ballot.kind,
      optionId: choice.id,
      optionNumber: choice.number,
      optionName: choice.name,
      isBlank: choice.isBlank,
      voterAddress: linked,
      voterIdBytes32: current.voterStatus?.voterId ?? null,
    };
    this.submitting.set(true);
    this.attemptOpId.set(null);
    try {
      const finalOp = await this.operations.castVote(context, (op) => this.attemptOpId.set(op.id));
      this.submitting.set(false);
      if (finalOp.phase === 'confirmed' && finalOp.receipt) {
        this.toast.success(
          'Voto confirmado en cadena',
          `Recibo verificado en el bloque ${finalOp.receipt.blockNumber}.`,
        );
        this.modalOpen.set(false);
        await this.router.navigate(['/app/votante/comprobante', finalOp.id]);
      } else if (finalOp.phase === 'rejected') {
        this.toast.warning('Firma rechazada', 'No se envió ninguna transacción al contrato.');
      } else {
        this.toast.danger('Voto no confirmado', finalOp.errorMessage ?? 'La operación no pudo completarse.');
      }
    } catch (cause) {
      this.submitting.set(false);
      const error = toAppError(cause, 'VOTE_FAILED', 'No se pudo emitir el voto.');
      this.toast.danger('Voto no confirmado', error.message);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    if (!this.electionId || !this.ballotId) {
      this.error.set('Falta el identificador de la elección o de la cédula en la ruta.');
      this.loading.set(false);
      return;
    }
    try {
      const result = await this.view.loadBallotView(this.electionId, this.ballotId);
      this.data.set(result);
      this.selection.set('');
    } catch (cause) {
      const error = toAppError(cause, 'BALLOT_LOAD_FAILED', 'No se pudo cargar la cédula digital.');
      this.error.set(error.message);
      this.data.set(null);
    } finally {
      this.loading.set(false);
    }
  }

  short(address: string | null): string {
    return shortenHex(address, 8, 6);
  }
}
