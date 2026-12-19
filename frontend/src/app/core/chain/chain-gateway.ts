import type {
  Ballot,
  BallotResult,
  ElectionChainSnapshot,
  VoterChainStatus,
} from '../models/electoral.models';

/**
 * Lecturas de cadena necesarias para la interfaz. La implementación real es
 * `ContractService` (Ethers v6 + RPC configurado). En modo demo se sustituye
 * por un lector temporal de solo lectura.
 */
export abstract class ChainGateway {
  abstract getElectionSnapshot(electionId: string): Promise<ElectionChainSnapshot>;
  abstract getVoterStatus(
    electionId: string,
    walletAddress: string,
    ballotIds: readonly string[],
    voterId?: string | null,
  ): Promise<VoterChainStatus>;
  abstract getBallotResult(electionId: string, ballot: Ballot): Promise<BallotResult>;
}

export type { Ballot, BallotResult, ElectionChainSnapshot, VoterChainStatus };
