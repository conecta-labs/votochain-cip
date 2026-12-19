import { ZeroHash, keccak256, toUtf8Bytes } from 'ethers';

export const BLANK_OPTION_ID = 'blank';
export const ZERO_BYTES32 = ZeroHash;

/** IDs públicos UUID → bytes32 = keccak256(utf8(uuid)), según el acuerdo del monorepo. */
export function uuidToBytes32(id: string): string {
  const normalized = id.trim();
  if (!normalized) throw new Error('El identificador público está vacío.');
  return keccak256(toUtf8Bytes(normalized));
}

/** Opción de lista (UUID) → bytes32. El voto en blanco es bytes32(0). */
export function optionIdToBytes32(optionId: string): string {
  return optionId === BLANK_OPTION_ID ? ZERO_BYTES32 : uuidToBytes32(optionId);
}

export function bytes32ToOptionId(
  value: string,
  options: readonly { id: string }[],
): string | null {
  const normalized = value.toLowerCase();
  if (normalized === ZERO_BYTES32.toLowerCase()) return BLANK_OPTION_ID;
  for (const option of options) {
    if (uuidToBytes32(option.id).toLowerCase() === normalized) return option.id;
  }
  return null;
}

/** Acepta un bytes32 ya calculado o un UUID/código público y devuelve bytes32. */
export function publicIdToBytes32(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return null;
  return isBytes32(trimmed) ? trimmed : uuidToBytes32(trimmed);
}

export function isBytes32(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{64}$/.test(value);
}
