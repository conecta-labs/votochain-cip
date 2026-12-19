import type { TransactionReceipt } from 'ethers';
import {
  BallotKind,
  ElectionChainSnapshot,
} from '../models/electoral.models';

export type TxKind =
  | 'vote'
  | 'state-change'
  | 'eligibility'
  | 'credential-issue'
  | 'credential-revoke'
  | 'register-election'
  | 'register-ballot'
  | 'register-option';

export type TxPhase = 'signing' | 'pending' | 'confirmed' | 'failed' | 'rejected';

export interface VoteReceiptContext {
  electionId: string;
  electionName: string;
  ballotId: string;
  ballotTitle: string;
  ballotKind: BallotKind;
  optionId: string;
  optionNumber: number | null;
  optionName: string;
  isBlank: boolean;
  voterAddress: string;
  /** bytes32 del `voterId` público que aparece en `VoteCast`; puede resolverse al firmar. */
  voterIdBytes32?: string | null;
}

export interface VoteReceipt {
  operationId: string;
  electionId: string;
  electionName: string;
  ballotId: string;
  ballotTitle: string;
  ballotKind: BallotKind;
  optionId: string;
  optionNumber: number | null;
  optionName: string;
  isBlank: boolean;
  voterAddress: string;
  /** `voterId` on-chain (bytes32) incluido en el evento `VoteCast`. */
  voterId: string;
  txHash: string;
  blockNumber: number;
  blockHash: string;
  logIndex: number;
  gasUsed: string;
  contractAddress: string;
  chainId: number;
  chainName: string;
  recordedAt: string;
}

export interface TxOperation {
  id: string;
  key: string;
  kind: TxKind;
  phase: TxPhase;
  title: string;
  summary: string;
  txHash: string | null;
  blockNumber: number | null;
  blockHash: string | null;
  gasUsed: string | null;
  fromAddress: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  evidenceLogIndex: number | null;
  startedAt: string;
  updatedAt: string;
  receipt: VoteReceipt | null;
  voteContext: VoteReceiptContext | null;
  /** ID de la operación on-chain del backend (`/chain-operations/{id}`). */
  backendOperationId: string | null;
}

export type TxOperationInit = Pick<TxOperation, 'key' | 'kind' | 'title' | 'summary'> & {
  fromAddress: string | null;
  voteContext?: VoteReceiptContext | null;
  backendOperationId?: string | null;
};

export interface TxVerificationResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  evidenceLogIndex?: number | null;
  receipt?: VoteReceipt | null;
}

export function phaseLabel(phase: TxPhase): string {
  switch (phase) {
    case 'signing':
      return 'Esperando firma en MetaMask';
    case 'pending':
      return 'Enviada · esperando recibo';
    case 'confirmed':
      return 'Confirmada en cadena';
    case 'failed':
      return 'Fallida';
    case 'rejected':
      return 'Firma rechazada';
  }
}

export function phaseIsActive(phase: TxPhase): boolean {
  return phase === 'signing' || phase === 'pending';
}

export function voteKey(electionId: string, ballotId: string): string {
  return `vote:${electionId}:${ballotId}`;
}

export function operationFromStorage(raw: unknown): TxOperation | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Partial<TxOperation>;
  if (
    typeof item.id !== 'string' ||
    typeof item.key !== 'string' ||
    typeof item.kind !== 'string' ||
    typeof item.phase !== 'string' ||
    !['signing', 'pending', 'confirmed', 'failed', 'rejected'].includes(item.phase)
  ) {
    return null;
  }
  return {
    id: item.id,
    key: item.key,
    kind: item.kind,
    phase: item.phase,
    title: typeof item.title === 'string' ? item.title : 'Operación electoral',
    summary: typeof item.summary === 'string' ? item.summary : '',
    txHash: typeof item.txHash === 'string' ? item.txHash : null,
    blockNumber: typeof item.blockNumber === 'number' ? item.blockNumber : null,
    blockHash: typeof item.blockHash === 'string' ? item.blockHash : null,
    gasUsed: typeof item.gasUsed === 'string' ? item.gasUsed : null,
    fromAddress: typeof item.fromAddress === 'string' ? item.fromAddress : null,
    errorCode: typeof item.errorCode === 'string' ? item.errorCode : null,
    errorMessage: typeof item.errorMessage === 'string' ? item.errorMessage : null,
    evidenceLogIndex: typeof item.evidenceLogIndex === 'number' ? item.evidenceLogIndex : null,
    startedAt: typeof item.startedAt === 'string' ? item.startedAt : new Date().toISOString(),
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    receipt: item.receipt && typeof item.receipt === 'object' ? item.receipt : null,
    voteContext: item.voteContext && typeof item.voteContext === 'object' ? item.voteContext : null,
    backendOperationId: typeof item.backendOperationId === 'string' ? item.backendOperationId : null,
  };
}

export function buildVoteReceipt(
  operation: TxOperation,
  receipt: TransactionReceipt,
  context: VoteReceiptContext,
  logIndex: number,
  chain: { chainId: number; chainName: string; contractAddress: string },
): VoteReceipt {
  return {
    operationId: operation.id,
    electionId: context.electionId,
    electionName: context.electionName,
    ballotId: context.ballotId,
    ballotTitle: context.ballotTitle,
    ballotKind: context.ballotKind,
    optionId: context.optionId,
    optionNumber: context.optionNumber,
    optionName: context.optionName,
    isBlank: context.isBlank,
    voterAddress: context.voterAddress,
    voterId: context.voterIdBytes32 ?? '',
    txHash: receipt.hash ?? operation.txHash ?? '',
    blockNumber: receipt.blockNumber,
    blockHash: receipt.blockHash ?? '',
    logIndex,
    gasUsed: receipt.gasUsed?.toString() ?? '0',
    contractAddress: chain.contractAddress,
    chainId: chain.chainId,
    chainName: chain.chainName,
    recordedAt: new Date().toISOString(),
  };
}

export function participationPercent(snapshot: ElectionChainSnapshot | null): number {
  if (!snapshot) return 0;
  const potential = snapshot.voterCount * snapshot.ballotCount;
  if (potential <= 0) return 0;
  return Math.min(100, Math.round((snapshot.totalVotesCast / potential) * 1000) / 10);
}
