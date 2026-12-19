"""Mapeo estable UUID publico -> bytes32 on-chain.

Regla compartida (ABI v1.0.0, Carril 3):
    bytes32 = keccak256(utf8(uuid_publico))   -> 0x + 64 hex minusculas
    bytes32(0) = voto en blanco / jurisdictionId de cedula Nacional

Aplica igual a eleccion, cedula, opcion (lista), participante (colegiado) y jurisdiccion
(departamento/capitulo). Los IDs publicos son UUIDv4 aleatorios (salvo los UUID fijos del
escenario demo) y nunca se derivan de DNI, nombre, correo ni hash simple de DNI.
"""

import re

from eth_utils import keccak

ZERO_BYTES32 = "0x" + "00" * 32
_BYTES32_RE = re.compile(r"^0x[0-9a-f]{64}$")
NATIONAL_JURISDICTION_CODE = "NACIONAL"

# Mapeo de ambitos de cedula al enum uint8 del contrato (0=NACIONAL, 1=DEPARTAMENTAL, 2=CAPITULO)
BALLOT_SCOPE_TO_UINT8: dict[str, int] = {
    "NACIONAL": 0,
    "DEPARTAMENTAL": 1,
    "CAPITULO": 2,
}


def is_bytes32(value: str) -> bool:
    return isinstance(value, str) and bool(_BYTES32_RE.match(value))


def keccak_bytes32(text: str) -> str:
    return "0x" + keccak(text=text).hex()


def bytes32_from_public_id(public_id: str) -> str:
    """bytes32 = keccak256(utf8(uuid_publico)). Unica regla de mapeo on-chain."""
    return keccak_bytes32(public_id)


def is_zero_bytes32(value: str) -> bool:
    return value.lower() == ZERO_BYTES32
