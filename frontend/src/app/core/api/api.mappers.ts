import {
  AuditEvent,
  AuditEventType,
  AuditLogEntry,
  Ballot,
  BallotKind,
  BallotOption,
  ChainOperation,
  CredentialStatus,
  Election,
  Jurisdiction,
  JurisdictionLevel,
  OperationCallDescriptor,
  OperationStatus,
  OperationType,
  RollEntry,
  SyncTransaction,
  User,
  VoterContext,
  WalletChallenge,
  WalletLinkResult,
  isBallotKind,
} from '../models/electoral.models';
import { parseUser } from '../auth/auth.models';

type Dict = Record<string, unknown>;

function isDict(value: unknown): value is Dict {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function dict(value: unknown, label: string): Dict {
  if (!isDict(value)) {
    throw new Error(`Respuesta inválida: se esperaba un objeto para ${label}.`);
  }
  return value;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function pick(source: Dict, ...keys: string[]): unknown {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  return undefined;
}

function text(source: Dict, ...keys: string[]): string {
  const value = pick(source, ...keys);
  return typeof value === 'string' ? value.trim() : '';
}

function nullableText(source: Dict, ...keys: string[]): string | null {
  const value = text(source, ...keys);
  return value ? value : null;
}

function numeric(source: Dict, fallback: number, ...keys: string[]): number {
  const raw = pick(source, ...keys);
  if (raw === undefined || raw === null || raw === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function nullableNumber(source: Dict, ...keys: string[]): number | null {
  const raw = pick(source, ...keys);
  if (raw === undefined || raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function flag(source: Dict, ...keys: string[]): boolean {
  return pick(source, ...keys) === true;
}

function itemsOf(raw: unknown, label: string): unknown[] {
  if (Array.isArray(raw)) return raw;
  return array(dict(raw, label)['items']);
}

export function parseElection(raw: unknown): Election {
  const source = dict(raw, 'elección');
  const id = text(source, 'id', 'electionId', 'election_id');
  const name = text(source, 'name', 'title', 'nombre');
  if (!id || !name) throw new Error('La elección recibida no tiene id o nombre.');
  return {
    id,
    name,
    description: text(source, 'description', 'descripcion'),
    startsAt: nullableText(source, 'startsAt', 'starts_at', 'start_at', 'startDate', 'start_date'),
    endsAt: nullableText(source, 'endsAt', 'ends_at', 'end_at', 'endDate', 'end_date'),
    jurisdiction: text(source, 'jurisdiction', 'scope', 'ambito') || 'Perú — datos de prueba',
    chainRegistered: flag(source, 'chainRegistered', 'chain_registered'),
    ballots: array(pick(source, 'ballots', 'cedulas')).map(parseBallot),
  };
}

export function parseBallot(raw: unknown): Ballot {
  const source = dict(raw, 'cédula');
  const id = text(source, 'id', 'ballotId', 'ballot_id');
  if (!id) throw new Error('La cédula recibida no tiene id.');
  const scopeRaw = text(source, 'scope', 'kind', 'type', 'category', 'tipo').toUpperCase();
  const kind = parseBallotScope(scopeRaw);
  return {
    id,
    kind,
    title: text(source, 'title', 'name', 'titulo') || 'Cédula electoral',
    description: text(source, 'description', 'descripcion'),
    chainRegistered: flag(source, 'chainRegistered', 'chain_registered'),
    jurisdictionId: text(source, 'jurisdictionId', 'jurisdiction_id', 'jurisdiction_chain_id', 'jurisdiction'),
    options: array(pick(source, 'options', 'lists', 'listas', 'candidates')).map(parseOption),
  };
}

function parseBallotScope(raw: string): BallotKind {
  if (isBallotKind(raw)) return raw;
  if (raw === 'NACIONAL' || raw === 'CONSEJO_NACIONAL') return 'CONSEJO_NACIONAL';
  if (raw === 'DEPARTAMENTAL' || raw === 'CONSEJO_DEPARTAMENTAL') return 'CONSEJO_DEPARTAMENTAL';
  if (raw === 'CAPITULO' || raw === 'CAPÍTULO') return 'CAPITULO';
  return 'CONSEJO_NACIONAL';
}

export function parseOption(raw: unknown): BallotOption {
  const source = dict(raw, 'opción');
  const id = text(source, 'id', 'optionId', 'option_id', 'listId', 'list_id');
  if (!id) throw new Error('La opción recibida no tiene id.');
  const number = numeric(source, 0, 'number', 'numero', 'position', 'order');
  const candidates = array(source['candidates']).map((item) => dict(item, 'candidato'));
  const candidateNames = candidates
    .map((candidate) => text(candidate, 'fullName', 'full_name', 'name'))
    .filter(Boolean);
  const candidateName =
    nullableText(source, 'candidateName', 'candidate_name', 'candidate', 'candidato') ??
    (candidateNames.length > 0 ? candidateNames.join(', ') : null);
  return {
    id,
    number: Number.isInteger(number) ? number : 0,
    name: text(source, 'name', 'title', 'nombre', 'listName') || 'Lista sin nombre',
    candidateName,
    description: nullableText(source, 'description', 'descripcion', 'slogan'),
    chainRegistered: flag(source, 'chainRegistered', 'chain_registered'),
  };
}

export function parseUserList(raw: unknown): User[] {
  return itemsOf(raw, 'usuarios').map(parseUser);
}

export function parseElectionList(raw: unknown): Election[] {
  return itemsOf(raw, 'elecciones').map(parseElection);
}

export function parseVoterContext(raw: unknown, electionId: string): VoterContext {
  const source = dict(raw, 'participación del votante');
  // Respuesta real: `GET /me/elections/{id}/participation` (ParticipationOut).
  if (Array.isArray(source['ballots']) || 'participant_chain_id' in source || 'enrolled' in source) {
    const wallet = isDict(source['wallet']) ? source['wallet'] : null;
    const participant = isDict(source['participant']) ? source['participant'] : {};
    const ballots = array(source['ballots']).map((item) => dict(item, 'cédula de participación'));
    const applicable = ballots
      .filter((ballot) => text(ballot, 'eligibility_status', 'eligibilityStatus').toUpperCase() !== 'NO_HABILITADA')
      .map((ballot) => text(ballot, 'ballot_id', 'ballotId', 'id'))
      .filter(Boolean);
    const participantId =
      nullableText(participant, 'id') ??
      nullableText(source, 'participant_id', 'participantId', 'colegiado_id', 'colegiadoId') ??
      '';
    return {
      electionId: electionId || text(source, 'election_id', 'electionId'),
      userId: participantId,
      voterId: nullableText(source, 'participant_chain_id', 'participantChainId', 'voter_id', 'voterId'),
      walletAddress: wallet ? nullableText(wallet, 'address', 'wallet_address') : nullableText(source, 'walletAddress', 'wallet_address'),
      linkedAt: wallet ? nullableText(wallet, 'linked_at', 'linkedAt') : nullableText(source, 'linkedAt', 'linked_at'),
      applicableBallotIds: applicable,
      registry: {
        listed: source['enrolled'] === true || source['listed'] === true,
        region: nullableText(participant, 'department_code', 'departmentCode', 'department_name', 'region') ?? null,
        chapter: nullableText(participant, 'chapter_code', 'chapterCode', 'chapter_name', 'chapter') ?? null,
      },
    };
  }
  // Compatibilidad con la forma plana usada en pruebas/adaptadores.
  const registry = isDict(source['registry']) ? source['registry'] : {};
  return {
    electionId: text(source, 'electionId', 'election_id') || electionId,
    userId: text(source, 'userId', 'user_id'),
    voterId: nullableText(source, 'voterId', 'voter_id', 'participantChainId', 'participant_chain_id'),
    walletAddress: nullableText(source, 'walletAddress', 'wallet_address'),
    linkedAt: nullableText(source, 'linkedAt', 'linked_at'),
    applicableBallotIds: array(pick(source, 'applicableBallotIds', 'applicable_ballot_ids', 'ballotIds')).filter(
      (value): value is string => typeof value === 'string',
    ),
    registry: {
      listed: registry['listed'] === true || source['listed'] === true,
      region: nullableText(registry, 'region') ?? nullableText(source, 'region'),
      chapter: nullableText(registry, 'chapter') ?? nullableText(source, 'chapter'),
    },
  };
}

export function parseWalletChallenge(raw: unknown): WalletChallenge {
  const source = dict(raw, 'desafío de billetera');
  const id = text(source, 'id', 'challengeId', 'challenge_id');
  const message = text(source, 'message');
  const expiresAt = text(source, 'expiresAt', 'expires_at');
  if (!id || !message || !expiresAt) {
    throw new Error('El desafío de vinculación recibió una respuesta incompleta.');
  }
  return {
    id,
    address: text(source, 'address', 'walletAddress', 'wallet_address'),
    message,
    expiresAt,
  };
}

export function parseWalletLinkResult(raw: unknown): WalletLinkResult {
  const source = dict(raw, 'resultado de vinculación');
  const wallet = isDict(source['wallet']) ? source['wallet'] : {};
  const walletAddress =
    text(wallet, 'address') || text(source, 'walletAddress', 'wallet_address', 'address');
  if (!walletAddress) throw new Error('La vinculación no devolvió la dirección verificada.');
  return {
    walletAddress,
    verifiedAt: text(wallet, 'linked_at', 'linkedAt') || text(source, 'verifiedAt', 'verified_at') || new Date().toISOString(),
  };
}

const EVENT_TYPE_BY_NAME: Record<string, AuditEventType> = {
  VOTECAST: 'VOTE_CAST',
  CREDENTIALISSUED: 'CREDENTIAL_ISSUED',
  CREDENTIALREVOKED: 'CREDENTIAL_REVOKED',
  VOTERREGISTERED: 'ELIGIBILITY_CHANGED',
  VOTERENABLEDCHANGED: 'ELIGIBILITY_CHANGED',
  VOTERJURISDICTIONUPDATED: 'ELIGIBILITY_CHANGED',
  ELECTIONOPENED: 'ELECTION_STATE_CHANGED',
  ELECTIONCLOSED: 'ELECTION_STATE_CHANGED',
  ELECTIONCREATED: 'ELECTION_REGISTERED',
  BALLOTCREATED: 'BALLOT_REGISTERED',
  OPTIONADDED: 'OPTION_REGISTERED',
  WALLETREPLACED: 'OTHER',
};

const EVENT_SUMMARIES: Record<string, string> = {
  VoteCast: 'Voto emitido en una cédula (VoteCast)',
  ElectionCreated: 'Elección registrada en cadena (ElectionCreated)',
  BallotCreated: 'Cédula registrada en cadena (BallotCreated)',
  OptionAdded: 'Lista agregada a una cédula (OptionAdded)',
  VoterRegistered: 'Votante registrado en el padrón on-chain (VoterRegistered)',
  VoterEnabledChanged: 'Habilitación de votante actualizada (VoterEnabledChanged)',
  VoterJurisdictionUpdated: 'Jurisdicción de votante actualizada (VoterJurisdictionUpdated)',
  CredentialIssued: 'Credencial SBT emitida (CredentialIssued)',
  CredentialRevoked: 'Credencial SBT revocada (CredentialRevoked)',
  WalletReplaced: 'Billetera reemplazada en el contrato (WalletReplaced)',
  ElectionOpened: 'Elección abierta (ElectionOpened)',
  ElectionClosed: 'Elección cerrada (ElectionClosed)',
};

function eventTypeFrom(raw: string): AuditEventType {
  const upper = raw.toUpperCase();
  if (upper in EVENT_TYPE_BY_NAME) return EVENT_TYPE_BY_NAME[upper];
  const known: readonly AuditEventType[] = [
    'VOTE_CAST',
    'CREDENTIAL_ISSUED',
    'CREDENTIAL_REVOKED',
    'ELIGIBILITY_CHANGED',
    'ELECTION_STATE_CHANGED',
    'ELECTION_REGISTERED',
    'BALLOT_REGISTERED',
    'OPTION_REGISTERED',
  ];
  return (known as readonly string[]).includes(upper) ? (upper as AuditEventType) : 'OTHER';
}

export function parseAuditEvent(raw: unknown): AuditEvent {
  const source = dict(raw, 'evento de auditoría');
  const rawName = text(source, 'event_name', 'eventName', 'eventType', 'event_type', 'type');
  const args = isDict(source['args']) ? source['args'] : {};
  const logIndex = nullableNumber(source, 'logIndex', 'log_index');
  const blockNumber = nullableNumber(source, 'blockNumber', 'block_number');
  const txHash = nullableText(source, 'txHash', 'tx_hash');
  return {
    id: text(source, 'id') || `${txHash ?? 'evento'}:${logIndex ?? 'na'}`,
    electionId: nullableText(source, 'electionId', 'election_id'),
    eventType: eventTypeFrom(rawName),
    summary: text(source, 'summary', 'description', 'message') || EVENT_SUMMARIES[rawName] || `Evento on-chain ${rawName || 'desconocido'}`,
    actor:
      nullableText(source, 'actor', 'walletAddress', 'wallet_address') ??
      nullableText(args, 'wallet', 'voterId', 'account'),
    txHash,
    logIndex,
    blockNumber,
    timestamp: nullableText(source, 'timestamp', 'createdAt', 'created_at', 'blockTimestamp'),
    chainId: numeric(source, 0, 'chainId', 'chain_id'),
    contractAddress: nullableText(source, 'contractAddress', 'contract_address'),
    source: 'api',
  };
}

export function parseAuditEvents(raw: unknown): AuditEvent[] {
  return itemsOf(raw, 'eventos').map(parseAuditEvent);
}

export function parseSyncTransactions(raw: unknown): SyncTransaction[] {
  return itemsOf(raw, 'transacciones').map((item) => {
    const source = dict(item, 'transacción de sincronización');
    const rawStatus = text(source, 'status', 'estado').toLowerCase();
    const status: SyncTransaction['status'] =
      rawStatus === 'confirmed' ? 'confirmed' : rawStatus === 'failed' ? 'failed' : 'pending';
    const operationType = text(source, 'operation_type', 'operationType', 'kind', 'operation', 'type');
    const callFunction = text(source, 'call_function', 'callFunction');
    const call = isDict(source['call']) ? source['call'] : {};
    return {
      id: text(source, 'id') || crypto.randomUUID(),
      electionId: text(source, 'electionId', 'election_id'),
      kind: operationType || 'operación',
      summary:
        text(source, 'summary', 'description') ||
        [operationType, callFunction || text(call, 'function')].filter(Boolean).join(' · ') ||
        'Operación de cadena',
      status,
      txHash: nullableText(source, 'txHash', 'tx_hash'),
      createdAt: text(source, 'createdAt', 'created_at') || new Date().toISOString(),
      error:
        nullableText(source, 'error', 'errorMessage', 'error_message') ??
        nullableText(source, 'last_error', 'lastError') ??
        nullableText(source, 'failure_code', 'failureCode'),
    };
  });
}

export function parseChainOperation(raw: unknown): ChainOperation {
  const source = dict(raw, 'operación de cadena');
  const id = text(source, 'id', 'operationId', 'operation_id');
  if (!id) throw new Error('La operación de cadena no tiene id.');
  const rawStatus = text(source, 'status').toLowerCase();
  const status: OperationStatus =
    rawStatus === 'confirmed' ? 'confirmed' : rawStatus === 'failed' ? 'failed' : 'pending';
  const callSource = isDict(source['call']) ? source['call'] : null;
  const call: OperationCallDescriptor | null = callSource
    ? {
        chainId: numeric(callSource, 0, 'chain_id', 'chainId'),
        contractAddress: text(callSource, 'contract_address', 'contractAddress'),
        functionName: text(callSource, 'function', 'functionName', 'function_name'),
        signature: text(callSource, 'signature'),
        args: array(callSource['args']),
        data: text(callSource, 'data'),
      }
    : null;
  const operationType = (text(source, 'operation_type', 'operationType') || 'REGISTRAR_ELECCION') as OperationType;
  return {
    id,
    electionId: text(source, 'election_id', 'electionId'),
    operationType,
    status,
    idempotencyKey: text(source, 'idempotency_key', 'idempotencyKey'),
    targetType: nullableText(source, 'target_type', 'targetType'),
    targetId: nullableText(source, 'target_id', 'targetId'),
    chainId: numeric(source, 0, 'chain_id', 'chainId'),
    contractAddress: text(source, 'contract_address', 'contractAddress'),
    callFunction: nullableText(source, 'call_function', 'callFunction'),
    callArgs: array(source['call_args'] ?? source['callArgs']),
    callData: nullableText(source, 'call_data', 'callData'),
    call,
    txHash: nullableText(source, 'tx_hash', 'txHash'),
    txFrom: nullableText(source, 'tx_from', 'txFrom'),
    blockNumber: nullableNumber(source, 'block_number', 'blockNumber'),
    blockHash: nullableText(source, 'block_hash', 'blockHash'),
    logIndex: nullableNumber(source, 'log_index', 'logIndex'),
    eventName: nullableText(source, 'event_name', 'eventName'),
    confirmations: numeric(source, 0, 'confirmations'),
    requiredConfirmations: numeric(source, 1, 'required_confirmations', 'requiredConfirmations'),
    attempts: numeric(source, 0, 'attempts'),
    failureCode: nullableText(source, 'failure_code', 'failureCode'),
    lastErrorCode: nullableText(source, 'last_error_code', 'lastErrorCode'),
    lastError: nullableText(source, 'last_error', 'lastError'),
    createdAt: text(source, 'created_at', 'createdAt') || new Date().toISOString(),
    updatedAt: text(source, 'updated_at', 'updatedAt') || new Date().toISOString(),
    confirmedAt: nullableText(source, 'confirmed_at', 'confirmedAt'),
    failedAt: nullableText(source, 'failed_at', 'failedAt'),
  };
}

export function parseChainOperations(raw: unknown): ChainOperation[] {
  return itemsOf(raw, 'operaciones').map(parseChainOperation);
}

export function parseRollEntry(raw: unknown): RollEntry {
  const source = dict(raw, 'entrada del padrón');
  const colegiado = isDict(source['colegiado']) ? source['colegiado'] : {};
  const wallet = isDict(source['wallet']) ? source['wallet'] : {};
  const rawCredential = text(source, 'credential_status', 'credentialStatus').toUpperCase();
  const allowed: readonly CredentialStatus[] = ['NO_EMITIDA', 'PENDIENTE', 'EMITIDA', 'REVOCACION_PENDIENTE', 'REVOCADA'];
  const credentialStatus: CredentialStatus = (allowed as readonly string[]).includes(rawCredential)
    ? (rawCredential as CredentialStatus)
    : 'NO_EMITIDA';
  return {
    id: text(source, 'id'),
    electionId: text(source, 'election_id', 'electionId'),
    participantId: text(source, 'participant_id', 'participantId'),
    participantChainId: text(source, 'participant_chain_id', 'participantChainId'),
    chainRegistered: flag(source, 'chain_registered', 'chainRegistered'),
    credentialStatus,
    credentialTokenId: nullableText(source, 'credential_token_id', 'credentialTokenId'),
    credentialWallet: nullableText(source, 'credential_wallet', 'credentialWallet'),
    credentialTxHash: nullableText(source, 'credential_tx_hash', 'credentialTxHash'),
    walletAddress: nullableText(wallet, 'address') ?? nullableText(source, 'credential_wallet', 'credentialWallet'),
    walletLinkedAt: nullableText(wallet, 'linked_at', 'linkedAt'),
    colegiadoId: nullableText(colegiado, 'id'),
    colegiadoFullName: nullableText(colegiado, 'full_name', 'fullName'),
    colegiadoCipCode: nullableText(colegiado, 'cip_code', 'cipCode'),
    departmentCode: nullableText(colegiado, 'department_code', 'departmentCode'),
    chapterCode: nullableText(colegiado, 'chapter_code', 'chapterCode'),
  };
}

export function parseRollEntries(raw: unknown): RollEntry[] {
  return itemsOf(raw, 'padrón').map(parseRollEntry);
}

/** `JurisdictionOut[]` (`GET /jurisdictions` / `GET /admin/jurisdictions`). */
export function parseJurisdictions(raw: unknown): Jurisdiction[] {
  return itemsOf(raw, 'jurisdicciones').map((item) => {
    const source = dict(item, 'jurisdicción');
    const code = text(source, 'code');
    if (!code) throw new Error('La jurisdicción recibida no tiene código.');
    const rawLevel = text(source, 'level').toUpperCase();
    const level: JurisdictionLevel =
      rawLevel === 'DEPARTAMENTAL' || rawLevel === 'CAPITULO' ? rawLevel : 'NACIONAL';
    return {
      id: text(source, 'id'),
      code,
      name: text(source, 'name', 'nombre') || code,
      level,
      parentCode: nullableText(source, 'parent_code', 'parentCode'),
      chainJurisdictionId: text(source, 'chain_jurisdiction_id', 'chainJurisdictionId'),
    };
  });
}

/** `AuditLogPage` (`GET /audit/log`): bitácora administrativa saneada. */
export function parseAuditLogEntries(raw: unknown): AuditLogEntry[] {
  return itemsOf(raw, 'bitácora').map((item) => {
    const source = dict(item, 'registro de bitácora');
    return {
      id: text(source, 'id') || crypto.randomUUID(),
      actorUserId: nullableText(source, 'actor_user_id', 'actorUserId'),
      actorRole: nullableText(source, 'actor_role', 'actorRole'),
      action: text(source, 'action') || 'ACCIÓN',
      entityType: text(source, 'entity_type', 'entityType') || 'entidad',
      entityId: nullableText(source, 'entity_id', 'entityId'),
      electionId: nullableText(source, 'election_id', 'electionId'),
      details: isDict(source['details']) ? source['details'] : {},
      createdAt: text(source, 'created_at', 'createdAt') || '',
    };
  });
}
