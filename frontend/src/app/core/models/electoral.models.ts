export const ROLES = ['ADMIN_ELECTORAL', 'VOTANTE', 'PERSONERO_AUDITOR'] as const;
export type Role = (typeof ROLES)[number];

export const ELECTION_STATE = { PREPARATION: 0, OPEN: 1, CLOSED: 2 } as const;
export type ElectionState = (typeof ELECTION_STATE)[keyof typeof ELECTION_STATE];

export const ELECTION_STATE_LABELS: Record<ElectionState, string> = {
  0: 'Preparación',
  1: 'Abierta',
  2: 'Cerrada',
};

export type BallotKind = 'CONSEJO_NACIONAL' | 'CONSEJO_DEPARTAMENTAL' | 'CAPITULO';

export interface BallotKindMeta {
  kind: BallotKind;
  shortLabel: string;
  title: string;
  description: string;
  icon: string;
  scopeHint: string;
}

export const BALLOT_KINDS: readonly BallotKindMeta[] = [
  {
    kind: 'CONSEJO_NACIONAL',
    shortLabel: 'Nacional',
    title: 'Consejo Nacional',
    description: 'Elige a las autoridades de alcance nacional del colegio profesional.',
    icon: 'building-2',
    scopeHint: 'Aplica a todos los colegiados habilitados.',
  },
  {
    kind: 'CONSEJO_DEPARTAMENTAL',
    shortLabel: 'Departamental',
    title: 'Consejo Departamental / Asamblea',
    description: 'Representa a los colegiados de tu región en la asamblea correspondiente.',
    icon: 'map',
    scopeHint: 'Aplica según tu región electoral.',
  },
  {
    kind: 'CAPITULO',
    shortLabel: 'Capítulo',
    title: 'Capítulo',
    description: 'Elige a la directiva del capítulo profesional al que perteneces.',
    icon: 'users',
    scopeHint: 'Aplica según tu capítulo registrado.',
  },
] as const;

export function ballotKindMeta(kind: BallotKind): BallotKindMeta {
  return BALLOT_KINDS.find((item) => item.kind === kind) ?? BALLOT_KINDS[0];
}

export function isBallotKind(value: unknown): value is BallotKind {
  return typeof value === 'string' && BALLOT_KINDS.some((item) => item.kind === value);
}

export function isElectionState(value: unknown): value is ElectionState {
  return value === 0 || value === 1 || value === 2;
}

export interface User {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  documentId: string | null;
  cipCode: string | null;
  region: string | null;
  chapter: string | null;
  walletAddress: string | null;
  active: boolean;
  /** UUID público del colegiado/participante para `voterId = keccak256(utf8(id))`. */
  voterId?: string | null;
  departmentId?: string | null;
  chapterId?: string | null;
}

export interface BallotOption {
  id: string;
  number: number;
  name: string;
  candidateName: string | null;
  description: string | null;
  chainRegistered: boolean;
}

export interface Ballot {
  id: string;
  kind: BallotKind;
  title: string;
  description: string;
  chainRegistered: boolean;
  /** `jurisdictionId` on-chain devuelto por la API (bytes32 o UUID/código público). */
  jurisdictionId: string;
  options: BallotOption[];
}

export interface Election {
  id: string;
  name: string;
  description: string;
  startsAt: string | null;
  endsAt: string | null;
  jurisdiction: string;
  chainRegistered: boolean;
  ballots: Ballot[];
}

export interface VoterContext {
  electionId: string;
  userId: string;
  /** UUID público del colegiado/participante (voterId on-chain). */
  voterId: string | null;
  walletAddress: string | null;
  linkedAt: string | null;
  applicableBallotIds: string[];
  registry: {
    listed: boolean;
    region: string | null;
    chapter: string | null;
  };
}

export interface ElectionChainSnapshot {
  state: ElectionState;
  /** Electores registrados en el padrón on-chain (`getElection().voterCount`). */
  voterCount: number;
  ballotCount: number;
  /** Total de votos emitidos en todas las cédulas (`getElection().totalVotesCast`). */
  totalVotesCast: number;
}

export interface BallotVoterStatus {
  ballotId: string;
  eligible: boolean;
  hasVoted: boolean;
}

export interface VoterChainStatus {
  address: string;
  /** `voterId` on-chain (bytes32) resuelto por billetera o por UUID público. */
  voterId: string | null;
  registered: boolean;
  enabled: boolean;
  /** `registered && enabled` en el padrón. */
  eligible: boolean;
  /** Registro de credencial activo y SBT válido (`hasValidCredential`). */
  credentialValid: boolean;
  ballots: BallotVoterStatus[];
}

export interface OptionResult {
  /** UUID de la opción o `'blank'` para el voto en blanco (bytes32(0)). */
  optionId: string;
  votes: number;
}

export interface BallotResult {
  ballotId: string;
  totalVotes: number;
  options: OptionResult[];
}

export type AuditEventType =
  | 'ELECTION_REGISTERED'
  | 'BALLOT_REGISTERED'
  | 'OPTION_REGISTERED'
  | 'ELIGIBILITY_CHANGED'
  | 'CREDENTIAL_ISSUED'
  | 'CREDENTIAL_REVOKED'
  | 'ELECTION_STATE_CHANGED'
  | 'VOTE_CAST'
  | 'OTHER';

export interface AuditEvent {
  id: string;
  electionId: string | null;
  eventType: AuditEventType;
  summary: string;
  actor: string | null;
  txHash: string | null;
  logIndex: number | null;
  blockNumber: number | null;
  timestamp: string | null;
  chainId: number;
  contractAddress: string | null;
  source: 'api' | 'temporary-demo';
}

export interface SyncTransaction {
  id: string;
  electionId: string;
  kind: string;
  summary: string;
  status: 'pending' | 'confirmed' | 'failed';
  txHash: string | null;
  createdAt: string;
  error: string | null;
}

export interface WalletChallenge {
  id: string;
  address: string;
  message: string;
  expiresAt: string;
}

export interface WalletLinkResult {
  walletAddress: string;
  verifiedAt: string;
}

export type OperationType =
  | 'REGISTRAR_ELECCION'
  | 'REGISTRAR_CEDULA'
  | 'REGISTRAR_LISTA'
  | 'HABILITAR_PARTICIPANTE'
  | 'EMITIR_CREDENCIAL'
  | 'REVOCAR_CREDENCIAL'
  | 'ABRIR_ELECCION'
  | 'CERRAR_ELECCION';

export type OperationStatus = 'pending' | 'confirmed' | 'failed';

export type CredentialStatus = 'NO_EMITIDA' | 'PENDIENTE' | 'EMITIDA' | 'REVOCACION_PENDIENTE' | 'REVOCADA';

export interface OperationCallDescriptor {
  chainId: number;
  contractAddress: string;
  functionName: string;
  signature: string;
  args: unknown[];
  data: string;
}

/** Operación on-chain devuelta por FastAPI (`POST /admin/elections/{id}/operations`). */
export interface ChainOperation {
  id: string;
  electionId: string;
  operationType: OperationType;
  status: OperationStatus;
  idempotencyKey: string;
  targetType: string | null;
  targetId: string | null;
  chainId: number;
  contractAddress: string;
  callFunction: string | null;
  callArgs: unknown[];
  callData: string | null;
  call: OperationCallDescriptor | null;
  txHash: string | null;
  txFrom: string | null;
  blockNumber: number | null;
  blockHash: string | null;
  logIndex: number | null;
  eventName: string | null;
  confirmations: number;
  requiredConfirmations: number;
  attempts: number;
  failureCode: string | null;
  lastErrorCode: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
  confirmedAt: string | null;
  failedAt: string | null;
}

export interface OperationCreateInput {
  operationType: OperationType;
  idempotencyKey: string;
  ballotId?: string | null;
  listId?: string | null;
  participantId?: string | null;
  reason?: string | null;
}

export interface RollEntry {
  id: string;
  electionId: string;
  participantId: string;
  participantChainId: string;
  chainRegistered: boolean;
  credentialStatus: CredentialStatus;
  credentialTokenId: string | null;
  credentialWallet: string | null;
  credentialTxHash: string | null;
  walletAddress: string | null;
  walletLinkedAt: string | null;
  colegiadoId: string | null;
  colegiadoFullName: string | null;
  colegiadoCipCode: string | null;
  departmentCode: string | null;
  chapterCode: string | null;
}

export interface CreateElectionInput {
  name: string;
  description: string;
  /** Campo referencial de UI; la API FastAPI no lo persiste (las jurisdicciones viven en cédulas). */
  jurisdiction?: string;
  startsAt: string | null;
  endsAt: string | null;
}

export interface CreateBallotInput {
  kind: BallotKind;
  title: string;
  description: string;
  /** Código de jurisdicción del backend (p. ej. `LIMA`, `LIMA_CENTRO`); null para Nacional. */
  jurisdictionCode?: string | null;
}

export interface CreateOptionInput {
  number: number;
  name: string;
  candidateName: string | null;
  description: string | null;
}

export interface Jurisdiction {
  id: string;
  code: string;
  name: string;
  level: JurisdictionLevel;
  parentCode: string | null;
  chainJurisdictionId: string;
}

export type JurisdictionLevel = 'NACIONAL' | 'DEPARTAMENTAL' | 'CAPITULO';

export interface CreateUserInput {
  email: string;
  fullName: string;
  password: string;
  role: ApiRole;
  documentId: string | null;
  cipCode: string | null;
  region: string | null;
  chapter: string | null;
}

/** `PATCH /admin/users/{id}`: solo se envían los campos definidos. */
export interface UpdateUserInput {
  fullName?: string;
  status?: 'ACTIVO' | 'INACTIVO';
  password?: string;
  departmentCode?: string;
  chapterCode?: string;
}

export interface RevokedWallet {
  message: string;
  address: string;
  revokedAt: string;
}

/** Registro saneado de la bitácora administrativa (`GET /audit/log`). */
export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  electionId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export function normalizeRole(raw: unknown): Role {
  const normalized = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s/.-]+/g, '_');
  if (normalized === 'ADMIN_ELECTORAL' || normalized === 'ADMINISTRADOR_ELECTORAL') {
    return 'ADMIN_ELECTORAL';
  }
  if (normalized === 'VOTANTE') return 'VOTANTE';
  if (
    normalized === 'PERSONERO_AUDITOR' ||
    normalized === 'PERSONERO' ||
    normalized === 'AUDITOR' ||
    normalized === 'OBSERVADOR'
  ) {
    return 'PERSONERO_AUDITOR';
  }
  throw new Error(`Rol electoral no reconocido: ${String(raw ?? 'vacío')}`);
}

export function roleLabel(role: Role): string {
  switch (role) {
    case 'ADMIN_ELECTORAL':
      return 'Administrador electoral';
    case 'VOTANTE':
      return 'Votante';
    case 'PERSONERO_AUDITOR':
      return 'Personero / Auditor';
  }
}

export type ApiRole = 'ADMIN_ELECTORAL' | 'VOTANTE' | 'PERSONERO';

export function toApiRole(role: Role): ApiRole {
  return role === 'PERSONERO_AUDITOR' ? 'PERSONERO' : role;
}

export function homeForRole(role: Role): string {
  switch (role) {
    case 'ADMIN_ELECTORAL':
      return '/app/admin';
    case 'PERSONERO_AUDITOR':
      return '/app/auditoria';
    case 'VOTANTE':
      return '/app/votante';
  }
}

export type Permission = 'vote' | 'admin' | 'audit';

export function roleCan(role: Role | null | undefined, permission?: Permission): boolean {
  if (!permission) return true;
  if (!role) return false;
  switch (permission) {
    case 'vote':
      return role === 'VOTANTE';
    case 'admin':
      return role === 'ADMIN_ELECTORAL';
    case 'audit':
      return role === 'ADMIN_ELECTORAL' || role === 'PERSONERO_AUDITOR';
  }
}

export function ballotHasOption(ballot: Ballot, optionId: string): boolean {
  return ballot.options.some((option) => option.id === optionId);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
