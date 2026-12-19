import {
  AuditEvent,
  AuditLogEntry,
  Ballot,
  BallotOption,
  ChainOperation,
  CreateBallotInput,
  CreateElectionInput,
  CreateOptionInput,
  CreateUserInput,
  Election,
  Jurisdiction,
  OperationCreateInput,
  RevokedWallet,
  RollEntry,
  SyncTransaction,
  UpdateUserInput,
  User,
  VoterContext,
  WalletChallenge,
  WalletLinkResult,
} from '../models/electoral.models';

/**
 * Contrato de acceso a datos/metadatos (PostgreSQL vía FastAPI). La cadena es
 * la fuente de verdad de estado, habilitación, credencial y conteo; este
 * gateway solo aporta identidad, metadatos, desafíos y proyecciones de auditoría.
 */
export abstract class ElectoralApi {
  abstract listElections(): Promise<Election[]>;
  abstract getElection(electionId: string): Promise<Election>;
  abstract getMyVoterContext(electionId: string): Promise<VoterContext>;

  abstract createWalletChallenge(address: string): Promise<WalletChallenge>;
  abstract verifyWalletChallenge(challengeId: string, address: string, signature: string): Promise<WalletLinkResult>;

  abstract listUsers(): Promise<User[]>;
  abstract createUser(input: CreateUserInput): Promise<User>;
  abstract updateUser(userId: string, input: UpdateUserInput): Promise<User>;
  abstract revokeUserWallet(userId: string, reason?: string): Promise<RevokedWallet>;

  abstract listJurisdictions(): Promise<Jurisdiction[]>;

  abstract createElection(input: CreateElectionInput): Promise<Election>;
  abstract createBallot(electionId: string, input: CreateBallotInput): Promise<Ballot>;
  abstract createOption(electionId: string, ballotId: string, input: CreateOptionInput): Promise<BallotOption>;

  abstract listAuditEvents(electionId: string): Promise<AuditEvent[]>;
  abstract listAuditLog(electionId?: string | null, limit?: number): Promise<AuditLogEntry[]>;
  abstract listSyncTransactions(electionId: string): Promise<SyncTransaction[]>;

  // Padrón y operaciones on-chain (flujo real FastAPI, OpenAPI v1).
  abstract listRollEntries(electionId: string): Promise<RollEntry[]>;
  abstract addRollEntry(electionId: string, participantId: string): Promise<RollEntry>;
  abstract createChainOperation(electionId: string, input: OperationCreateInput): Promise<ChainOperation>;
  abstract attachChainOperationTx(operationId: string, txHash: string): Promise<ChainOperation>;
  abstract verifyChainOperation(operationId: string): Promise<ChainOperation>;
  abstract getChainOperation(operationId: string): Promise<ChainOperation>;
  abstract listChainOperations(electionId: string): Promise<ChainOperation[]>;
}
