const { keccak256, toUtf8Bytes } = require("ethers");

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO_BYTES32 = "0x0000000000000000000000000000000000000000000000000000000000000000";

/**
 * Mapeo oficial UUID publico -> bytes32 en cadena:
 *   bytes32 = keccak256(utf8(uuid))
 * El UUID debe ser aleatorio/publico (nunca DNI, correo, nombre ni hash simple de PII).
 */
function uuidToId(uuid) {
  if (typeof uuid !== "string" || !UUID_REGEX.test(uuid)) {
    throw new Error(`UUID invalido: ${uuid}`);
  }
  return keccak256(toUtf8Bytes(uuid.toLowerCase()));
}

module.exports = { UUID_REGEX, ZERO_BYTES32, uuidToId };
