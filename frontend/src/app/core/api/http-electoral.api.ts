import { Injectable, inject } from '@angular/core';
import { ApiClientService } from '../http/api-client.service';
import { parseUser } from '../auth/auth.models';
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
  parseAuditEvents,
  parseAuditLogEntries,
  parseBallot,
  parseChainOperation,
  parseChainOperations,
  parseElection,
  parseElectionList,
  parseJurisdictions,
  parseOption,
  parseRollEntries,
  parseRollEntry,
  parseSyncTransactions,
  parseUserList,
  parseVoterContext,
  parseWalletChallenge,
  parseWalletLinkResult,
} from './api.mappers';
import { ElectoralApi } from './electoral-api';

const SCOPE_BY_KIND: Record<CreateBallotInput['kind'], 'NACIONAL' | 'DEPARTAMENTAL' | 'CAPITULO'> = {
  CONSEJO_NACIONAL: 'NACIONAL',
  CONSEJO_DEPARTAMENTAL: 'DEPARTAMENTAL',
  CAPITULO: 'CAPITULO',
};

/**
 * Cliente HTTP real contra FastAPI, alineado con `docs/openapi.yaml` (v1) y el
 * flujo de operaciones on-chain por calldata del backend.
 */
@Injectable({ providedIn: 'root' })
export class HttpElectoralApi extends ElectoralApi {
  private readonly api = inject(ApiClientService);

  async listElections(): Promise<Election[]> {
    const summaries = parseElectionList(await this.api.get<unknown>('/elections'));
    if (summaries.length === 0) return [];
    // El listado devuelve ElectionSummaryOut sin cédulas; el detalle trae ballots[].lists[].
    return Promise.all(summaries.map((summary) => this.getElection(summary.id)));
  }

  async getElection(electionId: string): Promise<Election> {
    return parseElection(await this.api.get<unknown>(`/elections/${encodeURIComponent(electionId)}`));
  }

  async getMyVoterContext(electionId: string): Promise<VoterContext> {
    const raw = await this.api.get<unknown>(
      `/me/elections/${encodeURIComponent(electionId)}/participation`,
    );
    return parseVoterContext(raw, electionId);
  }

  async createWalletChallenge(address: string): Promise<WalletChallenge> {
    return parseWalletChallenge(await this.api.post<unknown>('/wallet/challenge', { address }));
  }

  async verifyWalletChallenge(challengeId: string, address: string, signature: string): Promise<WalletLinkResult> {
    return parseWalletLinkResult(
      await this.api.post<unknown>('/wallet/verify', { challenge_id: challengeId, address, signature }),
    );
  }

  async listUsers(): Promise<User[]> {
    return parseUserList(await this.api.get<unknown>('/admin/users'));
  }

  async createUser(input: CreateUserInput): Promise<User> {
    const body: Record<string, unknown> = {
      email: input.email.trim().toLowerCase(),
      password: input.password,
      role: input.role,
      full_name: input.fullName.trim(),
    };
    if (input.role === 'VOTANTE') {
      body['colegiado'] = {
        full_name: input.fullName.trim(),
        fictional_dni: input.documentId?.trim() ?? '',
        cip_code: input.cipCode?.trim() ?? '',
        department_code: input.region?.trim() ?? '',
        chapter_code: input.chapter?.trim() ?? '',
      };
    }
    return parseUser(await this.api.post<unknown>('/admin/users', body));
  }

  async updateUser(userId: string, input: UpdateUserInput): Promise<User> {
    const body: Record<string, unknown> = {};
    if (input.fullName !== undefined) body['full_name'] = input.fullName.trim();
    if (input.status !== undefined) body['status'] = input.status;
    if (input.password !== undefined) body['password'] = input.password;
    if (input.departmentCode !== undefined) body['department_code'] = input.departmentCode.trim();
    if (input.chapterCode !== undefined) body['chapter_code'] = input.chapterCode.trim();
    return parseUser(
      await this.api.patch<unknown>(`/admin/users/${encodeURIComponent(userId)}`, body),
    );
  }

  async revokeUserWallet(userId: string, reason?: string): Promise<RevokedWallet> {
    const raw = await this.api.delete<Record<string, unknown>>(
      `/admin/users/${encodeURIComponent(userId)}/wallet`,
      { params: { reason: reason?.trim() || undefined } },
    );
    return {
      message: typeof raw?.['message'] === 'string' ? raw['message'] : 'Billetera revocada.',
      address: typeof raw?.['address'] === 'string' ? raw['address'] : '',
      revokedAt: typeof raw?.['revoked_at'] === 'string' ? raw['revoked_at'] : '',
    };
  }

  async listJurisdictions(): Promise<Jurisdiction[]> {
    return parseJurisdictions(await this.api.get<unknown>('/jurisdictions'));
  }

  async listAuditLog(electionId?: string | null, limit = 50): Promise<AuditLogEntry[]> {
    return parseAuditLogEntries(
      await this.api.get<unknown>('/audit/log', {
        params: { election_id: electionId ?? undefined, limit },
      }),
    );
  }

  async createElection(input: CreateElectionInput): Promise<Election> {
    return parseElection(
      await this.api.post<unknown>('/admin/elections', {
        name: input.name.trim(),
        description: input.description.trim() || null,
        start_at: input.startsAt,
        end_at: input.endsAt,
      }),
    );
  }

  async createBallot(electionId: string, input: CreateBallotInput): Promise<Ballot> {
    return parseBallot(
      await this.api.post<unknown>(`/admin/elections/${encodeURIComponent(electionId)}/ballots`, {
        title: input.title.trim(),
        description: input.description.trim() || null,
        scope: SCOPE_BY_KIND[input.kind],
        jurisdiction_code: input.kind === 'CONSEJO_NACIONAL' ? null : (input.jurisdictionCode?.trim() || null),
      }),
    );
  }

  async createOption(electionId: string, ballotId: string, input: CreateOptionInput): Promise<BallotOption> {
    void electionId;
    const candidateName = input.candidateName?.trim();
    return parseOption(
      await this.api.post<unknown>(`/admin/ballots/${encodeURIComponent(ballotId)}/lists`, {
        name: input.name.trim(),
        number: input.number,
        color: null,
        candidates: candidateName ? [{ full_name: candidateName, position: 1 }] : [],
      }),
    );
  }

  async listAuditEvents(electionId: string): Promise<AuditEvent[]> {
    return parseAuditEvents(
      await this.api.get<unknown>(`/elections/${encodeURIComponent(electionId)}/audit/events`, {
        params: { limit: 100 },
      }),
    );
  }

  async listSyncTransactions(electionId: string): Promise<SyncTransaction[]> {
    const raw = await this.api.get<unknown>('/chain-operations', {
      params: { election_id: electionId, limit: 100 },
    });
    return parseSyncTransactions(raw);
  }

  async listRollEntries(electionId: string): Promise<RollEntry[]> {
    return parseRollEntries(
      await this.api.get<unknown>(`/admin/elections/${encodeURIComponent(electionId)}/roll`),
    );
  }

  async addRollEntry(electionId: string, participantId: string): Promise<RollEntry> {
    return parseRollEntry(
      await this.api.post<unknown>(`/admin/elections/${encodeURIComponent(electionId)}/roll`, {
        participant_id: participantId,
      }),
    );
  }

  async createChainOperation(electionId: string, input: OperationCreateInput): Promise<ChainOperation> {
    return parseChainOperation(
      await this.api.post<unknown>(`/admin/elections/${encodeURIComponent(electionId)}/operations`, {
        operation_type: input.operationType,
        idempotency_key: input.idempotencyKey,
        ballot_id: input.ballotId ?? null,
        list_id: input.listId ?? null,
        participant_id: input.participantId ?? null,
        reason: input.reason ?? null,
      }),
    );
  }

  async attachChainOperationTx(operationId: string, txHash: string): Promise<ChainOperation> {
    return parseChainOperation(
      await this.api.post<unknown>(`/chain-operations/${encodeURIComponent(operationId)}/tx`, {
        tx_hash: txHash,
      }),
    );
  }

  async verifyChainOperation(operationId: string): Promise<ChainOperation> {
    return parseChainOperation(
      await this.api.post<unknown>(`/chain-operations/${encodeURIComponent(operationId)}/verify`, {}),
    );
  }

  async getChainOperation(operationId: string): Promise<ChainOperation> {
    return parseChainOperation(
      await this.api.get<unknown>(`/chain-operations/${encodeURIComponent(operationId)}`),
    );
  }

  async listChainOperations(electionId: string): Promise<ChainOperation[]> {
    return parseChainOperations(
      await this.api.get<unknown>('/chain-operations', {
        params: { election_id: electionId, limit: 100 },
      }),
    );
  }
}
