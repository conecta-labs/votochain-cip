import { AppError } from '../errors/app-error';
import { ELECTORAL_CONTRACT_INTERFACE } from './contract.abi';

interface ContractErrorLike {
  code?: unknown;
  reason?: unknown;
  shortMessage?: unknown;
  message?: unknown;
  data?: unknown;
  revert?: { name?: unknown };
  hash?: unknown;
  receipt?: { hash?: string | null; status?: unknown };
  info?: { error?: { code?: unknown; data?: unknown; message?: unknown } };
  error?: { code?: unknown; data?: unknown; message?: unknown; reason?: unknown };
  errorName?: unknown;
}

/**
 * Errores personalizados del ABI v1.0.0 (`VotoChainElection` +
 * `VotoChainCredential`) traducidos a mensajes accionables en español.
 */
const KNOWN_ERRORS: Record<string, { code: string; message: string }> = {
  AlreadyVoted: {
    code: 'ALREADY_VOTED',
    message: 'El contrato rechazó el doble voto: esta identidad electoral ya votó en esta cédula.',
  },
  ElectionNotOpen: {
    code: 'ELECTION_NOT_OPEN',
    message: 'La elección no está abierta para recibir votos.',
  },
  ElectionClosed: {
    code: 'ELECTION_CLOSED',
    message: 'La elección está cerrada; el contrato ya no acepta votos.',
  },
  ElectionNotFound: {
    code: 'ELECTION_NOT_FOUND',
    message: 'La elección no existe en la cadena.',
  },
  ElectionAlreadyExists: {
    code: 'ELECTION_ALREADY_EXISTS',
    message: 'La elección ya fue registrada en la cadena.',
  },
  ElectionNotInPreparation: {
    code: 'ELECTION_NOT_PREPARATION',
    message: 'La elección ya no está en preparación; esta operación está bloqueada por el contrato.',
  },
  RevocationNotAllowed: {
    code: 'REVOCATION_NOT_ALLOWED',
    message: 'No se puede revocar una credencial con la elección cerrada.',
  },
  NoCredentialForWallet: {
    code: 'NO_CREDENTIAL_FOR_WALLET',
    message: 'Esta billetera no tiene una credencial electoral activa en el contrato.',
  },
  CredentialNotValid: {
    code: 'INVALID_CREDENTIAL',
    message: 'La credencial electoral no es válida, fue revocada o no corresponde a esta billetera.',
  },
  NoActiveCredential: {
    code: 'NO_ACTIVE_CREDENTIAL',
    message: 'El votante no tiene una credencial activa en el contrato.',
  },
  CredentialAlreadyActive: {
    code: 'CREDENTIAL_ALREADY_ACTIVE',
    message: 'El votante ya tiene una credencial activa; revócala antes de emitir otra.',
  },
  WalletAlreadyCredentialed: {
    code: 'WALLET_ALREADY_CREDENTIALED',
    message: 'La billetera ya está vinculada a otra identidad electoral.',
  },
  VoterNotEnabled: {
    code: 'VOTER_NOT_ENABLED',
    message: 'Tu habilitación en el padrón está desactivada.',
  },
  VoterNotInJurisdiction: {
    code: 'NOT_IN_JURISDICTION',
    message: 'Esta cédula no corresponde a tu departamento o capítulo registrado.',
  },
  VoterNotFound: {
    code: 'VOTER_NOT_FOUND',
    message: 'El votante no está registrado en el padrón de esta elección.',
  },
  VoterAlreadyRegistered: {
    code: 'VOTER_ALREADY_REGISTERED',
    message: 'El votante ya está registrado en el padrón de esta elección.',
  },
  OptionNotFound: {
    code: 'INVALID_OPTION',
    message: 'La opción seleccionada no es válida para esta cédula.',
  },
  OptionAlreadyExists: {
    code: 'OPTION_ALREADY_EXISTS',
    message: 'La lista u opción ya está registrada en esta cédula.',
  },
  InvalidOption: {
    code: 'INVALID_OPTION',
    message: 'La opción seleccionada no es válida para esta cédula.',
  },
  InvalidBallot: {
    code: 'INVALID_BALLOT',
    message: 'La cédula no pertenece a esta elección.',
  },
  BallotNotFound: {
    code: 'BALLOT_NOT_FOUND',
    message: 'La cédula no existe en esta elección.',
  },
  BallotAlreadyExists: {
    code: 'BALLOT_ALREADY_EXISTS',
    message: 'La cédula ya está registrada en esta elección.',
  },
  BallotHasNoOptions: {
    code: 'BALLOT_HAS_NO_OPTIONS',
    message: 'La cédula no tiene listas registradas.',
  },
  NoBallots: {
    code: 'NO_BALLOTS',
    message: 'La elección no tiene cédulas registradas.',
  },
  NoVoters: {
    code: 'NO_VOTERS',
    message: 'La elección no tiene votantes registrados.',
  },
  TooManyBallots: {
    code: 'TOO_MANY_BALLOTS',
    message: 'Se alcanzó el máximo de 16 cédulas por elección.',
  },
  TooManyOptions: {
    code: 'TOO_MANY_OPTIONS',
    message: 'Se alcanzó el máximo de 64 opciones por cédula.',
  },
  SameWallet: {
    code: 'SAME_WALLET',
    message: 'La nueva billetera debe ser distinta de la actual.',
  },
  AccessControlUnauthorizedAccount: {
    code: 'NOT_AUTHORIZED',
    message:
      'Tu cuenta no tiene el rol requerido en el contrato para esta operación (ADMIN_ELECTORAL_ROLE o CREDENTIAL_ISSUER_ROLE).',
  },
  NotAuthorized: {
    code: 'NOT_AUTHORIZED',
    message: 'La cuenta conectada no tiene autorización en el contrato para esta operación.',
  },
  InvalidElectionId: { code: 'INVALID_INPUT', message: 'El identificador de elección no es válido.' },
  InvalidBallotId: { code: 'INVALID_INPUT', message: 'El identificador de cédula no es válido.' },
  InvalidVoterId: { code: 'INVALID_INPUT', message: 'El identificador de votante no es válido.' },
  InvalidOptionId: { code: 'INVALID_INPUT', message: 'El identificador de opción no es válido.' },
  InvalidWallet: { code: 'INVALID_ADDRESS', message: 'La dirección de billetera no es válida.' },
  InvalidVoterJurisdiction: {
    code: 'INVALID_INPUT',
    message: 'La jurisdicción del votante no es válida para el contrato.',
  },
  InvalidJurisdictionForScope: {
    code: 'INVALID_INPUT',
    message: 'La jurisdicción no corresponde al ámbito de la cédula.',
  },
  InvalidName: { code: 'INVALID_INPUT', message: 'El nombre está vacío o supera los 96 bytes permitidos.' },
  InvalidPageSize: { code: 'INVALID_INPUT', message: 'El tamaño de página solicitado no es válido.' },
  InvalidAddress: { code: 'INVALID_ADDRESS', message: 'La dirección de billetera no es válida.' },
  InvalidStateTransition: {
    code: 'INVALID_STATE_TRANSITION',
    message: 'El contrato rechazó la transición de estado solicitada.',
  },
  CredentialNotTransferable: {
    code: 'SBT_NOT_TRANSFERABLE',
    message: 'La credencial electoral es intransferible y no puede moverse a otra billetera.',
  },
  ApprovalsDisabled: {
    code: 'SBT_APPROVALS_DISABLED',
    message: 'La credencial electoral no permite aprobaciones ni delegaciones.',
  },
  CredentialAlreadyMinted: {
    code: 'CREDENTIAL_ALREADY_MINTED',
    message: 'La credencial de esta identidad ya fue acuñada.',
  },
  CredentialNotActive: {
    code: 'CREDENTIAL_NOT_ACTIVE',
    message: 'La credencial ya no está activa.',
  },
  InvalidCredentialData: {
    code: 'INVALID_CREDENTIAL_DATA',
    message: 'Los datos de la credencial no son válidos para el contrato.',
  },
  ERC721NonexistentToken: {
    code: 'CREDENTIAL_NOT_FOUND',
    message: 'La credencial no existe o ya fue quemada.',
  },
};

const KEYWORD_RULES: Array<[RegExp, string]> = [
  [/alreadyvoted|already voted|doble voto|ya vot/i, 'AlreadyVoted'],
  [/electionnotopen|not open|no abierta|no está abierta/i, 'ElectionNotOpen'],
  [/electionclosed|closed|cerrada/i, 'ElectionClosed'],
  [/electionnotinpreparation|not in preparation|preparaci[oó]n/i, 'ElectionNotInPreparation'],
  [/nocredentialforwallet|sin credencial/i, 'NoCredentialForWallet'],
  [/credentialnotvalid|invalidcredential|credencial/i, 'CredentialNotValid'],
  [/voter\/?notenabled|voter\/?not enabled|habilitaci[oó]n/i, 'VoterNotEnabled'],
  [/voter\/?notinjuri|jurisdicci[oó]n/i, 'VoterNotInJurisdiction'],
  [/optionnotfound|option|opci[oó]n/i, 'OptionNotFound'],
  [/ballotnotfound|ballot/i, 'BallotNotFound'],
  [/accesscontrolunauthorized|notauthorized|unauthorized|missing role/i, 'AccessControlUnauthorizedAccount'],
];

/** Normaliza cualquier fallo de Ethers/MetaMask/contrato a un AppError legible. */
export function parseContractError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const source = (error ?? {}) as ContractErrorLike;
  const code = String(source.code ?? '');
  const nestedCode = source.info?.error?.code ?? source.error?.code;

  if (code === 'ACTION_REJECTED' || nestedCode === 4001 || nestedCode === 'ACTION_REJECTED') {
    return new AppError(
      'SIGNATURE_REJECTED',
      'Rechazaste la solicitud en MetaMask. No se envió ninguna transacción.',
      undefined,
      error,
    );
  }

  if (code === 'INSUFFICIENT_FUNDS') {
    return new AppError(
      'INSUFFICIENT_FUNDS',
      'La cuenta conectada no tiene fondos suficientes para pagar el gas de la transacción.',
      undefined,
      error,
    );
  }

  if (code === 'NETWORK_ERROR' || code === 'SERVER_ERROR' || code === 'TIMEOUT') {
    return new AppError(
      'CHAIN_NETWORK_ERROR',
      'No se pudo comunicar con la red configurada. Revisa el RPC y tu conexión e inténtalo de nuevo.',
      undefined,
      error,
    );
  }

  if (code === 'TRANSACTION_REPLACED') {
    const reason = String(source.reason ?? '').toLowerCase();
    const replacementHash = source.receipt && typeof source.receipt.hash === 'string' ? source.receipt.hash : null;
    const isCancelled = reason.includes('cancel') || reason.includes('denied');
    return new AppError(
      'TX_REPLACED',
      isCancelled
        ? 'La transacción fue cancelada o reemplazada antes de confirmarse. No se marcó ninguna operación como confirmada.'
        : `La transacción fue reemplazada por otra${replacementHash ? ` (${shortHash(replacementHash)})` : ''}. Verifica el estado antes de reintentar.`,
      undefined,
      error,
    );
  }

  const revertName = extractCustomErrorName(source);
  if (revertName && KNOWN_ERRORS[revertName]) {
    const known = KNOWN_ERRORS[revertName];
    return new AppError(known.code, known.message, undefined, error);
  }

  const reason = String(source.reason ?? source.shortMessage ?? source.message ?? '').trim();
  const hinted = mapByKeyword(reason);
  if (hinted) return new AppError(hinted.code, hinted.message, undefined, error);

  if (code === 'CALL_EXCEPTION' || /revert/i.test(reason)) {
    return new AppError(
      'CONTRACT_REVERTED',
      reason && reason.length < 180
        ? `El contrato rechazó la operación: ${reason.replace(/^execution reverted:?\s*/i, '')}`
        : 'El contrato rechazó la operación (revert sin detalle).',
      undefined,
      error,
    );
  }

  return new AppError(
    'CONTRACT_UNKNOWN_ERROR',
    reason && reason.length < 200
      ? reason
      : 'No se pudo completar la operación con el contrato. Revisa la red e inténtalo de nuevo.',
    undefined,
    error,
  );
}

function extractCustomErrorName(source: ContractErrorLike): string | null {
  if (typeof source.revert?.name === 'string') return source.revert.name;
  if (typeof source.errorName === 'string') return source.errorName;
  const candidates = [source.data, source.error?.data, source.info?.error?.data];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.startsWith('0x')) continue;
    try {
      const parsed = ELECTORAL_CONTRACT_INTERFACE.parseError(candidate);
      if (parsed) return parsed.name;
    } catch {
      // El dato no corresponde a un error conocido del ABI; seguir con el texto.
    }
  }
  return null;
}

function mapByKeyword(reason: string): { code: string; message: string } | null {
  const normalized = reason.toLowerCase();
  for (const [pattern, errorName] of KEYWORD_RULES) {
    if (pattern.test(normalized)) return KNOWN_ERRORS[errorName];
  }
  return null;
}

function shortHash(hash: string): string {
  return hash.length > 18 ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash;
}
