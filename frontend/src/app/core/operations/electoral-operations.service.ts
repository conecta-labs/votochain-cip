import { Injectable, inject } from '@angular/core';
import type { ContractTransactionResponse, TransactionReceipt } from 'ethers';
import { ElectoralApi } from '../api/electoral-api';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { AppError, toAppError } from '../errors/app-error';
import { ELECTION_STATE_LABELS, type ChainOperation, type OperationCreateInput, type OperationType } from '../models/electoral.models';
import { ContractService } from '../chain/contract.service';
import { parseContractError } from '../chain/contract-error';
import { ZERO_BYTES32 } from '../chain/uuid-bytes32';
import { WalletService } from '../wallet/wallet.service';
import { TransactionTrackerService } from './transaction-tracker.service';
import {
  TxOperation,
  TxVerificationResult,
  VoteReceiptContext,
  buildVoteReceipt,
  voteKey,
} from './tx.models';

interface RunOptions {
  key: string;
  kind: TxOperation['kind'];
  title: string;
  summary: string;
  voteContext?: VoteReceiptContext;
}

interface AdminRunOptions {
  key: string;
  kind: TxOperation['kind'];
  title: string;
  summary: string;
  electionId: string;
  operationType: OperationType;
  ballotId?: string | null;
  listId?: string | null;
  participantId?: string | null;
  reason?: string | null;
}

/**
 * Orquesta las escrituras del MVP:
 * - Voto: directo de la billetera del votante al contrato (`castVote`), sin backend.
 * - Administración/emisor: crea la operación en FastAPI (`POST /admin/elections/{id}/operations`),
 *   firma con MetaMask el `call.data` devuelto, adjunta el `tx_hash`, espera el recibo real y
 *   solo confirma cuando el backend verifica recibo + evento + rol (`status=confirmed`).
 */
@Injectable({ providedIn: 'root' })
export class ElectoralOperationsService {
  private readonly runtime = inject(RuntimeConfigService);
  private readonly wallet = inject(WalletService);
  private readonly contract = inject(ContractService);
  private readonly tracker = inject(TransactionTrackerService);
  private readonly api = inject(ElectoralApi);

  /** Idempotencia de operaciones admin pendientes por clave de acción (reintentos). */
  private readonly pendingAdmin = new Map<string, { idempotencyKey: string; operationId: string }>();

  castVote(context: VoteReceiptContext, onCreated?: (operation: TxOperation) => void): Promise<TxOperation> {
    return this.runVote(
      {
        key: voteKey(context.electionId, context.ballotId),
        kind: 'vote',
        title: `Emitir voto · ${context.ballotTitle}`,
        summary: `${context.optionName} · billetera ${shortAddress(context.voterAddress)}`,
        voteContext: context,
      },
      () => {
        const account = this.wallet.account();
        if (!account || account.toLowerCase() !== context.voterAddress.toLowerCase()) {
          throw new AppError(
            'ACCOUNT_MISMATCH',
            'La cuenta conectada cambió y ya no coincide con la billetera vinculada. El voto no se envió.',
          );
        }
        return this.contract.castVote(context.electionId, context.ballotId, context.optionId);
      },
      async (receipt, operation) => this.verifyVoteReceipt(receipt, operation, context),
      onCreated,
    );
  }

  openElection(electionId: string, electionName: string): Promise<TxOperation> {
    return this.runAdmin({
      key: `election-open:${electionId}`,
      kind: 'state-change',
      title: 'Abrir elección en cadena',
      summary: `${electionName} → ${ELECTION_STATE_LABELS[1]}`,
      electionId,
      operationType: 'ABRIR_ELECCION',
    });
  }

  closeElection(electionId: string, electionName: string): Promise<TxOperation> {
    return this.runAdmin({
      key: `election-close:${electionId}`,
      kind: 'state-change',
      title: 'Cerrar elección en cadena',
      summary: `${electionName} → ${ELECTION_STATE_LABELS[2]}`,
      electionId,
      operationType: 'CERRAR_ELECCION',
    });
  }

  createElection(electionId: string, electionName: string): Promise<TxOperation> {
    return this.runAdmin({
      key: `create-election:${electionId}`,
      kind: 'register-election',
      title: 'Registrar elección en cadena',
      summary: electionName,
      electionId,
      operationType: 'REGISTRAR_ELECCION',
    });
  }

  createBallot(electionId: string, ballotId: string, ballotTitle: string): Promise<TxOperation> {
    return this.runAdmin({
      key: `create-ballot:${electionId}:${ballotId}`,
      kind: 'register-ballot',
      title: 'Registrar cédula en cadena',
      summary: ballotTitle,
      electionId,
      operationType: 'REGISTRAR_CEDULA',
      ballotId,
    });
  }

  addOption(electionId: string, ballotId: string, optionId: string, optionName: string): Promise<TxOperation> {
    return this.runAdmin({
      key: `add-option:${electionId}:${ballotId}:${optionId}`,
      kind: 'register-option',
      title: 'Registrar lista/opción en cadena',
      summary: optionName,
      electionId,
      operationType: 'REGISTRAR_LISTA',
      ballotId,
      listId: optionId,
    });
  }

  registerVoter(
    electionId: string,
    participantId: string,
    voterName: string,
    electionName: string,
  ): Promise<TxOperation> {
    return this.runAdmin({
      key: `register-voter:${electionId}:${participantId}`,
      kind: 'eligibility',
      title: 'Registrar votante en el padrón on-chain',
      summary: `${voterName} · ${electionName}`,
      electionId,
      operationType: 'HABILITAR_PARTICIPANTE',
      participantId,
    });
  }

  issueCredential(
    electionId: string,
    participantId: string,
    voterName: string,
    electionName: string,
  ): Promise<TxOperation> {
    return this.runAdmin({
      key: `credential-issue:${electionId}:${participantId}`,
      kind: 'credential-issue',
      title: 'Emitir credencial electoral (SBT)',
      summary: `${voterName} · ${electionName}`,
      electionId,
      operationType: 'EMITIR_CREDENCIAL',
      participantId,
    });
  }

  revokeCredential(
    electionId: string,
    participantId: string,
    voterName: string,
    electionName: string,
  ): Promise<TxOperation> {
    return this.runAdmin({
      key: `credential-revoke:${electionId}:${participantId}`,
      kind: 'credential-revoke',
      title: 'Revocar credencial electoral',
      summary: `${voterName} · ${electionName}`,
      electionId,
      operationType: 'REVOCAR_CREDENCIAL',
      participantId,
    });
  }

  // ── Flujo administrativo: backend prepara calldata → MetaMask firma → backend verifica ──
  private async runAdmin(options: AdminRunOptions): Promise<TxOperation> {
    const active = this.tracker.findActive(options.key);
    const operation = this.tracker.create({
      key: options.key,
      kind: options.kind,
      title: options.title,
      summary: options.summary,
      fromAddress: this.wallet.account(),
    });
    if (active) {
      return this.fail(
        operation,
        'DUPLICATE_PENDING',
        'Ya hay una transacción en curso para esta operación. Espera a que termine antes de reintentar.',
      );
    }
    try {
      await this.preflight();
      const request = await this.prepareOperation(options);
      let current = this.tracker.update(operation.id, {
        backendOperationId: request.id,
        fromAddress: this.wallet.account() ?? operation.fromAddress,
      });
      if (request.status === 'failed') {
        this.pendingAdmin.delete(options.key);
        return this.fail(
          current,
          request.failureCode ?? request.lastErrorCode ?? 'BACKEND_OPERATION_FAILED',
          describeBackendFailure(request),
        );
      }
      if (request.status === 'confirmed') {
        this.pendingAdmin.delete(options.key);
        return this.tracker.update(operation.id, {
          phase: 'confirmed',
          txHash: request.txHash,
          backendOperationId: request.id,
          blockNumber: request.blockNumber,
          blockHash: request.blockHash,
          evidenceLogIndex: request.logIndex,
        });
      }
      const call = request.call;
      if (!call || !/^0x[0-9a-fA-F]+$/.test(call.data)) {
        return this.fail(operation, 'CALLDATA_MISSING', 'El backend no devolvió call.data para firmar la operación.');
      }
      const chain = this.runtime.chain();
      if (call.chainId !== chain.chainId) {
        return this.fail(
          current,
          'NETWORK_MISMATCH',
          `La operación fue preparada para chainId ${call.chainId}, pero la red configurada es ${chain.chainId} (${chain.chainName}).`,
        );
      }
      if (call.contractAddress.toLowerCase() !== chain.contractAddress.toLowerCase()) {
        return this.fail(
          current,
          'CONTRACT_MISMATCH',
          'La operación apunta a un contrato distinto del configurado en config.json. No se firmó.',
        );
      }
      let tx: ContractTransactionResponse;
      try {
        tx = await this.contract.sendCall(call.contractAddress, call.data);
      } catch (cause) {
        const error = cause instanceof AppError ? cause : parseContractError(cause);
        const rejected = error.code === 'SIGNATURE_REJECTED' || error.code === 'WALLET_REJECTED';
        return this.tracker.update(operation.id, {
          phase: rejected ? 'rejected' : 'failed',
          errorCode: error.code,
          errorMessage: error.message,
        });
      }
      current = this.tracker.update(operation.id, {
        phase: 'pending',
        txHash: tx.hash,
        fromAddress: this.wallet.account() ?? current.fromAddress,
        backendOperationId: request.id,
        errorCode: null,
        errorMessage: null,
      });
      let backendOp: ChainOperation | null = null;
      let attachError: AppError | null = null;
      try {
        backendOp = await this.api.attachChainOperationTx(request.id, tx.hash);
      } catch (cause) {
        attachError = cause instanceof AppError ? cause : toAppError(cause);
      }
      const receipt = await this.contract.waitForTransaction(tx.hash, 1);
      if (!receipt) {
        return this.fail(current, 'TX_DROPPED', 'La transacción no fue minada; no se marcó como confirmada.');
      }
      if (receipt.status !== 1) {
        const failed = await this.api.verifyChainOperation(request.id).catch(() => null);
        this.pendingAdmin.delete(options.key);
        return this.fail(
          current,
          failed?.failureCode ?? failed?.lastErrorCode ?? 'TX_FAILED',
          failed
            ? describeBackendFailure(failed)
            : 'La transacción fue minada pero revirtió (status 0). No se registró ningún cambio.',
          receipt,
        );
      }
      current = this.tracker.update(operation.id, {
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash ?? null,
        gasUsed: receipt.gasUsed?.toString() ?? null,
      });
      if (!backendOp) {
        try {
          backendOp = await this.api.attachChainOperationTx(request.id, tx.hash);
          attachError = null;
        } catch (cause) {
          attachError = cause instanceof AppError ? cause : toAppError(cause);
        }
      }
      if (!backendOp) {
        return this.fail(
          current,
          'TX_NOT_ATTACHED',
          `La transacción fue minada, pero no se pudo reportar su hash al backend: ${attachError?.message ?? 'sin respuesta'}. No se muestra como confirmada.`,
          receipt,
        );
      }
      let verified: ChainOperation = backendOp;
      if (verified.status === 'pending') {
        try {
          verified = await this.api.verifyChainOperation(request.id);
        } catch {
          // El worker o el siguiente GET pueden confirmar; se sondea abajo.
        }
      }
      const finalOp = await this.pollFinal(request.id, verified);
      if (finalOp.status === 'confirmed') {
        this.pendingAdmin.delete(options.key);
        return this.tracker.update(operation.id, {
          phase: 'confirmed',
          txHash: finalOp.txHash ?? tx.hash,
          backendOperationId: finalOp.id,
          blockNumber: finalOp.blockNumber ?? receipt.blockNumber,
          blockHash: finalOp.blockHash ?? receipt.blockHash ?? null,
          gasUsed: receipt.gasUsed?.toString() ?? null,
          evidenceLogIndex: finalOp.logIndex,
          errorCode: null,
          errorMessage: null,
        });
      }
      if (finalOp.status === 'failed') {
        this.pendingAdmin.delete(options.key);
        return this.fail(
          current,
          finalOp.failureCode ?? finalOp.lastErrorCode ?? 'BACKEND_OPERATION_FAILED',
          describeBackendFailure(finalOp),
          receipt,
        );
      }
      return this.fail(
        current,
        'BACKEND_VERIFICATION_PENDING',
        'La transacción fue minada, pero el backend aún no confirma la operación (recibo/evento/rol). No se muestra como confirmada; revisa la auditoría antes de reintentar.',
        receipt,
      );
    } catch (cause) {
      const error = cause instanceof AppError ? cause : parseContractError(cause);
      const rejected = error.code === 'SIGNATURE_REJECTED' || error.code === 'WALLET_REJECTED';
      return this.tracker.update(operation.id, {
        phase: rejected ? 'rejected' : 'failed',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  }

  private async prepareOperation(options: AdminRunOptions): Promise<ChainOperation> {
    const existing = this.pendingAdmin.get(options.key);
    const input: OperationCreateInput = {
      operationType: options.operationType,
      idempotencyKey: existing?.idempotencyKey ?? newIdempotencyKey(),
      ballotId: options.ballotId ?? null,
      listId: options.listId ?? null,
      participantId: options.participantId ?? null,
      reason: options.reason ?? null,
    };
    let operation: ChainOperation;
    try {
      operation = await this.api.createChainOperation(options.electionId, input);
    } catch (cause) {
      // Tras recargar la página se pierde el mapa local; si el backend ya tiene una
      // operación pendiente para el mismo objetivo, se reutiliza su idempotency_key.
      if (cause instanceof AppError && cause.code === 'OPERATION_ALREADY_EXISTS') {
        const list = await this.api.listChainOperations(options.electionId);
        const target = options.ballotId ?? options.listId ?? options.participantId ?? null;
        const found = list.find(
          (item) =>
            item.status === 'pending' &&
            item.operationType === options.operationType &&
            (target === null || item.targetId === target),
        );
        if (found) operation = found;
        else throw cause;
      } else {
        throw cause;
      }
    }
    this.pendingAdmin.set(options.key, {
      idempotencyKey: input.idempotencyKey,
      operationId: operation.id,
    });
    return operation;
  }

  private async pollFinal(operationId: string, initial: ChainOperation): Promise<ChainOperation> {
    let current = initial;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      if (current.status !== 'pending') return current;
      await delay(attempt === 0 ? 500 : 900);
      try {
        current = await this.api.getChainOperation(operationId);
      } catch {
        // Error transitorio de red: se conserva el último estado y se reintenta.
      }
    }
    return current;
  }

  // ── Flujo de voto directo al contrato ───────────────────────────────────
  private async verifyVoteReceipt(
    receipt: TransactionReceipt,
    operation: TxOperation,
    context: VoteReceiptContext,
  ): Promise<TxVerificationResult> {
    if (receipt.status !== 1) return { ok: false };
    let voterId = context.voterIdBytes32 ?? null;
    if (!voterId || voterId === ZERO_BYTES32) {
      voterId = await this.contract.getVoterIdByWallet(context.electionId, context.voterAddress);
    }
    if (!voterId || voterId === ZERO_BYTES32) {
      return {
        ok: false,
        errorCode: 'EVIDENCE_MISSING',
        errorMessage: 'No se pudo resolver el voterId on-chain de tu billetera para verificar el evento VoteCast.',
      };
    }
    const logIndex = this.contract.verifyVoteInReceipt(receipt, {
      electionId: context.electionId,
      ballotId: context.ballotId,
      optionId: context.optionId,
      voterIdBytes32: voterId,
    });
    if (logIndex === null) {
      return {
        ok: false,
        errorCode: 'EVIDENCE_MISSING',
        errorMessage:
          'La transacción se incluyó, pero el recibo no contiene el evento VoteCast verificable. No se marca como confirmado.',
      };
    }
    const voted = await this.contract.hasVoted(context.electionId, voterId, context.ballotId);
    if (!voted) {
      return {
        ok: false,
        errorCode: 'VOTE_NOT_CONFIRMED',
        errorMessage: 'El recibo no refleja el voto en el estado del contrato. No se marca como confirmado.',
      };
    }
    const voteReceipt = buildVoteReceipt(
      operation,
      receipt,
      { ...context, voterIdBytes32: voterId },
      logIndex,
      this.runtime.chain(),
    );
    return { ok: true, evidenceLogIndex: logIndex, receipt: voteReceipt };
  }

  private async runVote(
    options: RunOptions,
    send: () => Promise<ContractTransactionResponse>,
    verify?: (receipt: TransactionReceipt, operation: TxOperation) => Promise<TxVerificationResult>,
    onCreated?: (operation: TxOperation) => void,
  ): Promise<TxOperation> {
    const active = this.tracker.findActive(options.key);
    const operation = this.tracker.create({
      ...options,
      fromAddress: this.wallet.account(),
      voteContext: options.voteContext ?? null,
    });
    onCreated?.(operation);
    if (active) {
      return this.fail(
        operation,
        'DUPLICATE_PENDING',
        'Ya hay una transacción en curso para esta operación. Espera a que termine antes de reintentar.',
      );
    }
    try {
      await this.preflight();
      const tx = await send();
      let current = this.tracker.update(operation.id, {
        phase: 'pending',
        txHash: tx.hash,
        fromAddress: this.wallet.account() ?? operation.fromAddress,
        errorCode: null,
        errorMessage: null,
      });
      const receipt = await this.contract.waitForTransaction(tx.hash, 1);
      if (!receipt) {
        return this.fail(current, 'TX_DROPPED', 'La transacción no fue minada; no se marcó como confirmada.');
      }
      if (receipt.status !== 1) {
        return this.fail(
          current,
          'TX_FAILED',
          'La transacción fue minada pero revirtió (status 0). No se registró ningún cambio.',
          receipt,
        );
      }
      let verification: TxVerificationResult = { ok: true };
      if (verify) {
        try {
          verification = await verify(receipt, current);
        } catch (cause) {
          const error = parseContractError(cause);
          verification = {
            ok: false,
            errorCode: 'VERIFICATION_UNAVAILABLE',
            errorMessage: `La transacción fue minada, pero no se pudo verificar el estado final en el contrato: ${error.message}`,
          };
        }
      }
      current = this.tracker.find(operation.id) ?? current;
      if (!verification.ok) {
        return this.fail(
          current,
          verification.errorCode ?? 'VERIFICATION_FAILED',
          verification.errorMessage ?? 'No se pudo verificar la operación en el contrato.',
          receipt,
        );
      }
      return this.tracker.update(operation.id, {
        phase: 'confirmed',
        blockNumber: receipt.blockNumber,
        blockHash: receipt.blockHash ?? null,
        gasUsed: receipt.gasUsed?.toString() ?? null,
        evidenceLogIndex: verification.evidenceLogIndex ?? null,
        receipt: verification.receipt ?? null,
        errorCode: null,
        errorMessage: null,
      });
    } catch (cause) {
      const error = cause instanceof AppError ? cause : parseContractError(cause);
      const rejected = error.code === 'SIGNATURE_REJECTED' || error.code === 'WALLET_REJECTED';
      return this.tracker.update(operation.id, {
        phase: rejected ? 'rejected' : 'failed',
        errorCode: error.code,
        errorMessage: error.message,
      });
    }
  }

  private async preflight(): Promise<void> {
    if (this.runtime.isTemporaryDemo()) {
      throw new AppError(
        'DEMO_READ_ONLY',
        'Las operaciones de cadena requieren el modo integrado (dataSource: "api"), backend FastAPI y contrato desplegado.',
      );
    }
    const chain = this.runtime.chain();
    if (!/^0x[0-9a-fA-F]{40}$/.test(chain.contractAddress.trim())) {
      throw new AppError(
        'CONTRACT_NOT_CONFIGURED',
        'El contrato electoral no está configurado (chain.contractAddress en config.json).',
      );
    }
    if (!this.wallet.isConnected()) {
      await this.wallet.connect();
    }
    await this.wallet.ensureCorrectChain();
    if (!this.wallet.account()) {
      throw new AppError('WALLET_NOT_CONNECTED', 'Conecta tu billetera para continuar.');
    }
  }

  private fail(
    operation: TxOperation,
    errorCode: string,
    errorMessage: string,
    receipt?: TransactionReceipt,
  ): TxOperation {
    return this.tracker.update(operation.id, {
      phase: 'failed',
      errorCode,
      errorMessage,
      ...(receipt
        ? {
            blockNumber: receipt.blockNumber,
            blockHash: receipt.blockHash ?? null,
            gasUsed: receipt.gasUsed?.toString() ?? null,
          }
        : {}),
    });
  }
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeBackendFailure(operation: ChainOperation): string {
  const code = operation.failureCode ?? operation.lastErrorCode ?? 'BACKEND_OPERATION_FAILED';
  const detail = operation.lastError ?? '';
  return detail
    ? `El backend rechazó la operación (${code}): ${detail}`
    : `El backend rechazó la operación (${code}). Revisa el estado en la auditoría.`;
}
