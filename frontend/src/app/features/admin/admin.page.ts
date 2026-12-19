import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import {
  UiAlertComponent,
  UiBadgeComponent,
  UiButtonComponent,
  UiCardComponent,
  UiChoiceGroupComponent,
  UiChoiceOption,
  UiCopyButtonComponent,
  UiEmptyStateComponent,
  UiFormFieldComponent,
  UiFormGridComponent,
  UiIconComponent,
  UiInputComponent,
  UiModalComponent,
  UiPageHeaderComponent,
  UiRadioGroupComponent,
  UiRadioOption,
  UiSearchableSelectComponent,
  UiSkeletonComponent,
  UiSpinnerComponent,
  UiTabItem,
  UiTableComponent,
  UiTableCellDirective,
  UiTableColumn,
  UiTableMobileCardDirective,
  UiTabsComponent,
  UiToastService,
} from '@conecta-labs/ui';
import { ElectoralApi } from '../../core/api/electoral-api';
import { ChainGateway } from '../../core/chain/chain-gateway';
import { RuntimeConfigService } from '../../core/config/runtime-config.service';
import { toAppError } from '../../core/errors/app-error';
import {
  BALLOT_KINDS,
  Ballot,
  BallotKind,
  ELECTION_STATE,
  ELECTION_STATE_LABELS,
  CredentialStatus,
  Election,
  ElectionChainSnapshot,
  ElectionState,
  Jurisdiction,
  Role,
  RollEntry,
  UpdateUserInput,
  User,
  VoterChainStatus,
  ballotKindMeta,
  isBallotKind,
  roleLabel,
  toApiRole,
} from '../../core/models/electoral.models';
import { ElectoralOperationsService } from '../../core/operations/electoral-operations.service';
import { TransactionTrackerService } from '../../core/operations/transaction-tracker.service';
import { TxOperation, phaseIsActive } from '../../core/operations/tx.models';
import { WalletService } from '../../core/wallet/wallet.service';
import { DemoModeBannerComponent } from '../../shared/components/demo-mode-banner/demo-mode-banner.component';
import { VotoTxStatusComponent } from '../../shared/components/voto-tx-status/voto-tx-status.component';
import { VotoWalletConnectComponent } from '../../shared/components/voto-wallet-connect/voto-wallet-connect.component';
import {
  formatDate,
  formatDateTime,
  formatNumber,
  shortenHex,
} from '../../shared/utils/format';

type AdminTab = 'elecciones' | 'cedulas' | 'padron' | 'usuarios';
type FormKind = 'election' | 'ballot' | 'option' | 'user' | 'edit-user';

interface SelectOption {
  label: string;
  value: string;
}

interface ElectionRow {
  id: string;
  name: string;
  description: string;
  jurisdiction: string;
  periodLabel: string;
  ballotCount: number;
  state: ElectionState | null;
  stateLabel: string;
  stateVariant: string;
  chainRegistered: boolean;
  raw: Election;
}

interface OptionRow {
  id: string;
  number: number;
  name: string;
  candidateName: string | null;
  description: string | null;
  chainRegistered: boolean;
  raw: Ballot['options'][number];
}

interface VoterRegistryRow {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  cipCode: string | null;
  region: string | null;
  chapter: string | null;
  walletAddress: string | null;
  participantId: string | null;
  inRoll: boolean;
  rollEntry: RollEntry | null;
  rollCredentialStatus: CredentialStatus | null;
  status: VoterChainStatus | null;
  registered: boolean;
  enabled: boolean;
  eligible: boolean;
  credentialValid: boolean;
  eligibilityLabel: string;
  eligibilityVariant: string;
  credentialLabel: string;
  credentialVariant: string;
  raw: User;
}

interface AdminAction {
  key: string;
  title: string;
  summary: string;
  detail: string;
  warning: string;
  confirmText: string;
  variant: 'primary' | 'danger' | 'warning' | 'success';
  run: () => Promise<TxOperation>;
  afterSuccess?: () => Promise<void> | void;
}

function isoDateValidator(control: AbstractControl): ValidationErrors | null {
  const value = String(control.value ?? '').trim();
  if (!value) return null;
  return Number.isFinite(Date.parse(value)) ? null : { date: true };
}

@Component({
  selector: 'app-admin-page',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    UiAlertComponent,
    UiBadgeComponent,
    UiButtonComponent,
    UiChoiceGroupComponent,
    UiCopyButtonComponent,
    UiEmptyStateComponent,
    UiFormFieldComponent,
    UiFormGridComponent,
    UiIconComponent,
    UiInputComponent,
    UiModalComponent,
    UiPageHeaderComponent,
    UiRadioGroupComponent,
    UiSearchableSelectComponent,
    UiSkeletonComponent,
    UiTableComponent,
    UiTableCellDirective,
    UiTableMobileCardDirective,
    UiTabsComponent,
    DemoModeBannerComponent,
    VotoTxStatusComponent,
    VotoWalletConnectComponent,
  ],
  templateUrl: './admin.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminPage implements OnInit {
  private readonly api = inject(ElectoralApi);
  private readonly chain = inject(ChainGateway);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(UiToastService);
  readonly runtime = inject(RuntimeConfigService);
  readonly wallet = inject(WalletService);
  readonly tracker = inject(TransactionTrackerService);
  private readonly operations = inject(ElectoralOperationsService);

  readonly tabs: UiTabItem<AdminTab>[] = [
    { id: 'elecciones', label: 'Elecciones', icon: 'building-2' },
    { id: 'cedulas', label: 'Cédulas y listas', icon: 'list-ordered' },
    { id: 'padron', label: 'Padrón y credenciales', icon: 'shield-check' },
    { id: 'usuarios', label: 'Usuarios', icon: 'users' },
  ];
  readonly tab = signal<AdminTab>('elecciones');

  readonly kindOptions: UiChoiceOption[] = BALLOT_KINDS.map((item) => ({
    value: item.kind,
    eyebrow: item.shortLabel,
    title: item.title,
    description: item.scopeHint,
    icon: item.icon,
  }));
  readonly roleOptions: UiRadioOption[] = [
    { value: 'VOTANTE', label: 'Votante' },
    { value: 'ADMIN_ELECTORAL', label: 'Administrador electoral' },
    { value: 'PERSONERO_AUDITOR', label: 'Personero / Auditor' },
  ];
  readonly statusOptions: UiRadioOption[] = [
    { value: 'ACTIVO', label: 'Activo' },
    { value: 'INACTIVO', label: 'Inactivo' },
  ];

  // Datos
  readonly elections = signal<Election[]>([]);
  readonly users = signal<User[]>([]);
  readonly jurisdictions = signal<Jurisdiction[]>([]);
  readonly snapshots = signal<Record<string, ElectionChainSnapshot | null>>({});
  readonly registryStatuses = signal<Record<string, VoterChainStatus | null>>({});
  readonly rollEntries = signal<RollEntry[]>([]);
  readonly selectedElectionId = signal<string | null>(null);
  readonly selectedBallotId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly refreshing = signal(false);
  readonly registryLoading = signal(false);
  readonly rollBusy = signal(false);
  readonly error = signal<string | null>(null);
  readonly chainWarning = signal<string | null>(null);

  readonly selectedElection = computed(
    () => this.elections().find((item) => item.id === this.selectedElectionId()) ?? null,
  );
  readonly selectedSnapshot = computed(() => {
    const id = this.selectedElectionId();
    return id ? (this.snapshots()[id] ?? null) : null;
  });
  readonly selectedState = computed<ElectionState | null>(() => this.selectedSnapshot()?.state ?? null);
  readonly selectedStateLabel = computed(() =>
    this.selectedState() === null ? 'Sin lectura on-chain' : ELECTION_STATE_LABELS[this.selectedState() as ElectionState],
  );
  readonly selectedBallot = computed(() => {
    const election = this.selectedElection();
    if (!election) return null;
    return election.ballots.find((ballot) => ballot.id === this.selectedBallotId()) ?? election.ballots[0] ?? null;
  });
  readonly voters = computed(() => this.users().filter((user) => user.role === 'VOTANTE'));

  readonly electionRows = computed<ElectionRow[]>(() => {
    const snaps = this.snapshots();
    return this.elections().map((election) => {
      const state = snaps[election.id]?.state ?? null;
      const periodLabel =
        election.startsAt || election.endsAt
          ? `${formatDate(election.startsAt)} — ${formatDate(election.endsAt)}`
          : 'Sin fechas definidas';
      return {
        id: election.id,
        name: election.name,
        description: election.description,
        jurisdiction: election.jurisdiction,
        periodLabel,
        ballotCount: election.ballots.length,
        state,
        stateLabel: state === null ? 'Sin lectura on-chain' : ELECTION_STATE_LABELS[state],
        stateVariant: state === ELECTION_STATE.OPEN ? 'success' : state === ELECTION_STATE.CLOSED ? 'neutral' : state === ELECTION_STATE.PREPARATION ? 'warning' : 'neutral',
        chainRegistered: election.chainRegistered,
        raw: election,
      };
    });
  });

  readonly optionRows = computed<OptionRow[]>(() => {
    const ballot = this.selectedBallot();
    if (!ballot) return [];
    return ballot.options.map((option) => ({
      id: option.id,
      number: option.number,
      name: option.name,
      candidateName: option.candidateName,
      description: option.description,
      chainRegistered: option.chainRegistered,
      raw: option,
    }));
  });

  readonly registryRows = computed<VoterRegistryRow[]>(() => {
    const statusMap = this.registryStatuses();
    const rollByParticipant = new Map(this.rollEntries().map((entry) => [entry.participantId, entry]));
    return this.voters().map((user) => {
      const participantId = user.voterId ?? null;
      const roll = participantId ? (rollByParticipant.get(participantId) ?? null) : null;
      const wallet = roll?.walletAddress ?? user.walletAddress;
      const status = wallet ? (statusMap[wallet.toLowerCase()] ?? null) : null;
      const hasWallet = !!wallet;
      const consulted = hasWallet && status !== null;
      const registered = roll ? (consulted ? status?.registered === true : roll.chainRegistered) : false;
      const enabled = roll ? (consulted ? registered && status?.enabled === true : registered) : false;
      const eligible = registered && enabled;
      const rollCredentialStatus = roll?.credentialStatus ?? null;
      const credentialValid = roll
        ? consulted
          ? status?.credentialValid === true
          : rollCredentialStatus === 'EMITIDA'
        : false;
      const eligibilityLabel = !roll
        ? 'No incluido en padrón'
        : !consulted
          ? registered
            ? 'Registrado (proyección)'
            : 'No registrado'
          : !registered
            ? 'No registrado'
            : enabled
              ? 'Habilitado'
              : 'Deshabilitado';
      let credentialLabel = 'Sin padrón';
      if (roll) {
        if (rollCredentialStatus === 'PENDIENTE') credentialLabel = 'Emisión pendiente';
        else if (rollCredentialStatus === 'REVOCACION_PENDIENTE') credentialLabel = 'Revocación pendiente';
        else if (credentialValid) credentialLabel = 'Válida';
        else if (rollCredentialStatus === 'REVOCADA') credentialLabel = 'Revocada';
        else credentialLabel = 'No emitida';
      }
      const credentialPending =
        rollCredentialStatus === 'PENDIENTE' || rollCredentialStatus === 'REVOCACION_PENDIENTE';
      return {
        id: user.id,
        userId: user.id,
        fullName: user.fullName,
        email: user.email,
        cipCode: user.cipCode,
        region: user.region,
        chapter: user.chapter,
        walletAddress: wallet,
        participantId,
        inRoll: !!roll,
        rollEntry: roll,
        rollCredentialStatus,
        status,
        registered,
        enabled,
        eligible,
        credentialValid,
        eligibilityLabel,
        eligibilityVariant: !roll
          ? 'neutral'
          : rollCredentialStatus === 'PENDIENTE' || rollCredentialStatus === 'REVOCACION_PENDIENTE'
            ? 'warning'
            : registered
              ? eligible
                ? 'success'
                : 'danger'
              : 'warning',
        credentialLabel,
        credentialVariant: credentialPending
          ? 'warning'
          : credentialValid
            ? 'success'
            : rollCredentialStatus === 'REVOCADA'
              ? 'danger'
              : 'neutral',
        raw: user,
      };
    });
  });

  readonly electionColumns: UiTableColumn<ElectionRow>[] = [
    { key: 'name', header: 'Elección', sortable: true, minWidth: '190px' },
    { key: 'jurisdiction', header: 'Ámbito', minWidth: '140px' },
    { key: 'periodLabel', header: 'Ventana', minWidth: '165px' },
    { key: 'ballotCount', header: 'Cédulas', align: 'right', width: '70px' },
    { key: 'stateLabel', header: 'Estado en cadena', width: '135px' },
    { key: 'actions', header: 'Acciones', align: 'right', minWidth: '250px', skipExport: true },
  ];
  readonly optionColumns: UiTableColumn<OptionRow>[] = [
    { key: 'number', header: 'N.°', sortable: true, align: 'right', width: '70px' },
    { key: 'name', header: 'Lista', sortable: true, minWidth: '180px' },
    { key: 'candidateName', header: 'Candidato/a', minWidth: '180px' },
    { key: 'chainRegistered', header: 'En cadena', width: '150px' },
    { key: 'actions', header: 'Acciones', align: 'right', minWidth: '140px', skipExport: true },
  ];
  readonly registryColumns: UiTableColumn<VoterRegistryRow>[] = [
    { key: 'fullName', header: 'Colegiado de prueba', sortable: true, minWidth: '220px' },
    { key: 'walletAddress', header: 'Billetera vinculada', minWidth: '220px' },
    { key: 'eligibilityLabel', header: 'Padrón on-chain', width: '150px' },
    { key: 'credentialLabel', header: 'Credencial SBT', width: '170px' },
    { key: 'actions', header: 'Acciones', align: 'right', minWidth: '280px', skipExport: true },
  ];
  readonly userColumns: UiTableColumn<User>[] = [
    { key: 'fullName', header: 'Nombre', sortable: true, minWidth: '170px' },
    { key: 'email', header: 'Correo', minWidth: '190px' },
    { key: 'role', header: 'Rol', width: '140px' },
    { key: 'cipCode', header: 'CIP / Región', minWidth: '150px' },
    { key: 'walletAddress', header: 'Billetera', minWidth: '170px' },
    { key: 'actions', header: 'Acciones', align: 'right', minWidth: '210px', skipExport: true },
  ];

  readonly departmentOptions = computed<SelectOption[]>(() =>
    this.jurisdictions()
      .filter((item) => item.level === 'DEPARTAMENTAL')
      .map((item) => ({ label: `${item.name} (${item.code})`, value: item.code })),
  );
  readonly chapterOptions = computed<SelectOption[]>(() =>
    this.jurisdictions()
      .filter((item) => item.level === 'CAPITULO')
      .map((item) => ({ label: `${item.name} (${item.code})`, value: item.code })),
  );

  // Diálogo de acción de cadena
  readonly actionModalOpen = signal(false);
  readonly pendingAction = signal<AdminAction | null>(null);
  readonly actionStarted = signal(false);
  readonly actionBusy = signal(false);
  readonly liveActionOp = computed<TxOperation | null>(() => {
    if (!this.actionStarted()) return null;
    const key = this.pendingAction()?.key;
    if (!key) return null;
    return this.tracker.operations().find((op) => op.key === key) ?? null;
  });
  readonly actionModalBusy = computed(() => {
    const op = this.liveActionOp();
    return this.actionBusy() || (!!op && phaseIsActive(op.phase));
  });

  // Formularios de creación
  readonly formKind = signal<FormKind | null>(null);
  readonly formModalOpen = computed(() => this.formKind() !== null);
  readonly formSubmitting = signal(false);
  readonly formSubmitted = signal(false);
  readonly formError = signal<string | null>(null);

  readonly electionForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(4), Validators.maxLength(120)]],
    description: ['', [Validators.required, Validators.minLength(12), Validators.maxLength(600)]],
    jurisdiction: ['Nacional — Perú (ficticio)', [Validators.required, Validators.maxLength(120)]],
    startsAt: ['', [isoDateValidator]],
    endsAt: ['', [isoDateValidator]],
  });
  readonly ballotForm = this.fb.nonNullable.group({
    kind: ['CONSEJO_NACIONAL' as BallotKind, [Validators.required]],
    title: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(120)]],
    description: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(400)]],
    jurisdictionCode: ['', [Validators.maxLength(80)]],
  });
  readonly optionForm = this.fb.nonNullable.group({
    number: ['1', [Validators.required, Validators.pattern(/^[1-9]\d{0,2}$/)]],
    name: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(120)]],
    candidateName: ['', [Validators.maxLength(120)]],
    description: ['', [Validators.maxLength(300)]],
  });
  readonly userForm = this.fb.nonNullable.group({
    fullName: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(160)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(128)]],
    role: ['VOTANTE' as Role, [Validators.required]],
    documentId: ['', [Validators.maxLength(40)]],
    cipCode: ['', [Validators.maxLength(40)]],
    region: ['', [Validators.maxLength(80)]],
    chapter: ['', [Validators.maxLength(80)]],
  });
  readonly editingUser = signal<User | null>(null);
  readonly editUserForm = this.fb.nonNullable.group({
    fullName: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(120)]],
    status: ['ACTIVO' as 'ACTIVO' | 'INACTIVO', [Validators.required]],
    password: ['', [Validators.maxLength(128)]],
    region: ['', [Validators.maxLength(80)]],
    chapter: ['', [Validators.maxLength(80)]],
  });
  private readonly ballotKind = toSignal(this.ballotForm.controls.kind.valueChanges, {
    initialValue: this.ballotForm.controls.kind.value,
  });
  readonly ballotNeedsJurisdiction = computed(() => this.ballotKind() !== 'CONSEJO_NACIONAL');
  readonly ballotJurisdictionOptions = computed<SelectOption[]>(() => {
    const kind = this.ballotKind();
    if (kind === 'CONSEJO_DEPARTAMENTAL') return this.departmentOptions();
    if (kind === 'CAPITULO') return this.chapterOptions();
    return [];
  });

  // Diálogo de revocación de billetera
  readonly revokeTarget = signal<User | null>(null);
  readonly revokeBusy = signal(false);
  readonly revokeError = signal<string | null>(null);

  readonly activeForm = computed<FormGroup>(() => {
    switch (this.formKind()) {
      case 'ballot':
        return this.ballotForm;
      case 'option':
        return this.optionForm;
      case 'user':
        return this.userForm;
      case 'edit-user':
        return this.editUserForm;
      default:
        return this.electionForm;
    }
  });
  readonly formTitle = computed(() => {
    switch (this.formKind()) {
      case 'election':
        return 'Nueva elección';
      case 'ballot':
        return 'Nueva cédula';
      case 'option':
        return 'Nueva lista u opción';
      case 'user':
        return 'Nuevo usuario de prueba';
      case 'edit-user':
        return 'Editar usuario';
      default:
        return '';
    }
  });
  readonly formSubtitle = computed(() => {
    switch (this.formKind()) {
      case 'election':
        return 'Metadatos en PostgreSQL; luego se registra el ID en cadena.';
      case 'ballot':
        return this.selectedElection()?.name ?? '';
      case 'option':
        return this.selectedBallot()?.title ?? '';
      case 'user':
        return 'La contraseña se envía a FastAPI para hash; no se guarda en el frontend.';
      case 'edit-user':
        return this.editingUser()?.email ?? '';
      default:
        return '';
    }
  });

  ngOnInit(): void {
    void this.loadAll(false);
  }

  // ── Carga de datos ────────────────────────────────────────────────────────
  async loadAll(
    preserve = false,
    target?: { electionId?: string; ballotId?: string },
  ): Promise<void> {
    if (preserve) this.refreshing.set(true);
    else this.loading.set(true);
    this.error.set(null);
    this.chainWarning.set(null);
    try {
      const [elections, users, jurisdictions] = await Promise.all([
        this.api.listElections(),
        this.api.listUsers(),
        this.api.listJurisdictions(),
      ]);
      const snapshots: Record<string, ElectionChainSnapshot | null> = {};
      let chainError: string | null = null;
      await Promise.all(
        elections.map(async (election) => {
          try {
            snapshots[election.id] = await this.chain.getElectionSnapshot(election.id);
          } catch (cause) {
            snapshots[election.id] = null;
            chainError = toAppError(cause, 'CHAIN_READ_FAILED').message;
          }
        }),
      );
      this.elections.set(elections);
      this.users.set(users);
      this.jurisdictions.set(jurisdictions);
      this.snapshots.set(snapshots);
      this.chainWarning.set(chainError ? `No se pudo leer el estado on-chain: ${chainError}` : null);

      const preferredElectionId = target?.electionId ?? this.selectedElectionId();
      const chosenElection =
        elections.find((item) => item.id === preferredElectionId) ?? elections[0] ?? null;
      this.selectedElectionId.set(chosenElection?.id ?? null);
      const preferredBallotId = target?.ballotId ?? this.selectedBallotId();
      const chosenBallot =
        chosenElection?.ballots.find((ballot) => ballot.id === preferredBallotId) ??
        chosenElection?.ballots[0] ??
        null;
      this.selectedBallotId.set(chosenBallot?.id ?? null);
      if (chosenElection) {
        await this.reloadElectionRegistry(chosenElection);
      } else {
        this.rollEntries.set([]);
        this.registryStatuses.set({});
      }
    } catch (cause) {
      this.error.set(toAppError(cause, 'ADMIN_LOAD_FAILED', 'No se pudieron cargar los datos de administración.').message);
      if (!preserve) {
        this.elections.set([]);
        this.users.set([]);
        this.jurisdictions.set([]);
      }
    } finally {
      this.loading.set(false);
      this.refreshing.set(false);
    }
  }

  reload(): void {
    void this.loadAll(true);
  }

  onTabChange(next: AdminTab): void {
    this.tab.set(next);
    const election = this.selectedElection();
    if (next === 'padron' && election) void this.reloadElectionRegistry(election);
  }

  onElectionSelected(value: unknown): void {
    if (typeof value !== 'string' || !value || value === this.selectedElectionId()) return;
    const election = this.elections().find((item) => item.id === value);
    if (!election) return;
    this.selectedElectionId.set(value);
    this.selectedBallotId.set(election.ballots[0]?.id ?? null);
    void this.reloadElectionRegistry(election);
    if (!(value in this.snapshots())) void this.refreshSnapshot(value);
  }

  selectBallot(ballot: Ballot): void {
    this.selectedBallotId.set(ballot.id);
  }

  refreshRegistry(): void {
    const election = this.selectedElection();
    if (election) void this.reloadElectionRegistry(election);
  }

  /** Carga padrón desde PostgreSQL (`GET /admin/elections/{id}/roll`) y estado real de cadena. */
  private async reloadElectionRegistry(election: Election): Promise<void> {
    this.registryLoading.set(true);
    try {
      let roll: RollEntry[] = [];
      try {
        roll = await this.api.listRollEntries(election.id);
      } catch (cause) {
        this.chainWarning.set(
          `No se pudo leer el padrón desde PostgreSQL: ${toAppError(cause, 'ROLL_READ_FAILED').message}`,
        );
      }
      this.rollEntries.set(roll);
      await this.loadChainStatuses(election, roll);
    } finally {
      this.registryLoading.set(false);
    }
  }

  private async loadChainStatuses(election: Election, roll: RollEntry[]): Promise<void> {
    const rollByParticipant = new Map(roll.map((entry) => [entry.participantId, entry]));
    const targets = this.voters()
      .map((user) => {
        const entry = user.voterId ? rollByParticipant.get(user.voterId) : undefined;
        const address = entry?.walletAddress ?? user.walletAddress;
        return address ? { address, voterId: entry?.participantChainId || user.voterId || null } : null;
      })
      .filter((item): item is { address: string; voterId: string | null } => item !== null);
    if (targets.length === 0) {
      this.registryStatuses.set({});
      return;
    }
    const ballotIds = election.ballots.map((ballot) => ballot.id);
    const entries = await Promise.all(
      targets.map(async (target) => {
        try {
          const status = await this.chain.getVoterStatus(
            election.id,
            target.address,
            ballotIds,
            target.voterId,
          );
          return [target.address.toLowerCase(), status] as const;
        } catch {
          return [target.address.toLowerCase(), null] as const;
        }
      }),
    );
    const map: Record<string, VoterChainStatus | null> = {};
    for (const [address, status] of entries) map[address] = status;
    this.registryStatuses.set(map);
  }

  private async refreshSnapshot(electionId: string): Promise<void> {
    try {
      const snapshot = await this.chain.getElectionSnapshot(electionId);
      this.snapshots.update((current) => ({ ...current, [electionId]: snapshot }));
    } catch (cause) {
      this.chainWarning.set(
        `No se pudo leer el estado on-chain: ${toAppError(cause, 'CHAIN_READ_FAILED').message}`,
      );
    }
  }

  // ── Acciones de cadena ────────────────────────────────────────────────────
  requestAction(action: AdminAction): void {
    if (this.runtime.isTemporaryDemo()) {
      this.toast.warning(
        'Modo demostración temporal',
        'Las acciones de cadena requieren dataSource: "api", backend FastAPI, contrato desplegado y MetaMask.',
      );
      return;
    }
    this.pendingAction.set(action);
    this.actionStarted.set(false);
    this.actionModalOpen.set(true);
  }

  async runAction(): Promise<void> {
    const action = this.pendingAction();
    if (!action || this.actionModalBusy()) return;
    this.actionBusy.set(true);
    this.actionStarted.set(true);
    try {
      const op = await action.run();
      this.actionBusy.set(false);
      if (op.phase === 'confirmed') {
        this.toast.success(
          'Operación confirmada en cadena',
          `${action.title} · bloque ${op.blockNumber ?? '—'}, recibo verificado.`,
        );
        this.actionModalOpen.set(false);
        this.pendingAction.set(null);
        this.actionStarted.set(false);
        if (action.afterSuccess) await action.afterSuccess();
      } else if (op.phase === 'rejected') {
        this.toast.warning('Firma rechazada', 'No se envió ninguna transacción al contrato.');
      } else {
        this.toast.danger('Operación no confirmada', op.errorMessage ?? 'La transacción no se confirmó.');
      }
    } catch (cause) {
      this.actionBusy.set(false);
      this.toast.danger('Operación fallida', toAppError(cause, 'CHAIN_ACTION_FAILED').message);
    }
  }

  closeActionModal(): void {
    if (this.actionModalBusy()) return;
    this.actionModalOpen.set(false);
    this.pendingAction.set(null);
    this.actionStarted.set(false);
  }

  requestElectionState(row: ElectionRow, target: 1 | 2): void {
    if (row.state === target) return;
    const opening = target === 1;
    this.requestAction({
      key: opening ? `election-open:${row.id}` : `election-close:${row.id}`,
      title: opening ? 'Abrir elección en cadena' : 'Cerrar elección en cadena',
      summary: `${row.name} → ${ELECTION_STATE_LABELS[target]}`,
      detail: opening
        ? 'El contrato pasará la elección a estado Abierta (openElection) y exigirá al menos una cédula con opciones y votantes registrados. Comenzará a aceptar votos de billeteras habilitadas con credencial válida.'
        : 'El contrato pasará la elección a estado Cerrada (closeElection) y rechazará cualquier voto nuevo. No se puede reabrir.',
      warning: opening
        ? 'La transacción debe firmarla una cuenta con ADMIN_ELECTORAL_ROLE. La interfaz no sustituye esa autorización.'
        : 'Cerrar la elección es una decisión definitiva para la jornada electoral. Verifica que el escrutinio esté listo antes de firmar.',
      confirmText: opening ? 'Firmar y abrir elección' : 'Firmar y cerrar elección',
      variant: opening ? 'primary' : 'warning',
      run: () =>
        opening
          ? this.operations.openElection(row.id, row.name)
          : this.operations.closeElection(row.id, row.name),
      afterSuccess: async () => {
        await this.loadAll(true, { electionId: row.id });
      },
    });
  }

  requestRegisterElection(row: { id: string; name: string }): void {
    this.requestAction({
      key: `create-election:${row.id}`,
      title: 'Registrar elección en cadena',
      summary: row.name,
      detail:
        'El frontend pedirá al backend la operación REGISTRAR_ELECCION y firmará con MetaMask el calldata createElection devuelto. El backend verificará recibo, evento y rol antes de confirmar.',
      warning: 'Requiere sesión ADMIN_ELECTORAL y que la cuenta MetaMask tenga ADMIN_ELECTORAL_ROLE en el contrato.',
      confirmText: 'Firmar registro',
      variant: 'primary',
      run: () => this.operations.createElection(row.id, row.name),
      afterSuccess: async () => {
        await this.loadAll(true, { electionId: row.id });
      },
    });
  }

  requestRegisterBallot(election: Election, ballot: Ballot): void {
    this.requestAction({
      key: `create-ballot:${election.id}:${ballot.id}`,
      title: 'Registrar cédula en cadena',
      summary: `${election.name} · ${ballot.title}`,
      detail:
        'El backend preparará REGISTRAR_CEDULA con createBallot(electionId, ballotId, name, scope, jurisdictionId) usando el código de jurisdicción de la cédula. El frontend firma el calldata con MetaMask.',
      warning: 'Requiere ADMIN_ELECTORAL_ROLE y elección en Preparación. La jurisdicción de la cédula debe existir en el backend.',
      confirmText: 'Firmar registro de cédula',
      variant: 'primary',
      run: () => this.operations.createBallot(election.id, ballot.id, ballot.title),
      afterSuccess: async () => {
        await this.loadAll(true, { electionId: election.id, ballotId: ballot.id });
      },
    });
  }

  requestRegisterOption(election: Election, ballot: Ballot, option: OptionRow): void {
    this.requestAction({
      key: `add-option:${election.id}:${ballot.id}:${option.id}`,
      title: 'Registrar lista/opción en cadena',
      summary: `${ballot.title} · Lista N.° ${option.number} ${option.name}`,
      detail:
        'El backend preparará REGISTRAR_LISTA con addOption(electionId, ballotId, optionId, name). El voto en blanco no se registra: es bytes32(0).',
      warning: 'Requiere ADMIN_ELECTORAL_ROLE y elección en Preparación.',
      confirmText: 'Firmar registro de lista',
      variant: 'primary',
      run: () => this.operations.addOption(election.id, ballot.id, option.id, option.name),
      afterSuccess: async () => {
        await this.loadAll(true, { electionId: election.id, ballotId: ballot.id });
      },
    });
  }

  async requestAddToRoll(row: VoterRegistryRow): Promise<void> {
    const election = this.selectedElection();
    if (!election) return;
    if (this.runtime.isTemporaryDemo()) {
      this.toast.warning(
        'Modo demostración temporal',
        'Incluir un colegiado en el padrón requiere el backend FastAPI real (dataSource: "api").',
      );
      return;
    }
    if (!row.participantId) {
      this.toast.warning(
        'Falta el colegiado del usuario',
        'La API debe devolver user.colegiado.id para incluir al votante en el padrón de la elección.',
      );
      return;
    }
    if (this.rollBusy()) return;
    this.rollBusy.set(true);
    try {
      await this.api.addRollEntry(election.id, row.participantId);
      this.toast.success(
        'Colegiado incluido en el padrón',
        `${row.fullName} ya tiene entrada en el padrón de ${election.name}.`,
      );
      await this.reloadElectionRegistry(election);
    } catch (cause) {
      this.toast.danger(
        'No se pudo incluir en el padrón',
        toAppError(cause, 'ROLL_ADD_FAILED', 'El backend rechazó la inclusión en el padrón.').message,
      );
    } finally {
      this.rollBusy.set(false);
    }
  }

  requestRegisterVoter(row: VoterRegistryRow): void {
    const election = this.selectedElection();
    const participantId = row.participantId;
    if (!election) return;
    if (!participantId) {
      this.toast.warning(
        'Falta el identificador del colegiado',
        'La API debe exponer user.colegiado.id (voterId público) para registrar en el padrón on-chain.',
      );
      return;
    }
    this.requestAction({
      key: `register-voter:${election.id}:${participantId}`,
      title: 'Registrar votante en el padrón on-chain',
      summary: `${row.fullName} · ${election.name}`,
      detail:
        'El backend preparará HABILITAR_PARTICIPANTE con registerVoter(electionId, voterId, departmentId, chapterId). El contrato guarda solo IDs públicos hasheados y deja al votante habilitado.',
      warning: 'Requiere ADMIN_ELECTORAL_ROLE y elección en Preparación. El colegiado debe estar incluido antes en el padrón de PostgreSQL.',
      confirmText: 'Firmar registro en padrón',
      variant: 'primary',
      run: () => this.operations.registerVoter(election.id, participantId, row.fullName, election.name),
      afterSuccess: async () => {
        await this.reloadElectionRegistry(election);
      },
    });
  }

  requestIssueCredential(row: VoterRegistryRow): void {
    const election = this.selectedElection();
    const participantId = row.participantId;
    if (!election || !participantId) return;
    this.requestAction({
      key: `credential-issue:${election.id}:${participantId}`,
      title: 'Emitir credencial electoral (SBT)',
      summary: `${row.fullName} · ${this.short(row.walletAddress)} · ${election.name}`,
      detail:
        'El backend preparará EMITIR_CREDENCIAL con issueCredential(electionId, voterId, wallet). El contrato acuña el SBT ERC-5192 intransferible sin datos personales.',
      warning: 'Requiere CREDENTIAL_ISSUER_ROLE y elección en Preparación; el votante debe estar registrado on-chain y tener billetera activa. En la demo local la cuenta #0 tiene ambos roles.',
      confirmText: 'Firmar emisión',
      variant: 'primary',
      run: () => this.operations.issueCredential(election.id, participantId, row.fullName, election.name),
      afterSuccess: async () => {
        await this.reloadElectionRegistry(election);
      },
    });
  }

  requestRevokeCredential(row: VoterRegistryRow): void {
    const election = this.selectedElection();
    const participantId = row.participantId;
    if (!election || !participantId) return;
    this.requestAction({
      key: `credential-revoke:${election.id}:${participantId}`,
      title: 'Revocar credencial electoral',
      summary: `${row.fullName} · ${this.short(row.walletAddress)} · ${election.name}`,
      detail:
        'El backend preparará REVOCAR_CREDENCIAL con revokeCredential(electionId, voterId). El contrato quema el SBT y limpia el vínculo billetera→votante; no borra votos emitidos ni permite doble voto.',
      warning: 'Requiere CREDENTIAL_ISSUER_ROLE. Permitido en Preparación y Abierta; prohibido en Cerrada. Si se revoca en Abierta no se puede reemitir en este MVP.',
      confirmText: 'Firmar revocación',
      variant: 'danger',
      run: () => this.operations.revokeCredential(election.id, participantId, row.fullName, election.name),
      afterSuccess: async () => {
        await this.reloadElectionRegistry(election);
      },
    });
  }

  // ── Formularios ───────────────────────────────────────────────────────────
  openForm(kind: FormKind): void {
    if ((kind === 'ballot' || kind === 'option') && !this.selectedElectionId()) {
      this.toast.warning('Selecciona una elección', 'Primero elige o crea una elección para continuar.');
      return;
    }
    if (kind === 'option' && !this.selectedBallot()) {
      this.toast.warning('Selecciona una cédula', 'Primero elige o crea una cédula para agregar listas.');
      return;
    }
    this.formError.set(null);
    this.formSubmitted.set(false);
    if (kind === 'election') {
      this.electionForm.reset({
        name: '',
        description: '',
        jurisdiction: 'Nacional — Perú (ficticio)',
        startsAt: '',
        endsAt: '',
      });
    } else if (kind === 'ballot') {
      this.ballotForm.reset({ kind: 'CONSEJO_NACIONAL', title: '', description: '', jurisdictionCode: '' });
    } else if (kind === 'option') {
      const next = (this.selectedBallot()?.options.length ?? 0) + 1;
      this.optionForm.reset({ number: String(next), name: '', candidateName: '', description: '' });
    } else {
      this.userForm.reset({
        fullName: '',
        email: '',
        password: '',
        role: 'VOTANTE',
        documentId: '',
        cipCode: '',
        region: '',
        chapter: '',
      });
    }
    this.formKind.set(kind);
  }

  closeForm(): void {
    if (this.formSubmitting()) return;
    this.formKind.set(null);
    this.editingUser.set(null);
    this.formError.set(null);
    this.userForm.controls.password.reset('');
    this.editUserForm.controls.password.reset('');
  }

  openEditUser(user: User): void {
    if (this.runtime.isTemporaryDemo()) {
      this.toast.warning(
        'Modo demostración temporal',
        'Editar usuarios requiere el backend FastAPI real (dataSource: "api").',
      );
      return;
    }
    this.editingUser.set(user);
    this.formError.set(null);
    this.formSubmitted.set(false);
    this.editUserForm.reset({
      fullName: user.fullName,
      status: user.active ? 'ACTIVO' : 'INACTIVO',
      password: '',
      region: user.region ?? '',
      chapter: user.chapter ?? '',
    });
    this.formKind.set('edit-user');
  }

  requestRevokeWallet(user: User): void {
    if (this.runtime.isTemporaryDemo()) {
      this.toast.warning(
        'Modo demostración temporal',
        'Revocar una billetera requiere el backend FastAPI real (dataSource: "api").',
      );
      return;
    }
    if (!user.walletAddress) return;
    this.revokeError.set(null);
    this.revokeTarget.set(user);
  }

  closeRevokeWallet(): void {
    if (this.revokeBusy()) return;
    this.revokeTarget.set(null);
    this.revokeError.set(null);
  }

  async confirmRevokeWallet(): Promise<void> {
    const user = this.revokeTarget();
    if (!user || this.revokeBusy()) return;
    this.revokeBusy.set(true);
    this.revokeError.set(null);
    try {
      const result = await this.api.revokeUserWallet(user.id, 'Revocacion solicitada desde administracion');
      this.revokeTarget.set(null);
      this.toast.success('Billetera revocada', result.message || `${user.fullName} ya no tiene billetera activa.`);
      await this.loadAll(true);
    } catch (cause) {
      this.revokeError.set(
        toAppError(cause, 'WALLET_REVOKE_FAILED', 'No se pudo revocar la billetera vinculada.').message,
      );
    } finally {
      this.revokeBusy.set(false);
    }
  }

  onBallotJurisdictionChange(value: unknown): void {
    this.ballotForm.controls.jurisdictionCode.setValue(typeof value === 'string' ? value : '');
    this.ballotForm.controls.jurisdictionCode.markAsTouched();
  }

  onUserRegionChange(value: unknown): void {
    this.userForm.controls.region.setValue(typeof value === 'string' ? value : '');
    this.userForm.controls.region.markAsTouched();
  }

  onUserChapterChange(value: unknown): void {
    this.userForm.controls.chapter.setValue(typeof value === 'string' ? value : '');
    this.userForm.controls.chapter.markAsTouched();
  }

  onEditUserRegionChange(value: unknown): void {
    this.editUserForm.controls.region.setValue(typeof value === 'string' ? value : '');
    this.editUserForm.controls.region.markAsTouched();
  }

  onEditUserChapterChange(value: unknown): void {
    this.editUserForm.controls.chapter.setValue(typeof value === 'string' ? value : '');
    this.editUserForm.controls.chapter.markAsTouched();
  }

  formErrorFor(form: AbstractControl, name: string): string {
    const control = form.get(name);
    if (!control || (!control.touched && !this.formSubmitted())) return '';
    if (control.hasError('required')) return 'Este campo es obligatorio.';
    if (control.hasError('email')) return 'Ingresa un correo con formato válido.';
    if (control.hasError('minlength')) {
      const required = Number(control.getError('minlength')?.requiredLength ?? 0);
      return `Ingresa al menos ${required} caracteres.`;
    }
    if (control.hasError('maxlength')) {
      const required = Number(control.getError('maxlength')?.requiredLength ?? 0);
      return `Usa como máximo ${required} caracteres.`;
    }
    if (control.hasError('pattern')) return 'Ingresa un número entero positivo.';
    if (control.hasError('date')) return 'Usa una fecha ISO válida (ej. 2026-12-19T13:00) o déjala vacía.';
    return 'Revisa este campo.';
  }

  async submitCurrentForm(): Promise<void> {
    if (this.formSubmitting()) return;
    this.formSubmitted.set(true);
    const kind = this.formKind();
    if (!kind) return;
    switch (kind) {
      case 'election':
        await this.submitElection();
        break;
      case 'ballot':
        await this.submitBallot();
        break;
      case 'option':
        await this.submitOption();
        break;
      case 'user':
        await this.submitUser();
        break;
      case 'edit-user':
        await this.submitEditUser();
        break;
    }
  }

  private async submitElection(): Promise<void> {
    this.electionForm.markAllAsTouched();
    if (this.electionForm.invalid) return;
    const raw = this.electionForm.getRawValue();
    const startsAt = raw.startsAt.trim() ? new Date(raw.startsAt).toISOString() : null;
    const endsAt = raw.endsAt.trim() ? new Date(raw.endsAt).toISOString() : null;
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      this.formError.set('La fecha de fin debe ser posterior a la fecha de inicio.');
      return;
    }
    this.formSubmitting.set(true);
    this.formError.set(null);
    try {
      const created = await this.api.createElection({
        name: raw.name.trim(),
        description: raw.description.trim(),
        jurisdiction: raw.jurisdiction.trim(),
        startsAt,
        endsAt,
      });
      this.formKind.set(null);
      this.toast.success('Elección creada', `${created.name} quedó registrada en PostgreSQL.`);
      await this.loadAll(true, { electionId: created.id });
    } catch (cause) {
      this.formError.set(toAppError(cause, 'CREATE_ELECTION_FAILED', 'No se pudo crear la elección.').message);
    } finally {
      this.formSubmitting.set(false);
    }
  }

  private async submitBallot(): Promise<void> {
    this.ballotForm.markAllAsTouched();
    if (this.ballotForm.invalid) return;
    const election = this.selectedElection();
    if (!election) return;
    const raw = this.ballotForm.getRawValue();
    const kind: BallotKind = isBallotKind(raw.kind) ? raw.kind : 'CONSEJO_NACIONAL';
    const jurisdictionCode = kind === 'CONSEJO_NACIONAL' ? null : raw.jurisdictionCode.trim();
    if (kind !== 'CONSEJO_NACIONAL' && !jurisdictionCode) {
      this.formError.set(
        'Indica el código de jurisdicción del backend (p. ej. LIMA o LIMA_CENTRO) para esta cédula.',
      );
      return;
    }
    this.formSubmitting.set(true);
    this.formError.set(null);
    try {
      const created = await this.api.createBallot(election.id, {
        kind,
        title: raw.title.trim(),
        description: raw.description.trim(),
        jurisdictionCode,
      });
      this.formKind.set(null);
      this.toast.success('Cédula creada', `${created.title} quedó registrada en la elección.`);
      await this.loadAll(true, { electionId: election.id, ballotId: created.id });
      this.tab.set('cedulas');
    } catch (cause) {
      this.formError.set(toAppError(cause, 'CREATE_BALLOT_FAILED', 'No se pudo crear la cédula.').message);
    } finally {
      this.formSubmitting.set(false);
    }
  }

  private async submitOption(): Promise<void> {
    this.optionForm.markAllAsTouched();
    if (this.optionForm.invalid) return;
    const election = this.selectedElection();
    const ballot = this.selectedBallot();
    if (!election || !ballot) return;
    const raw = this.optionForm.getRawValue();
    this.formSubmitting.set(true);
    this.formError.set(null);
    try {
      const created = await this.api.createOption(election.id, ballot.id, {
        number: Number(raw.number),
        name: raw.name.trim(),
        candidateName: raw.candidateName.trim() || null,
        description: raw.description.trim() || null,
      });
      this.formKind.set(null);
      this.toast.success('Lista creada', `Lista N.° ${created.number} agregada a ${ballot.title}.`);
      await this.loadAll(true, { electionId: election.id, ballotId: ballot.id });
      this.tab.set('cedulas');
    } catch (cause) {
      this.formError.set(toAppError(cause, 'CREATE_OPTION_FAILED', 'No se pudo crear la lista.').message);
    } finally {
      this.formSubmitting.set(false);
    }
  }

  private async submitEditUser(): Promise<void> {
    this.editUserForm.markAllAsTouched();
    if (this.editUserForm.invalid) return;
    const user = this.editingUser();
    if (!user) return;
    const raw = this.editUserForm.getRawValue();
    const password = raw.password.trim();
    if (password && password.length < 8) {
      this.formError.set('La nueva contraseña debe tener al menos 8 caracteres.');
      return;
    }
    const input: UpdateUserInput = {
      fullName: raw.fullName.trim(),
      status: raw.status === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO',
    };
    if (password) input.password = password;
    if (user.role === 'VOTANTE') {
      const departmentCode = raw.region.trim();
      const chapterCode = raw.chapter.trim();
      if (!departmentCode || !chapterCode) {
        this.formError.set('Selecciona el departamento y el capítulo del colegiado.');
        return;
      }
      input.departmentCode = departmentCode;
      input.chapterCode = chapterCode;
    }
    this.formSubmitting.set(true);
    this.formError.set(null);
    try {
      const updated = await this.api.updateUser(user.id, input);
      this.formKind.set(null);
      this.editingUser.set(null);
      this.toast.success(
        'Usuario actualizado',
        `${updated.fullName} · ${updated.active ? 'cuenta activa' : 'cuenta inactiva'}.`,
      );
      await this.loadAll(true);
    } catch (cause) {
      this.formError.set(toAppError(cause, 'UPDATE_USER_FAILED', 'No se pudo actualizar el usuario.').message);
    } finally {
      this.formSubmitting.set(false);
    }
  }

  private async submitUser(): Promise<void> {
    this.userForm.markAllAsTouched();
    if (this.userForm.invalid) return;
    const raw = this.userForm.getRawValue();
    if (
      raw.role === 'VOTANTE' &&
      (!raw.documentId.trim() || !raw.cipCode.trim() || !raw.region.trim() || !raw.chapter.trim())
    ) {
      this.formError.set(
        'Para un colegiado VOTANTE completa DNI ficticio, código CIP, código de departamento (p. ej. LIMA) y código de capítulo (p. ej. LIMA_CENTRO).',
      );
      return;
    }
    this.formSubmitting.set(true);
    this.formError.set(null);
    try {
      const created = await this.api.createUser({
        email: raw.email.trim().toLowerCase(),
        fullName: raw.fullName.trim(),
        password: raw.password,
        role: toApiRole(raw.role),
        documentId: raw.documentId.trim() || null,
        cipCode: raw.cipCode.trim() || null,
        region: raw.region.trim() || null,
        chapter: raw.chapter.trim() || null,
      });
      this.formKind.set(null);
      this.userForm.reset({
        fullName: '',
        email: '',
        password: '',
        role: 'VOTANTE',
        documentId: '',
        cipCode: '',
        region: '',
        chapter: '',
      });
      this.toast.success('Usuario creado', `${created.fullName} (${roleLabel(created.role)}) quedó registrado.`);
      await this.loadAll(true);
    } catch (cause) {
      this.formError.set(toAppError(cause, 'CREATE_USER_FAILED', 'No se pudo crear el usuario.').message);
    } finally {
      this.formSubmitting.set(false);
    }
  }

  // ── Helpers de plantilla ──────────────────────────────────────────────────
  formatNumber(value: number | null | undefined): string {
    return formatNumber(value);
  }

  formatDateTime(value: string | null): string {
    return formatDateTime(value);
  }

  short(value: string | null, start = 8, end = 6): string {
    return shortenHex(value, start, end);
  }

  kindLabel(kind: BallotKind): string {
    return ballotKindMeta(kind).title;
  }

  roleText(role: Role): string {
    return roleLabel(role);
  }

  roleVariant(role: Role): string {
    return role === 'ADMIN_ELECTORAL' ? 'info' : role === 'VOTANTE' ? 'success' : 'neutral';
  }

  stateBadgeVariant(state: ElectionState | null): string {
    return state === ELECTION_STATE.OPEN
      ? 'success'
      : state === ELECTION_STATE.CLOSED
        ? 'neutral'
        : state === ELECTION_STATE.PREPARATION
          ? 'warning'
          : 'neutral';
  }

  optionChainLabel(option: OptionRow): string {
    return option.chainRegistered ? 'Registrada' : 'Pendiente de registro';
  }
}
