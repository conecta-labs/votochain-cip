import { Injectable, inject } from '@angular/core';
import { ElectoralApi } from '../core/api/electoral-api';
import { ChainGateway } from '../core/chain/chain-gateway';
import { AppError, toAppError } from '../core/errors/app-error';
import {
  AuditEvent,
  AuditLogEntry,
  Ballot,
  BallotResult,
  BallotVoterStatus,
  Election,
  ElectionChainSnapshot,
  SyncTransaction,
  VoterChainStatus,
  VoterContext,
} from '../core/models/electoral.models';

export interface VoterDashboardData {
  elections: Election[];
  election: Election;
  snapshot: ElectionChainSnapshot;
  voterContext: VoterContext;
  voterStatus: VoterChainStatus | null;
}

export interface BallotViewData {
  election: Election;
  ballot: Ballot;
  snapshot: ElectionChainSnapshot;
  voterContext: VoterContext;
  voterStatus: VoterChainStatus | null;
  ballotStatus: BallotVoterStatus | null;
}

export interface AuditViewData {
  elections: Election[];
  election: Election;
  snapshot: ElectionChainSnapshot;
  results: BallotResult[];
  events: AuditEvent[];
  transactions: SyncTransaction[];
  auditLog: AuditLogEntry[];
}

/** Fachada de lectura: compone metadatos de FastAPI con el estado real de la cadena. */
@Injectable({ providedIn: 'root' })
export class ElectoralViewService {
  private readonly api = inject(ElectoralApi);
  private readonly chain = inject(ChainGateway);

  async listElections(): Promise<Election[]> {
    try {
      return await this.api.listElections();
    } catch (cause) {
      throw toAppError(cause, 'ELECTIONS_UNAVAILABLE', 'No se pudieron cargar las elecciones.');
    }
  }

  async loadVoterDashboard(preferredElectionId?: string | null): Promise<VoterDashboardData> {
    try {
      const elections = await this.api.listElections();
      if (elections.length === 0) {
        throw new AppError('NO_ELECTIONS', 'Aún no hay elecciones registradas para participar.');
      }
      const election =
        elections.find((item) => item.id === preferredElectionId) ?? elections[0];
      const [snapshot, voterContext] = await Promise.all([
        this.chain.getElectionSnapshot(election.id),
        this.api.getMyVoterContext(election.id),
      ]);
      const voterStatus =
        voterContext.walletAddress !== null
          ? await this.chain.getVoterStatus(
              election.id,
              voterContext.walletAddress,
              election.ballots.map((ballot) => ballot.id),
              voterContext.voterId,
            )
          : null;
      return { elections, election, snapshot, voterContext, voterStatus };
    } catch (cause) {
      throw toAppError(cause, 'VOTER_DATA_UNAVAILABLE', 'No se pudo cargar el panel del votante.');
    }
  }

  async loadBallotView(electionId: string, ballotId: string): Promise<BallotViewData> {
    try {
      const [election, snapshot, voterContext] = await Promise.all([
        this.api.getElection(electionId),
        this.chain.getElectionSnapshot(electionId),
        this.api.getMyVoterContext(electionId),
      ]);
      const ballot = election.ballots.find((item) => item.id === ballotId);
      if (!ballot) {
        throw new AppError('BALLOT_NOT_FOUND', 'La cédula solicitada no existe en esta elección.');
      }
      let voterStatus: VoterChainStatus | null = null;
      let ballotStatus: BallotVoterStatus | null = null;
      if (voterContext.walletAddress !== null) {
        voterStatus = await this.chain.getVoterStatus(
          election.id,
          voterContext.walletAddress,
          [ballot.id],
          voterContext.voterId,
        );
        ballotStatus = voterStatus.ballots.find((item) => item.ballotId === ballot.id) ?? null;
      }
      return { election, ballot, snapshot, voterContext, voterStatus, ballotStatus };
    } catch (cause) {
      throw toAppError(cause, 'BALLOT_DATA_UNAVAILABLE', 'No se pudo cargar la cédula digital.');
    }
  }

  async loadAuditView(preferredElectionId?: string | null): Promise<AuditViewData> {
    try {
      const elections = await this.api.listElections();
      if (elections.length === 0) {
        throw new AppError('NO_ELECTIONS', 'Aún no hay elecciones registradas para auditar.');
      }
      const election =
        elections.find((item) => item.id === preferredElectionId) ?? elections[0];
      const [snapshot, results, events, transactions, auditLog] = await Promise.all([
        this.chain.getElectionSnapshot(election.id),
        Promise.all(election.ballots.map((ballot) => this.chain.getBallotResult(election.id, ballot))),
        this.api.listAuditEvents(election.id),
        this.api.listSyncTransactions(election.id),
        // Bitácora administrativa global (incluye eventos de usuario/billetera sin elección asociada).
        this.api.listAuditLog(null, 100),
      ]);
      return { elections, election, snapshot, results, events, transactions, auditLog };
    } catch (cause) {
      throw toAppError(cause, 'AUDIT_DATA_UNAVAILABLE', 'No se pudieron cargar los resultados y la auditoría.');
    }
  }
}
