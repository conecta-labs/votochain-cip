import { ZeroHash, keccak256, toUtf8Bytes } from 'ethers';
import { describe, expect, it } from 'vitest';
import {
  BLANK_OPTION_ID,
  bytes32ToOptionId,
  isBytes32,
  optionIdToBytes32,
  publicIdToBytes32,
  uuidToBytes32,
} from './uuid-bytes32';

const ELECTION_ID = '11111111-1111-4111-8111-111111111111';
const OPTION_A = '33333333-3333-4333-8333-333333333301';
const OPTION_B = '33333333-3333-4333-8333-333333333302';

describe('IDs públicos UUID → bytes32', () => {
  it('calcula keccak256(utf8(uuid)) de forma determinista', () => {
    const expected = keccak256(toUtf8Bytes(ELECTION_ID));
    expect(uuidToBytes32(ELECTION_ID)).toBe(expected);
    expect(uuidToBytes32(ELECTION_ID)).toBe(expected);
    expect(uuidToBytes32(OPTION_A)).not.toBe(uuidToBytes32(OPTION_B));
    expect(isBytes32(uuidToBytes32(ELECTION_ID))).toBe(true);
  });

  it('publicIdToBytes32 acepta UUID o bytes32 ya calculado y rechaza vacíos', () => {
    const computed = uuidToBytes32(ELECTION_ID);
    expect(publicIdToBytes32(ELECTION_ID)).toBe(computed);
    expect(publicIdToBytes32(computed)).toBe(computed);
    expect(publicIdToBytes32('  ')).toBeNull();
    expect(publicIdToBytes32(null)).toBeNull();
  });

  it('rechaza identificadores vacíos', () => {
    expect(() => uuidToBytes32('   ')).toThrow(/vacío/);
  });

  it('el voto en blanco siempre es bytes32(0)', () => {
    expect(optionIdToBytes32(BLANK_OPTION_ID)).toBe(ZeroHash);
    expect(optionIdToBytes32(OPTION_A)).toBe(uuidToBytes32(OPTION_A));
  });

  it('mapea la jurisdicción demo (UUID) a bytes32 de forma consistente', () => {
    expect(publicIdToBytes32('a0000000-0000-4000-8000-000000000001')).toBe(
      uuidToBytes32('a0000000-0000-4000-8000-000000000001'),
    );
  });

  it('mapea bytes32 devueltos por el contrato a UUID conocido, blanco o desconocido', () => {
    const options = [{ id: OPTION_A }, { id: OPTION_B }];
    expect(bytes32ToOptionId(uuidToBytes32(OPTION_A).toUpperCase().replace('0X', '0x'), options)).toBe(OPTION_A);
    expect(bytes32ToOptionId(ZeroHash, options)).toBe('blank');
    expect(bytes32ToOptionId(keccak256(toUtf8Bytes('otra-cosa')), options)).toBeNull();
    expect(isBytes32('0x1234')).toBe(false);
  });
});
