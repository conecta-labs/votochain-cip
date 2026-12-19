import { Injectable, inject } from '@angular/core';
import { ElectoralApi } from '../api/electoral-api';
import { AppError } from '../errors/app-error';
import { AuthSessionStore } from '../auth/auth-session.store';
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
import {
  DEMO_ELECTIONS,
  DEMO_JURISDICTIONS,
  DEMO_USERS,
  demoAuditEvents,
  demoAuditLog,
  demoRollEntries,
  demoVoterContext,
} from './demo-data';

function demoReadOnly(action: string): AppError {
  return new AppError(
    'DEMO_READ_ONLY',
    `"${action}" requiere el backend FastAPI y el contrato reales. El modo demostración temporal es solo lectura.`,
  );
}

/**
 * ADAPTADOR TEMPORAL SOLO LECTURA para recorrer la interfaz sin backend/ABI.
 * Cualquier escritura o vinculación de billetera se rechaza explícitamente:
 * nunca simula votos, credenciales ni transacciones confirmadas.
 */
@Injectable({ providedIn: 'root' })
export class TemporaryElectoralApi extends ElectoralApi {
  private readonly store = inject(AuthSessionStore);

  async listElections(): Promise<Election[]> {
    return DEMO_ELECTIONS.map((election) => structuredClone(election));
  }

  async getElection(electionId: string): Promise<Election> {
    const found = DEMO_ELECTIONS.find((election) => election.id === electionId);
    if (!found) throw new AppError('API_NOT_FOUND', 'Elección demo no encontrada.', 404);
    return structuredClone(found);
  }

  async getMyVoterContext(electionId: string): Promise<VoterContext> {
    const userId = this.store.user()?.id ?? DEMO_USERS[1].id;
    return demoVoterContext(userId);
  }

  async listUsers(): Promise<User[]> {
    return DEMO_USERS.map((user) => ({ ...user }));
  }

  async listAuditEvents(_electionId: string): Promise<AuditEvent[]> {
    return demoAuditEvents().map((event) => ({ ...event }));
  }

  async listAuditLog(_electionId?: string | null, _limit?: number): Promise<AuditLogEntry[]> {
    return demoAuditLog().map((entry) => ({ ...entry, details: { ...entry.details } }));
  }

  async listJurisdictions(): Promise<Jurisdiction[]> {
    return DEMO_JURISDICTIONS.map((item) => ({ ...item }));
  }

  updateUser(_userId: string, _input: UpdateUserInput): Promise<User> {
    return Promise.reject(demoReadOnly('Editar usuario'));
  }

  revokeUserWallet(_userId: string, _reason?: string): Promise<RevokedWallet> {
    return Promise.reject(demoReadOnly('Revocar billetera'));
  }

  async listSyncTransactions(_electionId: string): Promise<SyncTransaction[]> {
    return [];
  }

  async listRollEntries(_electionId: string): Promise<RollEntry[]> {
    return demoRollEntries();
  }

  addRollEntry(_electionId: string, _participantId: string): Promise<RollEntry> {
    return Promise.reject(demoReadOnly('Incluir colegiado en el padrón'));
  }

  createChainOperation(_electionId: string, _input: OperationCreateInput): Promise<ChainOperation> {
    return Promise.reject(demoReadOnly('Crear operación on-chain'));
  }

  attachChainOperationTx(_operationId: string, _txHash: string): Promise<ChainOperation> {
    return Promise.reject(demoReadOnly('Adjuntar transacción'));
  }

  verifyChainOperation(_operationId: string): Promise<ChainOperation> {
    return Promise.reject(demoReadOnly('Verificar operación'));
  }

  getChainOperation(_operationId: string): Promise<ChainOperation> {
    return Promise.reject(demoReadOnly('Consultar operación'));
  }

  async listChainOperations(_electionId: string): Promise<ChainOperation[]> {
    return [];
  }

  createWalletChallenge(_address: string): Promise<WalletChallenge> {
    return Promise.reject(demoReadOnly('Vinculación de billetera'));
  }

  verifyWalletChallenge(_challengeId: string, _address: string, _signature: string): Promise<WalletLinkResult> {
    return Promise.reject(demoReadOnly('Vinculación de billetera'));
  }

  createUser(_input: CreateUserInput): Promise<User> {
    return Promise.reject(demoReadOnly('Crear usuario'));
  }

  createElection(_input: CreateElectionInput): Promise<Election> {
    return Promise.reject(demoReadOnly('Crear elección'));
  }

  createBallot(_electionId: string, _input: CreateBallotInput): Promise<Ballot> {
    return Promise.reject(demoReadOnly('Crear cédula'));
  }

  createOption(_electionId: string, _ballotId: string, _input: CreateOptionInput): Promise<BallotOption> {
    return Promise.reject(demoReadOnly('Crear lista u opción'));
  }
}
