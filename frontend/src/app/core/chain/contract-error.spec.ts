import { describe, expect, it } from 'vitest';
import { CREDENTIAL_CONTRACT_ABI, ELECTORAL_CONTRACT_ABI, ELECTORAL_CONTRACT_INTERFACE } from './contract.abi';
import { parseContractError } from './contract-error';

describe('ABI final v1.0.0 importado de contracts/exports/abi', () => {
  it('expone las funciones y eventos reales usados por el frontend', () => {
    const names = ELECTORAL_CONTRACT_INTERFACE.fragments.map((fragment) =>
      'name' in fragment && typeof fragment.name === 'string' ? fragment.name : '',
    );
    for (const expected of [
      'getElection',
      'getElectionState',
      'getVoterIdByWallet',
      'getVoter',
      'getCredential',
      'hasValidCredential',
      'hasVoted',
      'canVote',
      'getBallotTally',
      'castVote',
      'openElection',
      'closeElection',
      'registerVoter',
      'setVoterEnabled',
      'issueCredential',
      'revokeCredential',
      'createElection',
      'createBallot',
      'addOption',
      'VoteCast',
    ]) {
      expect(names, `falta ${expected} en VotoChainElection ABI`).toContain(expected);
    }
    expect((ELECTORAL_CONTRACT_ABI as unknown as unknown[]).length).toBeGreaterThan(80);
    const credentialFragments = CREDENTIAL_CONTRACT_ABI as unknown as Array<{ name?: string }>;
    expect(credentialFragments.some((item) => item.name === 'isValidFor')).toBe(true);
    const voteCast = ELECTORAL_CONTRACT_INTERFACE.getEvent('VoteCast');
    expect(voteCast?.inputs.map((input) => input.name)).toEqual([
      'electionId',
      'ballotId',
      'voterId',
      'optionId',
    ]);
  });
});

describe('parseContractError (errores reales del ABI v1.0.0)', () => {
  it('traduce el rechazo de firma de MetaMask (4001 / ACTION_REJECTED)', () => {
    expect(parseContractError({ code: 'ACTION_REJECTED' }).code).toBe('SIGNATURE_REJECTED');
    const nested = parseContractError({ code: 'UNKNOWN', info: { error: { code: 4001 } } });
    expect(nested.code).toBe('SIGNATURE_REJECTED');
    expect(nested.message).toMatch(/Rechazaste/);
  });

  it('traduce errores personalizados conocidos por nombre o por data ABI', () => {
    expect(parseContractError({ errorName: 'AlreadyVoted' }).code).toBe('ALREADY_VOTED');
    expect(parseContractError({ errorName: 'ElectionNotOpen' }).code).toBe('ELECTION_NOT_OPEN');
    expect(parseContractError({ errorName: 'ElectionNotInPreparation' }).code).toBe('ELECTION_NOT_PREPARATION');
    expect(parseContractError({ errorName: 'VoterNotEnabled' }).code).toBe('VOTER_NOT_ENABLED');
    expect(parseContractError({ errorName: 'NoCredentialForWallet' }).code).toBe('NO_CREDENTIAL_FOR_WALLET');
    expect(parseContractError({ errorName: 'CredentialNotValid' }).code).toBe('INVALID_CREDENTIAL');
    expect(parseContractError({ errorName: 'OptionNotFound' }).code).toBe('INVALID_OPTION');
    expect(parseContractError({ errorName: 'VoterNotInJurisdiction' }).code).toBe('NOT_IN_JURISDICTION');
    expect(parseContractError({ errorName: 'RevocationNotAllowed' }).code).toBe('REVOCATION_NOT_ALLOWED');
    expect(parseContractError({ errorName: 'AccessControlUnauthorizedAccount' }).code).toBe('NOT_AUTHORIZED');

    const data = ELECTORAL_CONTRACT_INTERFACE.encodeErrorResult('AlreadyVoted', [
      '0x' + '11'.repeat(32),
      '0x' + '22'.repeat(32),
      '0x' + '33'.repeat(32),
    ]);
    const decoded = parseContractError({ code: 'CALL_EXCEPTION', data });
    expect(decoded.code).toBe('ALREADY_VOTED');
    expect(decoded.message).toMatch(/doble voto/);
  });

  it('traduce motivos revert comunes y evita mostrar mensajes enormes', () => {
    const byReason = parseContractError({
      code: 'CALL_EXCEPTION',
      reason: 'execution reverted: VoterNotEnabled',
    });
    expect(byReason.code).toBe('VOTER_NOT_ENABLED');
    const huge = 'x'.repeat(400);
    const generic = parseContractError({ code: 'CALL_EXCEPTION', reason: huge });
    expect(generic.code).toBe('CONTRACT_REVERTED');
    expect(generic.message.length).toBeLessThan(200);
  });

  it('distingue transacción reemplazada/cancelada de una confirmada', () => {
    const cancelled = parseContractError({
      code: 'TRANSACTION_REPLACED',
      reason: 'cancelled',
      receipt: { hash: '0xnueva', status: 1 },
    });
    expect(cancelled.code).toBe('TX_REPLACED');
    expect(cancelled.message).toMatch(/cancelada o reemplazada/);
    expect(cancelled.message).not.toMatch(/confirmada correctamente/);
    const replaced = parseContractError({
      code: 'TRANSACTION_REPLACED',
      reason: 'repriced',
      receipt: { hash: '0x1234567890abcdef1234567890abcdef12345678', status: 1 },
    });
    expect(replaced.code).toBe('TX_REPLACED');
    expect(replaced.message).toContain('0x12345678');
  });

  it('traduce fondos insuficientes y errores de red', () => {
    expect(parseContractError({ code: 'INSUFFICIENT_FUNDS' }).code).toBe('INSUFFICIENT_FUNDS');
    expect(parseContractError({ code: 'NETWORK_ERROR' }).code).toBe('CHAIN_NETWORK_ERROR');
    expect(parseContractError({ code: 'TIMEOUT' }).code).toBe('CHAIN_NETWORK_ERROR');
  });
});
