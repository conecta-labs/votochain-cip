import { Injectable, inject } from '@angular/core';
import {
  BrowserProvider,
  Contract,
  JsonRpcProvider,
  ZeroHash,
  type ContractTransactionResponse,
  type Eip1193Provider,
  type Result,
  type TransactionReceipt,
} from 'ethers';
import { AppError } from '../errors/app-error';
import { RuntimeConfigService } from '../config/runtime-config.service';
import {
  Ballot,
  BallotResult,
  ElectionChainSnapshot,
  ElectionState,
  VoterChainStatus,
  isElectionState,
} from '../models/electoral.models';
import { WalletService } from '../wallet/wallet.service';
import { ChainGateway } from './chain-gateway';
import {
  CREDENTIAL_CONTRACT_ABI,
  ELECTORAL_CONTRACT_ABI,
  ELECTORAL_CONTRACT_INTERFACE,
} from './contract.abi';
import { parseContractError } from './contract-error';
import { BLANK_OPTION_ID, bytes32ToOptionId, optionIdToBytes32, publicIdToBytes32, uuidToBytes32, ZERO_BYTES32 } from './uuid-bytes32';

export interface VoteEvidenceQuery {
  electionId: string;
  ballotId: string;
  optionId: string;
  /** bytes32 del `voterId` público (keccak256(utf8(uuid))). */
  voterIdBytes32: string;
}

export interface OperatorRoles {
  adminElectoral: boolean;
  credentialIssuer: boolean;
}

/**
 * Integración real con los contratos v1.0.0 (`VotoChainElection` + SBT
 * `VotoChainCredential`) mediante Ethers v6 y el ABI exportado por el Carril 3.
 * Lecturas: RPC configurado. Escrituras: billetera inyectada (MetaMask).
 */
@Injectable({ providedIn: 'root' })
export class ContractService extends ChainGateway {
  private readonly runtime = inject(RuntimeConfigService);
  private readonly wallet = inject(WalletService);
  private readProvider: JsonRpcProvider | null = null;
  private readProviderKey = '';
  private resolvedCredentialAddress: string | null = null;

  hasContractAddress(): boolean {
    return this.configuredAddress(this.runtime.chain().contractAddress) !== null;
  }

  async getElectionSnapshot(electionId: string): Promise<ElectionChainSnapshot> {
    return this.read(async () => {
      const outer = (await this.readContract()
        .getFunction('getElection')
        .staticCall(uuidToBytes32(electionId))) as Result;
      const raw = tupleOf(outer);
      const state = Number(raw['state'] ?? raw[2]);
      if (!isElectionState(state)) {
        throw new AppError('CHAIN_INVALID_STATE', 'El contrato devolvió un estado electoral desconocido.');
      }
      return {
        state,
        voterCount: safeNumber(raw['voterCount'] ?? raw[8]),
        ballotCount: safeNumber(raw['ballotCount'] ?? raw[7]),
        totalVotesCast: safeNumber(raw['totalVotesCast'] ?? raw[9]),
      };
    });
  }

  async getElectionState(electionId: string): Promise<ElectionState> {
    return this.read(async () => {
      const raw = await this.readContract()
        .getFunction('getElectionState')
        .staticCall(uuidToBytes32(electionId));
      const state = Number(raw);
      if (!isElectionState(state)) {
        throw new AppError('CHAIN_INVALID_STATE', 'El contrato devolvió un estado electoral desconocido.');
      }
      return state;
    });
  }

  async getVoterStatus(
    electionId: string,
    walletAddress: string,
    ballotIds: readonly string[],
    voterId?: string | null,
  ): Promise<VoterChainStatus> {
    return this.read(async () => {
      const contract = this.readContract();
      const electionBytes = uuidToBytes32(electionId);
      const resolvedVoterId = await this.resolveVoterId(electionBytes, walletAddress, voterId, contract);
      const hasVoterId = resolvedVoterId !== ZERO_BYTES32;
      let registered = false;
      let enabled = false;
      let credentialValid = false;
      if (hasVoterId) {
        registered = Boolean(
          await contract.getFunction('isVoterRegistered').staticCall(electionBytes, resolvedVoterId),
        );
        if (registered) {
          const [voterRaw, credentialOkRaw] = await Promise.all([
            contract.getFunction('getVoter').staticCall(electionBytes, resolvedVoterId),
            contract.getFunction('hasValidCredential').staticCall(electionBytes, resolvedVoterId),
          ]);
          const voter = tupleOf(voterRaw as Result);
          enabled = Boolean(voter['enabled'] ?? voter[4]);
          credentialValid =
            Boolean(credentialOkRaw) && (await this.isSbtValidFor(electionBytes, resolvedVoterId, walletAddress));
        }
      }
      const ballots = await Promise.all(
        ballotIds.map(async (ballotId) => {
          const ballotBytes = uuidToBytes32(ballotId);
          const [hasVotedRaw, canVoteRaw] = await Promise.all([
            hasVoterId
              ? contract.getFunction('hasVoted').staticCall(electionBytes, resolvedVoterId, ballotBytes)
              : Promise.resolve(false),
            contract.getFunction('canVote').staticCall(electionBytes, walletAddress, ballotBytes),
          ]);
          return { ballotId, eligible: Boolean(canVoteRaw), hasVoted: Boolean(hasVotedRaw) };
        }),
      );
      return {
        address: walletAddress,
        voterId: hasVoterId ? resolvedVoterId : null,
        registered,
        enabled,
        eligible: registered && enabled,
        credentialValid,
        ballots,
      };
    });
  }

  async getBallotResult(electionId: string, ballot: Ballot): Promise<BallotResult> {
    return this.read(async () => {
      const raw = (await this.readContract()
        .getFunction('getBallotTally')
        .staticCall(uuidToBytes32(electionId), uuidToBytes32(ballot.id))) as Result;
      const optionIds = (raw['optionIds'] ?? raw[2] ?? []).map((value: unknown) => String(value));
      const optionVotes = (raw['optionVotes'] ?? raw[3] ?? []).map((value: unknown) => safeNumber(value));
      const blankVotes = safeNumber(raw['blankVotes'] ?? raw[1]);
      const tally = new Map<string, number>();
      for (const option of ballot.options) tally.set(option.id, 0);
      tally.set(BLANK_OPTION_ID, blankVotes);
      const unknown: Array<{ optionId: string; votes: number }> = [];
      optionIds.forEach((chainId: string, index: number) => {
        const votes = optionVotes[index] ?? 0;
        const known = bytes32ToOptionId(chainId, ballot.options);
        if (known !== null) tally.set(known, (tally.get(known) ?? 0) + votes);
        else unknown.push({ optionId: chainId, votes });
      });
      const options = [
        ...ballot.options.map((option) => ({ optionId: option.id, votes: tally.get(option.id) ?? 0 })),
        { optionId: BLANK_OPTION_ID, votes: tally.get(BLANK_OPTION_ID) ?? 0 },
        ...unknown,
      ];
      const totalVotes = options.reduce((sum, item) => sum + item.votes, 0);
      return { ballotId: ballot.id, totalVotes, options };
    });
  }

  async getVoterIdByWallet(electionId: string, walletAddress: string): Promise<string> {
    return this.read(async () => {
      const raw = (await this.readContract()
        .getFunction('getVoterIdByWallet')
        .staticCall(uuidToBytes32(electionId), walletAddress)) as string;
      return String(raw);
    });
  }

  async hasVoted(electionId: string, voterIdBytes32: string, ballotId: string): Promise<boolean> {
    return this.read(async () => {
      return Boolean(
        await this.readContract()
          .getFunction('hasVoted')
          .staticCall(uuidToBytes32(electionId), voterIdBytes32, uuidToBytes32(ballotId)),
      );
    });
  }

  async isElectionRegistered(electionId: string): Promise<boolean> {
    return this.read(async () => {
      return Boolean(
        await this.readContract()
          .getFunction('electionExists')
          .staticCall(uuidToBytes32(electionId)),
      );
    });
  }

  async isVoterRegistered(electionId: string, voterIdBytes32: string): Promise<boolean> {
    return this.read(async () => {
      return Boolean(
        await this.readContract()
          .getFunction('isVoterRegistered')
          .staticCall(uuidToBytes32(electionId), voterIdBytes32),
      );
    });
  }

  async isVoterEnabled(electionId: string, voterIdBytes32: string): Promise<boolean> {
    return this.read(async () => {
      return Boolean(
        await this.readContract()
          .getFunction('isVoterEnabled')
          .staticCall(uuidToBytes32(electionId), voterIdBytes32),
      );
    });
  }

  async hasValidCredential(electionId: string, voterIdBytes32: string): Promise<boolean> {
    return this.read(async () => {
      return Boolean(
        await this.readContract()
          .getFunction('hasValidCredential')
          .staticCall(uuidToBytes32(electionId), voterIdBytes32),
      );
    });
  }

  async isBallotRegistered(electionId: string, ballotId: string): Promise<boolean> {
    try {
      await this.read(async () => {
        await this.readContract()
          .getFunction('getBallot')
          .staticCall(uuidToBytes32(electionId), uuidToBytes32(ballotId));
      });
      return true;
    } catch (cause) {
      const error = parseContractError(cause);
      if (error.code === 'BALLOT_NOT_FOUND') return false;
      throw error;
    }
  }

  async isOptionRegistered(electionId: string, ballotId: string, optionId: string): Promise<boolean> {
    try {
      await this.read(async () => {
        await this.readContract()
          .getFunction('getOption')
          .staticCall(uuidToBytes32(electionId), uuidToBytes32(ballotId), uuidToBytes32(optionId));
      });
      return true;
    } catch (cause) {
      const error = parseContractError(cause);
      if (error.code === 'OPTION_NOT_FOUND') return false;
      throw error;
    }
  }

  async getOperatorRoles(address: string): Promise<OperatorRoles> {
    return this.read(async () => {
      const contract = this.readContract();
      const [adminRole, issuerRole] = await Promise.all([
        contract.getFunction('ADMIN_ELECTORAL_ROLE').staticCall(),
        contract.getFunction('CREDENTIAL_ISSUER_ROLE').staticCall(),
      ]);
      const [isAdmin, isIssuer] = await Promise.all([
        contract.getFunction('hasRole').staticCall(adminRole, address),
        contract.getFunction('hasRole').staticCall(issuerRole, address),
      ]);
      return { adminElectoral: Boolean(isAdmin), credentialIssuer: Boolean(isIssuer) };
    });
  }

  async waitForTransaction(txHash: string, confirmations = 1): Promise<TransactionReceipt | null> {
    return this.read(async () => this.readProviderInstance().waitForTransaction(txHash, confirmations));
  }

  async getTransactionReceipt(txHash: string): Promise<TransactionReceipt | null> {
    return this.read(async () => this.readProviderInstance().getTransactionReceipt(txHash));
  }

  /**
   * Comprueba el evento `VoteCast(electionId, ballotId, voterId, optionId)`
   * del contrato electoral con los IDs esperados. Devuelve el `logIndex` o null.
   */
  verifyVoteInReceipt(receipt: TransactionReceipt, query: VoteEvidenceQuery): number | null {
    const address = this.configuredAddress(this.runtime.chain().contractAddress);
    if (!address) return null;
    const expectedElection = uuidToBytes32(query.electionId).toLowerCase();
    const expectedBallot = uuidToBytes32(query.ballotId).toLowerCase();
    const expectedVoter = query.voterIdBytes32.toLowerCase();
    const expectedOption = optionIdToBytes32(query.optionId).toLowerCase();
    for (const log of receipt.logs ?? []) {
      if (String(log.address).toLowerCase() !== address.toLowerCase()) continue;
      try {
        const parsed = ELECTORAL_CONTRACT_INTERFACE.parseLog({
          topics: log.topics.map((topic) => String(topic)),
          data: log.data,
        });
        if (!parsed || parsed.name !== 'VoteCast') continue;
        const args = parsed.args;
        if (
          String(args['electionId']).toLowerCase() === expectedElection &&
          String(args['ballotId']).toLowerCase() === expectedBallot &&
          String(args['voterId']).toLowerCase() === expectedVoter &&
          String(args['optionId']).toLowerCase() === expectedOption
        ) {
          return typeof log.index === 'number' ? log.index : null;
        }
      } catch {
        // Log de otro contrato/evento: no es evidencia de este voto.
      }
    }
    return null;
  }

  /**
   * Envía una transacción con el calldata y contrato devueltos por FastAPI
   * (`call.contract_address`, `call.data`). La firma siempre es MetaMask.
   */
  async sendCall(to: string, data: string): Promise<ContractTransactionResponse> {
    try {
      const provider = this.injectedProvider();
      await this.wallet.ensureCorrectChain();
      const account = this.wallet.account();
      if (!account) {
        throw new AppError('WALLET_NOT_CONNECTED', 'Conecta tu billetera antes de enviar una transacción.');
      }
      if (!/^0x[0-9a-fA-F]{40}$/.test(to)) {
        throw new AppError('INVALID_CALL', 'El backend devolvió una dirección de contrato inválida.');
      }
      if (!/^0x[0-9a-fA-F]+$/.test(data)) {
        throw new AppError('INVALID_CALL', 'El backend devolvió un calldata inválido.');
      }
      const browserProvider = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await browserProvider.getSigner(account);
      const request = { to, data };
      // Simulación previa: expone reverts (p. ej. rol insuficiente) antes de MetaMask.
      await signer.estimateGas(request);
      return (await signer.sendTransaction(request)) as ContractTransactionResponse;
    } catch (cause) {
      throw parseContractError(cause);
    }
  }

  // ── Escrituras directas del votante (ABI v1.0.0) ────────────────────────
  castVote(electionId: string, ballotId: string, optionId: string): Promise<ContractTransactionResponse> {
    return this.send('castVote', [
      uuidToBytes32(electionId),
      uuidToBytes32(ballotId),
      optionId === BLANK_OPTION_ID ? ZERO_BYTES32 : uuidToBytes32(optionId),
    ]);
  }

  openElection(electionId: string): Promise<ContractTransactionResponse> {
    return this.send('openElection', [uuidToBytes32(electionId)]);
  }

  closeElection(electionId: string): Promise<ContractTransactionResponse> {
    return this.send('closeElection', [uuidToBytes32(electionId)]);
  }

  registerVoter(
    electionId: string,
    voterIdBytes32: string,
    departmentIdBytes32: string,
    chapterIdBytes32: string,
  ): Promise<ContractTransactionResponse> {
    return this.send('registerVoter', [
      uuidToBytes32(electionId),
      voterIdBytes32,
      departmentIdBytes32,
      chapterIdBytes32,
    ]);
  }

  setVoterEnabled(
    electionId: string,
    voterIdBytes32: string,
    enabled: boolean,
  ): Promise<ContractTransactionResponse> {
    return this.send('setVoterEnabled', [uuidToBytes32(electionId), voterIdBytes32, enabled]);
  }

  issueCredential(
    electionId: string,
    voterIdBytes32: string,
    walletAddress: string,
  ): Promise<ContractTransactionResponse> {
    return this.send('issueCredential', [uuidToBytes32(electionId), voterIdBytes32, walletAddress]);
  }

  revokeCredential(electionId: string, voterIdBytes32: string): Promise<ContractTransactionResponse> {
    return this.send('revokeCredential', [uuidToBytes32(electionId), voterIdBytes32]);
  }

  createElection(electionId: string, name: string): Promise<ContractTransactionResponse> {
    return this.send('createElection', [uuidToBytes32(electionId), name]);
  }

  createBallot(
    electionId: string,
    ballotId: string,
    name: string,
    scope: number,
    jurisdictionIdBytes32: string,
  ): Promise<ContractTransactionResponse> {
    return this.send('createBallot', [
      uuidToBytes32(electionId),
      uuidToBytes32(ballotId),
      name,
      scope,
      jurisdictionIdBytes32,
    ]);
  }

  addOption(
    electionId: string,
    ballotId: string,
    optionId: string,
    name: string,
  ): Promise<ContractTransactionResponse> {
    return this.send('addOption', [
      uuidToBytes32(electionId),
      uuidToBytes32(ballotId),
      uuidToBytes32(optionId),
      name,
    ]);
  }

  // ── Internos ────────────────────────────────────────────────────────────
  private async resolveVoterId(
    electionBytes: string,
    walletAddress: string,
    explicitVoterId: string | null | undefined,
    contract: Contract,
  ): Promise<string> {
    try {
      const byWallet = (await contract
        .getFunction('getVoterIdByWallet')
        .staticCall(electionBytes, walletAddress)) as string;
      if (byWallet && byWallet !== ZERO_BYTES32) return String(byWallet);
    } catch {
      // Si la consulta segura falla, se intenta el UUID público explícito.
    }
    const fromMetadata = publicIdToBytes32(explicitVoterId);
    return fromMetadata ?? ZERO_BYTES32;
  }

  private async isSbtValidFor(
    electionBytes: string,
    voterIdBytes32: string,
    walletAddress: string,
  ): Promise<boolean> {
    const credentialAddress = await this.credentialAddress();
    if (!credentialAddress) return true; // `hasValidCredential` ya verificó el registro activo.
    const election = this.readContract();
    const credential = tupleOf(
      (await election
        .getFunction('getCredential')
        .staticCall(electionBytes, voterIdBytes32)) as Result,
    );
    const tokenId = credential['tokenId'] ?? credential[1];
    const active = Boolean(credential['active'] ?? credential[2]);
    if (!active || tokenId === undefined || tokenId === null || BigInt(tokenId) === 0n) return false;
    const sbt = new Contract(credentialAddress, [...CREDENTIAL_CONTRACT_ABI], this.readProviderInstance());
    return Boolean(await sbt.getFunction('isValidFor').staticCall(tokenId, walletAddress));
  }

  private async credentialAddress(): Promise<string | null> {
    const configured = this.configuredAddress(this.runtime.chain().credentialContractAddress);
    if (configured) return configured;
    if (this.resolvedCredentialAddress) return this.resolvedCredentialAddress;
    try {
      const raw = (await this.readContract().getFunction('credentialContract').staticCall()) as string;
      this.resolvedCredentialAddress = this.configuredAddress(String(raw));
      return this.resolvedCredentialAddress;
    } catch {
      return null;
    }
  }

  private async send(functionName: string, args: unknown[]): Promise<ContractTransactionResponse> {
    try {
      const provider = this.injectedProvider();
      const address = this.requireContractAddress();
      await this.wallet.ensureCorrectChain();
      const account = this.wallet.account();
      if (!account) {
        throw new AppError('WALLET_NOT_CONNECTED', 'Conecta tu billetera antes de enviar una transacción.');
      }
      const browserProvider = new BrowserProvider(provider as unknown as Eip1193Provider);
      const signer = await browserProvider.getSigner(account);
      const contract = new Contract(address, [...ELECTORAL_CONTRACT_ABI], signer);
      const fn = contract.getFunction(functionName);
      // Simulación previa: expone reverts del contrato antes de abrir MetaMask.
      await fn.estimateGas(...args);
      return (await fn.send(...args)) as ContractTransactionResponse;
    } catch (cause) {
      throw parseContractError(cause);
    }
  }

  private readContract(): Contract {
    return new Contract(
      this.requireContractAddress(),
      [...ELECTORAL_CONTRACT_ABI],
      this.readProviderInstance(),
    );
  }

  private readProviderInstance(): JsonRpcProvider {
    const chain = this.runtime.chain();
    const key = `${chain.rpcUrl}|${chain.chainId}`;
    if (!this.readProvider || this.readProviderKey !== key) {
      this.readProvider = new JsonRpcProvider(chain.rpcUrl, chain.chainId, { staticNetwork: true });
      this.readProviderKey = key;
    }
    return this.readProvider;
  }

  private requireContractAddress(): string {
    const address = this.configuredAddress(this.runtime.chain().contractAddress);
    if (!address) {
      throw new AppError(
        'CONTRACT_NOT_CONFIGURED',
        'El contrato electoral no está configurado. Define chain.contractAddress en config.json.',
      );
    }
    return address;
  }

  private configuredAddress(raw: string): string | null {
    const value = raw.trim();
    return /^0x[0-9a-fA-F]{40}$/.test(value) ? value : null;
  }

  private injectedProvider(): InjectedProviderLike {
    const candidate = typeof window !== 'undefined' ? (window.ethereum as InjectedProviderLike | undefined) : undefined;
    if (!candidate || typeof candidate.request !== 'function') {
      throw new AppError(
        'WALLET_NOT_INSTALLED',
        'No se detectó MetaMask. Instala la extensión para firmar la transacción.',
      );
    }
    return candidate;
  }

  private async read<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (cause) {
      throw parseContractError(cause);
    }
  }
}

interface InjectedProviderLike {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
}

/** Ethers v6 devuelve las funciones con un único tuple como `[Result]`; desenvuelve. */
function tupleOf(result: Result): Result {
  const first = result?.[0];
  return (first && typeof first === 'object' ? first : result) as Result;
}

function safeNumber(value: unknown): number {
  if (typeof value === 'bigint') {
    return value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(value);
  }
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.trunc(parsed) : 0;
}
