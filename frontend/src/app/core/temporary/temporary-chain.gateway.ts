import { Injectable } from '@angular/core';
import { ChainGateway } from '../chain/chain-gateway';
import {
  Ballot,
  BallotResult,
  ElectionChainSnapshot,
  VoterChainStatus,
} from '../models/electoral.models';
import {
  demoElectionSnapshot,
  demoResults,
  demoVoterChainStatus,
} from './demo-data';

/**
 * ADAPTADOR TEMPORAL DE LECTURA (modo demo). Devuelve cifras de ejemplo para
 * revisar la interfaz; la UI las marca como demostración y nunca se usan en
 * el flujo integrado con contrato.
 */
@Injectable({ providedIn: 'root' })
export class TemporaryChainGateway extends ChainGateway {
  async getElectionSnapshot(_electionId: string): Promise<ElectionChainSnapshot> {
    return demoElectionSnapshot();
  }

  async getVoterStatus(
    _electionId: string,
    walletAddress: string,
    ballotIds: readonly string[],
    _voterId?: string | null,
  ): Promise<VoterChainStatus> {
    const base = demoVoterChainStatus(walletAddress);
    const ballots = ballotIds.map((ballotId) => {
      return base.ballots.find((item) => item.ballotId === ballotId) ?? { ballotId, eligible: false, hasVoted: false };
    });
    return { ...base, ballots };
  }

  async getBallotResult(_electionId: string, ballot: Ballot): Promise<BallotResult> {
    const result = demoResults().find((item) => item.ballotId === ballot.id);
    const counts = new Map((result?.options ?? []).map((item) => [item.optionId, item.votes]));
    const options = [
      ...ballot.options.map((option) => ({ optionId: option.id, votes: counts.get(option.id) ?? 0 })),
      { optionId: 'blank', votes: counts.get('blank') ?? 0 },
    ];
    return {
      ballotId: ballot.id,
      totalVotes: options.reduce((sum, option) => sum + option.votes, 0),
      options,
    };
  }
}
