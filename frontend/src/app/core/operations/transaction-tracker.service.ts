import { Injectable, inject, signal } from '@angular/core';
import { AppError } from '../errors/app-error';
import { ElectoralApi } from '../api/electoral-api';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { ContractService } from '../chain/contract.service';
import { parseContractError } from '../chain/contract-error';
import { ZERO_BYTES32 } from '../chain/uuid-bytes32';
import {
  TxOperation,
  TxOperationInit,
  buildVoteReceipt,
  operationFromStorage,
  phaseIsActive,
} from './tx.models';

const STORAGE_KEY = 'votochain-cip.operations.v1';
const MAX_OPERATIONS = 40;

/**
 * Registro de operaciones de cadena con persistencia en `sessionStorage`.
 * Ninguna operación pasa a `confirmed` sin recibo minado (status 1); los votos
 * además exigen evento `VoteCast` y `hasVoted === true` en el contrato.
 */
@Injectable({ providedIn: 'root' })
export class TransactionTrackerService {
  private readonly runtime = inject(RuntimeConfigService);
  private readonly contract = inject(ContractService);
  private readonly api = inject(ElectoralApi);
  private readonly operationsState = signal<TxOperation[]>(this.restore());
  private readonly reconciled = new Set<string>();

  readonly operations = this.operationsState.asReadonly();

  constructor() {
    void this.reconcilePending();
  }

  create(init: TxOperationInit): TxOperation {
    const now = new Date().toISOString();
    const operation: TxOperation = {
      id: createId(),
      key: init.key,
      kind: init.kind,
      phase: 'signing',
      title: init.title,
      summary: init.summary,
      txHash: null,
      blockNumber: null,
      blockHash: null,
      gasUsed: null,
      fromAddress: init.fromAddress,
      errorCode: null,
      errorMessage: null,
      evidenceLogIndex: null,
      startedAt: now,
      updatedAt: now,
      receipt: null,
      voteContext: init.voteContext ?? null,
      backendOperationId: init.backendOperationId ?? null,
    };
    this.commit([operation, ...this.operationsState()]);
    return operation;
  }

  update(id: string, patch: Partial<TxOperation>): TxOperation {
    const current = this.find(id);
    if (!current) throw new AppError('TX_NOT_FOUND', 'No se encontró la operación de cadena.');
    const updated: TxOperation = { ...current, ...patch, id: current.id, updatedAt: new Date().toISOString() };
    this.commit(this.operationsState().map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  find(id: string): TxOperation | null {
    return this.operationsState().find((item) => item.id === id) ?? null;
  }

  findActive(key: string): TxOperation | null {
    return this.operationsState().find((item) => item.key === key && phaseIsActive(item.phase)) ?? null;
  }

  latestConfirmedFor(key: string): TxOperation | null {
    return this.operationsState().find((item) => item.key === key && item.phase === 'confirmed') ?? null;
  }

  clearHistory(): void {
    this.commit([]);
  }

  private commit(next: TxOperation[]): void {
    const limited = next.slice(0, MAX_OPERATIONS);
    this.operationsState.set(limited);
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(limited));
    } catch {
      // Sin sessionStorage las operaciones siguen disponibles en memoria.
    }
  }

  private restore(): TxOperation[] {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(operationFromStorage).filter((item): item is TxOperation => item !== null);
    } catch {
      return [];
    }
  }

  /** Reconcilia operaciones pendientes tras recargar la página (sin simular estados). */
  private async reconcilePending(): Promise<void> {
    if (this.runtime.isTemporaryDemo() || !this.runtime.chain().contractAddress) return;
    const pending = this.operationsState().filter(
      (op) => op.phase === 'pending' && op.txHash && !this.reconciled.has(op.id),
    );
    for (const op of pending) {
      this.reconciled.add(op.id);
      try {
        await this.reconcileOne(op);
      } catch (cause) {
        const error = parseContractError(cause);
        if (error.code === 'TX_REPLACED') {
          this.update(op.id, { phase: 'failed', errorCode: error.code, errorMessage: error.message });
        }
        // Errores de red: se deja pendiente para no afirmar un estado falso.
      }
    }
  }

  private async reconcileOne(operation: TxOperation): Promise<void> {
    // Operaciones administrativas/emisor: la verdad de confirmación es el backend
    // (recibo + evento + red + contrato + rol). No se confirman solo por recibo.
    if (operation.backendOperationId && operation.kind !== 'vote') {
      try {
        const backendOp = await this.api.getChainOperation(operation.backendOperationId);
        if (backendOp.status === 'confirmed') {
          this.update(operation.id, {
            phase: 'confirmed',
            txHash: backendOp.txHash ?? operation.txHash,
            blockNumber: backendOp.blockNumber ?? operation.blockNumber,
            blockHash: backendOp.blockHash ?? operation.blockHash,
            evidenceLogIndex: backendOp.logIndex ?? operation.evidenceLogIndex,
            errorCode: null,
            errorMessage: null,
          });
        } else if (backendOp.status === 'failed') {
          this.update(operation.id, {
            phase: 'failed',
            txHash: backendOp.txHash ?? operation.txHash,
            blockNumber: backendOp.blockNumber ?? operation.blockNumber,
            errorCode: backendOp.failureCode ?? backendOp.lastErrorCode ?? 'BACKEND_OPERATION_FAILED',
            errorMessage:
              backendOp.lastError ??
              `El backend marcó la operación como fallida (${backendOp.failureCode ?? backendOp.lastErrorCode ?? 'sin código'}).`,
          });
        }
      } catch {
        // API caída: se deja pendiente para no afirmar un estado falso.
      }
      return;
    }
    if (!operation.txHash) return;
    const receipt = await this.contract.waitForTransaction(operation.txHash, 1);
    if (!receipt) return;
    if (receipt.status !== 1) {
      this.update(operation.id, {
        phase: 'failed',
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash ?? null,
        errorCode: 'TX_FAILED',
        errorMessage: 'La transacción fue minada pero revirtió (status 0). El voto no quedó registrado.',
      });
      return;
    }
    if (operation.kind === 'vote') {
      const context = operation.voteContext;
      if (!context) {
        this.update(operation.id, {
          phase: 'failed',
          errorCode: 'EVIDENCE_MISSING',
          errorMessage: 'No se pudo verificar el voto tras recargar: falta el contexto de la cédula.',
        });
        return;
      }
      let voterId = context.voterIdBytes32 ?? null;
      if (!voterId || voterId === ZERO_BYTES32) {
        voterId = await this.contract.getVoterIdByWallet(context.electionId, context.voterAddress);
      }
      if (!voterId || voterId === ZERO_BYTES32) {
        this.update(operation.id, {
          phase: 'failed',
          errorCode: 'EVIDENCE_MISSING',
          errorMessage: 'No se pudo resolver el voterId on-chain para verificar el evento VoteCast.',
        });
        return;
      }
      const logIndex = this.contract.verifyVoteInReceipt(receipt, {
        electionId: context.electionId,
        ballotId: context.ballotId,
        optionId: context.optionId,
        voterIdBytes32: voterId,
      });
      if (logIndex === null) {
        this.update(operation.id, {
          phase: 'failed',
          errorCode: 'EVIDENCE_MISSING',
          errorMessage: 'La transacción se incluyó, pero el recibo no contiene el evento VoteCast verificable.',
        });
        return;
      }
      const voted = await this.contract.hasVoted(context.electionId, voterId, context.ballotId);
      if (!voted) {
        this.update(operation.id, {
          phase: 'failed',
          errorCode: 'VOTE_NOT_CONFIRMED',
          errorMessage: 'El recibo no refleja el voto en el estado del contrato; no se marca como confirmado.',
        });
        return;
      }
      const chain = this.runtime.chain();
      const voteReceipt = buildVoteReceipt(
        operation,
        receipt,
        { ...context, voterIdBytes32: voterId },
        logIndex,
        chain,
      );
      this.update(operation.id, {
        phase: 'confirmed',
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash ?? null,
        gasUsed: receipt.gasUsed?.toString() ?? null,
        evidenceLogIndex: logIndex,
        receipt: voteReceipt,
        errorCode: null,
        errorMessage: null,
      });
      return;
    }
    this.update(operation.id, {
      phase: 'confirmed',
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash ?? null,
      gasUsed: receipt.gasUsed?.toString() ?? null,
    });
  }
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
