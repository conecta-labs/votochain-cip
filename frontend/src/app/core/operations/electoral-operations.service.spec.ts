import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ContractTransactionResponse, TransactionReceipt } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ElectoralApi } from '../api/electoral-api';
import { RuntimeConfigService } from '../config/runtime-config.service';
import { ContractService } from '../chain/contract.service';
import { ChainOperation, OperationCallDescriptor } from '../models/electoral.models';
import { WalletService } from '../wallet/wallet.service';
import { ElectoralOperationsService } from './electoral-operations.service';
import { TransactionTrackerService } from './transaction-tracker.service';
import { VoteReceiptContext, phaseIsActive, voteKey } from './tx.models';

const ELECTION_ID = '11111111-1111-4111-8111-111111111111';
const BALLOT_ID = '22222222-2222-4222-8222-222222222201';
const OPTION_ID = '33333333-3333-4333-8333-333333333301';
const PARTICIPANT_ID = 'f0000000-0000-4000-8000-000000000001';
const VOTER = '0x2222222222222222222222222222222222222222';
const OTHER = '0x9999999999999999999999999999999999999999';
const CONTRACT = '0x1111111111111111111111111111111111111111';
const VOTER_ID = '0x' + '22'.repeat(32);
const TX_HASH = '0x' + 'ab'.repeat(32);

const context: VoteReceiptContext = {
  electionId: ELECTION_ID,
  electionName: 'Elección Demo',
  ballotId: BALLOT_ID,
  ballotTitle: 'Consejo Nacional',
  ballotKind: 'CONSEJO_NACIONAL',
  optionId: OPTION_ID,
  optionNumber: 1,
  optionName: 'Ingeniería para todos',
  isBlank: false,
  voterAddress: VOTER,
  voterIdBytes32: VOTER_ID,
};

function tx(hash = TX_HASH): ContractTransactionResponse {
  return { hash } as unknown as ContractTransactionResponse;
}

function receipt(status = 1, blockNumber = 77, hash = TX_HASH): TransactionReceipt {
  return {
    status,
    blockNumber,
    blockHash: '0x' + 'cd'.repeat(32),
    gasUsed: 21000n,
    hash,
    logs: [],
  } as unknown as TransactionReceipt;
}

function operation(overrides: Partial<ChainOperation> = {}): ChainOperation {
  return {
    id: 'backend-op-1',
    electionId: ELECTION_ID,
    operationType: 'ABRIR_ELECCION',
    status: 'pending',
    idempotencyKey: 'idem-1',
    targetType: null,
    targetId: null,
    chainId: 31337,
    contractAddress: CONTRACT,
    callFunction: 'openElection',
    callArgs: [],
    callData: '0x1234abcd',
    call: {
      chainId: 31337,
      contractAddress: CONTRACT,
      functionName: 'openElection',
      signature: 'openElection(bytes32)',
      args: [],
      data: '0x1234abcd',
    },
    txHash: null,
    txFrom: null,
    blockNumber: null,
    blockHash: null,
    logIndex: null,
    eventName: null,
    confirmations: 0,
    requiredConfirmations: 1,
    attempts: 0,
    failureCode: null,
    lastErrorCode: null,
    lastError: null,
    createdAt: '2026-12-19T15:00:00.000Z',
    updatedAt: '2026-12-19T15:00:00.000Z',
    confirmedAt: null,
    failedAt: null,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('ElectoralOperationsService (voto directo + operaciones admin por backend, ABI v1.0.0)', () => {
  let temporaryMode = false;
  let walletAccount = signal(VOTER);
  let walletStub: Record<string, unknown>;
  let contractStub: Record<string, ReturnType<typeof vi.fn>>;
  let apiStub: Record<string, ReturnType<typeof vi.fn>>;
  let runtimeStub: { isTemporaryDemo: () => boolean; chain: () => Record<string, unknown> };
  let operations: ElectoralOperationsService;
  let tracker: TransactionTrackerService;

  beforeEach(() => {
    sessionStorage.clear();
    temporaryMode = false;
    walletAccount = signal(VOTER);
    walletStub = {
      account: walletAccount,
      isConnected: vi.fn(() => true),
      connect: vi.fn(async () => walletAccount()),
      ensureCorrectChain: vi.fn(async () => undefined),
    };
    contractStub = {
      castVote: vi.fn(),
      sendCall: vi.fn(),
      waitForTransaction: vi.fn(),
      verifyVoteInReceipt: vi.fn(),
      hasVoted: vi.fn(),
      getVoterIdByWallet: vi.fn(),
    };
    apiStub = {
      createChainOperation: vi.fn(),
      attachChainOperationTx: vi.fn(),
      verifyChainOperation: vi.fn(),
      getChainOperation: vi.fn(),
      listChainOperations: vi.fn(),
    };
    runtimeStub = {
      isTemporaryDemo: () => temporaryMode,
      chain: () => ({
        chainId: 31337,
        chainName: 'VotoChain Local (Hardhat)',
        rpcUrl: 'http://127.0.0.1:8545',
        contractAddress: CONTRACT,
        credentialContractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
        explorerBaseUrl: '',
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      }),
    };
    TestBed.configureTestingModule({
      providers: [
        TransactionTrackerService,
        ElectoralOperationsService,
        { provide: RuntimeConfigService, useValue: runtimeStub },
        { provide: WalletService, useValue: walletStub },
        { provide: ContractService, useValue: contractStub },
        { provide: ElectoralApi, useValue: apiStub },
      ],
    });
    tracker = TestBed.inject(TransactionTrackerService);
    operations = TestBed.inject(ElectoralOperationsService);
  });

  afterEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('confirma un voto solo con recibo status 1, evento VoteCast(voterId) y hasVoted=true', async () => {
    contractStub['castVote'].mockResolvedValue(tx());
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 77));
    contractStub['verifyVoteInReceipt'].mockReturnValue(3);
    contractStub['hasVoted'].mockResolvedValue(true);

    const created: string[] = [];
    const finalOp = await operations.castVote(context, (op) => created.push(op.id));

    expect(created).toHaveLength(1);
    expect(finalOp.phase).toBe('confirmed');
    expect(finalOp.txHash).toBe(TX_HASH);
    expect(finalOp.blockNumber).toBe(77);
    expect(finalOp.evidenceLogIndex).toBe(3);
    expect(finalOp.receipt?.logIndex).toBe(3);
    expect(finalOp.receipt?.voterId).toBe(VOTER_ID);
    expect(finalOp.receipt?.contractAddress).toBe(CONTRACT);
    expect(contractStub['castVote']).toHaveBeenCalledWith(ELECTION_ID, BALLOT_ID, OPTION_ID);
    expect(contractStub['hasVoted']).toHaveBeenCalledWith(ELECTION_ID, VOTER_ID, BALLOT_ID);
    expect(contractStub['verifyVoteInReceipt']).toHaveBeenCalledWith(
      expect.objectContaining({ status: 1, blockNumber: 77 }),
      { electionId: ELECTION_ID, ballotId: BALLOT_ID, optionId: OPTION_ID, voterIdBytes32: VOTER_ID },
    );
    expect(tracker.findActive(voteKey(ELECTION_ID, BALLOT_ID))).toBeNull();
  });

  it('resuelve voterId por billetera si el contexto no lo trae y verifica igual', async () => {
    contractStub['castVote'].mockResolvedValue(tx());
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 78));
    contractStub['getVoterIdByWallet'].mockResolvedValue(VOTER_ID);
    contractStub['verifyVoteInReceipt'].mockReturnValue(2);
    contractStub['hasVoted'].mockResolvedValue(true);

    const finalOp = await operations.castVote({ ...context, voterIdBytes32: null });
    expect(finalOp.phase).toBe('confirmed');
    expect(contractStub['getVoterIdByWallet']).toHaveBeenCalledWith(ELECTION_ID, VOTER);
    expect(finalOp.receipt?.voterId).toBe(VOTER_ID);
  });

  it('mantiene el voto pendiente y no confirmado hasta que llega el recibo', async () => {
    const wait = deferred<TransactionReceipt>();
    const voteHash = '0x' + 'ef'.repeat(32);
    contractStub['castVote'].mockResolvedValue(tx(voteHash));
    contractStub['waitForTransaction'].mockReturnValue(wait.promise);
    contractStub['verifyVoteInReceipt'].mockReturnValue(1);
    contractStub['hasVoted'].mockResolvedValue(true);

    const promise = operations.castVote(context);
    await flush();
    const pending = tracker.operations()[0];
    expect(pending.phase).toBe('pending');
    expect(phaseIsActive(pending.phase)).toBe(true);
    expect(pending.txHash).toBe(voteHash);
    expect(pending.receipt).toBeNull();
    expect(contractStub['hasVoted']).not.toHaveBeenCalled();

    wait.resolve(receipt(1, 77, voteHash));
    const finalOp = await promise;
    expect(finalOp.phase).toBe('confirmed');
    expect(finalOp.receipt?.txHash).toBe(voteHash);
  });

  it('bloquea un segundo envío de voto mientras hay una operación activa para la misma cédula', async () => {
    const wait = deferred<TransactionReceipt>();
    contractStub['castVote'].mockResolvedValue(tx());
    contractStub['waitForTransaction'].mockReturnValue(wait.promise);
    contractStub['verifyVoteInReceipt'].mockReturnValue(1);
    contractStub['hasVoted'].mockResolvedValue(true);

    const first = operations.castVote(context);
    await flush();
    const second = await operations.castVote(context);

    expect(second.phase).toBe('failed');
    expect(second.errorCode).toBe('DUPLICATE_PENDING');
    expect(contractStub['castVote']).toHaveBeenCalledTimes(1);
    wait.resolve(receipt(1));
    expect((await first).phase).toBe('confirmed');
  });

  it('marca firma rechazada, revert AlreadyVoted, status 0 y evidencia faltante sin confirmar', async () => {
    contractStub['castVote'].mockRejectedValueOnce({ code: 'ACTION_REJECTED' });
    const rejected = await operations.castVote(context);
    expect(rejected.phase).toBe('rejected');
    expect(rejected.errorCode).toBe('SIGNATURE_REJECTED');

    contractStub['castVote'].mockRejectedValueOnce({ errorName: 'AlreadyVoted' });
    const doubleVote = await operations.castVote(context);
    expect(doubleVote.phase).toBe('failed');
    expect(doubleVote.errorCode).toBe('ALREADY_VOTED');

    contractStub['castVote'].mockResolvedValue(tx());
    contractStub['waitForTransaction'].mockResolvedValueOnce(receipt(0, 88));
    const reverted = await operations.castVote(context);
    expect(reverted.phase).toBe('failed');
    expect(reverted.errorCode).toBe('TX_FAILED');
    expect(reverted.receipt).toBeNull();

    contractStub['waitForTransaction'].mockResolvedValueOnce(receipt(1, 89));
    contractStub['verifyVoteInReceipt'].mockReturnValueOnce(null);
    const noEvidence = await operations.castVote(context);
    expect(noEvidence.phase).toBe('failed');
    expect(noEvidence.errorCode).toBe('EVIDENCE_MISSING');
    expect(noEvidence.receipt).toBeNull();
  });

  it('rechaza el voto si cambió la cuenta o si el modo es demo temporal', async () => {
    walletAccount.set(OTHER);
    const mismatch = await operations.castVote(context);
    expect(mismatch.phase).toBe('failed');
    expect(mismatch.errorCode).toBe('ACCOUNT_MISMATCH');
    expect(contractStub['castVote']).not.toHaveBeenCalled();

    walletAccount.set(VOTER);
    temporaryMode = true;
    const demo = await operations.castVote(context);
    expect(demo.phase).toBe('failed');
    expect(demo.errorCode).toBe('DEMO_READ_ONLY');
  });

  it('abrir elección: backend prepara calldata, MetaMask firma, se adjunta tx y solo confirma con backend confirmed', async () => {
    const pending = operation();
    const attached = operation({ txHash: TX_HASH, call: pending.call });
    const confirmed = operation({
      status: 'confirmed',
      txHash: TX_HASH,
      blockNumber: 50,
      blockHash: '0x' + 'cd'.repeat(32),
      logIndex: 0,
      confirmations: 1,
      confirmedAt: '2026-12-19T15:01:00.000Z',
    });
    apiStub['createChainOperation'].mockResolvedValue(pending);
    contractStub['sendCall'].mockResolvedValue(tx(TX_HASH));
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 50, TX_HASH));
    apiStub['attachChainOperationTx'].mockResolvedValue(attached);
    apiStub['verifyChainOperation'].mockResolvedValue(confirmed);

    const finalOp = await operations.openElection(ELECTION_ID, 'Elección Demo');

    expect(finalOp.phase).toBe('confirmed');
    expect(finalOp.txHash).toBe(TX_HASH);
    expect(finalOp.blockNumber).toBe(50);
    expect(finalOp.backendOperationId).toBe('backend-op-1');
    expect(apiStub['createChainOperation']).toHaveBeenCalledWith(
      ELECTION_ID,
      expect.objectContaining({ operationType: 'ABRIR_ELECCION', idempotencyKey: expect.any(String) }),
    );
    expect(contractStub['sendCall']).toHaveBeenCalledWith(CONTRACT, '0x1234abcd');
    expect(apiStub['attachChainOperationTx']).toHaveBeenCalledWith('backend-op-1', TX_HASH);
    expect(apiStub['verifyChainOperation']).toHaveBeenCalledWith('backend-op-1');
    expect(contractStub['castVote']).not.toHaveBeenCalled();
  });

  it('rechaza firmar si el calldata del backend apunta a otra red o contrato', async () => {
    const wrongChain: OperationCallDescriptor = {
      chainId: 1,
      contractAddress: CONTRACT,
      functionName: 'openElection',
      signature: 'openElection(bytes32)',
      args: [],
      data: '0x1234',
    };
    apiStub['createChainOperation'].mockResolvedValue(operation({ call: wrongChain }));
    const chainMismatch = await operations.openElection(ELECTION_ID, 'Elección Demo');
    expect(chainMismatch.phase).toBe('failed');
    expect(chainMismatch.errorCode).toBe('NETWORK_MISMATCH');
    expect(contractStub['sendCall']).not.toHaveBeenCalled();

    apiStub['createChainOperation'].mockResolvedValue(
      operation({
        call: { ...wrongChain, chainId: 31337, contractAddress: '0x9999999999999999999999999999999999999999' },
      }),
    );
    const contractMismatch = await operations.closeElection(ELECTION_ID, 'Elección Demo');
    expect(contractMismatch.errorCode).toBe('CONTRACT_MISMATCH');
    expect(contractStub['sendCall']).not.toHaveBeenCalled();
  });

  it('reutiliza idempotency_key si el usuario rechaza la firma y reintenta la misma operación', async () => {
    const pending = operation();
    apiStub['createChainOperation'].mockResolvedValue(pending);
    contractStub['sendCall'].mockRejectedValueOnce({ code: 'ACTION_REJECTED' });
    const rejected = await operations.openElection(ELECTION_ID, 'Elección Demo');
    expect(rejected.phase).toBe('rejected');
    expect(apiStub['attachChainOperationTx']).not.toHaveBeenCalled();

    contractStub['sendCall'].mockResolvedValue(tx(TX_HASH));
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 50, TX_HASH));
    apiStub['attachChainOperationTx'].mockResolvedValue(operation({ txHash: TX_HASH }));
    apiStub['verifyChainOperation'].mockResolvedValue(
      operation({ status: 'confirmed', txHash: TX_HASH, blockNumber: 50 }),
    );
    const confirmed = await operations.openElection(ELECTION_ID, 'Elección Demo');
    expect(confirmed.phase).toBe('confirmed');
    const firstKey = apiStub['createChainOperation'].mock.calls[0]?.[1]?.idempotencyKey;
    const secondKey = apiStub['createChainOperation'].mock.calls[1]?.[1]?.idempotencyKey;
    expect(firstKey).toBeTruthy();
    expect(secondKey).toBe(firstKey);
  });

  it('no confirma si el backend marca la operación como failed tras el recibo', async () => {
    apiStub['createChainOperation'].mockResolvedValue(operation());
    contractStub['sendCall'].mockResolvedValue(tx(TX_HASH));
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 60, TX_HASH));
    apiStub['attachChainOperationTx'].mockResolvedValue(operation({ txHash: TX_HASH }));
    apiStub['verifyChainOperation'].mockResolvedValue(
      operation({
        status: 'failed',
        txHash: TX_HASH,
        failureCode: 'EVENT_NOT_FOUND',
        lastError: 'No se encontró el evento ElectionOpened en el recibo',
      }),
    );
    const finalOp = await operations.openElection(ELECTION_ID, 'Elección Demo');
    expect(finalOp.phase).toBe('failed');
    expect(finalOp.errorCode).toBe('EVENT_NOT_FOUND');
    expect(finalOp.errorMessage).toContain('ElectionOpened');
    expect(finalOp.receipt).toBeNull();
  });

  it('reutiliza una operación pendiente del backend si la creación responde OPERATION_ALREADY_EXISTS', async () => {
    const { AppError } = await import('../errors/app-error');
    apiStub['createChainOperation'].mockRejectedValue(new AppError('OPERATION_ALREADY_EXISTS', 'Ya existe una operación pendiente'));
    apiStub['listChainOperations'].mockResolvedValue([
      operation({
        id: 'existing-op',
        idempotencyKey: 'existing-key',
        operationType: 'REGISTRAR_CEDULA',
        targetId: BALLOT_ID,
        contractAddress: CONTRACT,
      }),
    ]);
    contractStub['sendCall'].mockResolvedValue(tx(TX_HASH));
    contractStub['waitForTransaction'].mockResolvedValue(receipt(1, 70, TX_HASH));
    apiStub['attachChainOperationTx'].mockResolvedValue(operation({ id: 'existing-op', txHash: TX_HASH }));
    apiStub['verifyChainOperation'].mockResolvedValue(
      operation({ id: 'existing-op', status: 'confirmed', txHash: TX_HASH, blockNumber: 70 }),
    );

    const finalOp = await operations.createBallot(ELECTION_ID, BALLOT_ID, 'Consejo Nacional');
    expect(finalOp.phase).toBe('confirmed');
    expect(finalOp.backendOperationId).toBe('existing-op');
    expect(apiStub['listChainOperations']).toHaveBeenCalledWith(ELECTION_ID);
  });

  it('en modo demo temporal no llama al backend ni al contrato para operaciones admin', async () => {
    temporaryMode = true;
    const finalOp = await operations.openElection(ELECTION_ID, 'Elección Demo');
    expect(finalOp.phase).toBe('failed');
    expect(finalOp.errorCode).toBe('DEMO_READ_ONLY');
    expect(apiStub['createChainOperation']).not.toHaveBeenCalled();
    expect(contractStub['sendCall']).not.toHaveBeenCalled();
  });
});
