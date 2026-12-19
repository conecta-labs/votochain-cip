"""Seguridad: hash de contrasenas (Argon2id), JWT (PyJWT) y firma personal_sign."""

import re
import secrets
from datetime import datetime, timedelta
from typing import Any
from uuid import uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from eth_account import Account
from eth_account.messages import encode_defunct
from eth_utils import to_checksum_address

from app.core.config import settings
from app.core.time import iso_utc, utcnow

_password_hasher = PasswordHasher()

_ADDRESS_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
_BYTES32_RE = re.compile(r"^0x[0-9a-fA-F]{64}$")
_SIGNATURE_RE = re.compile(r"^0x[0-9a-fA-F]{130}$")


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


# ---------------------------------------------------------------------------
# JWT
# ---------------------------------------------------------------------------


def create_access_token(*, user_id: str, role: str) -> tuple[str, int]:
    """Devuelve (token, expires_in_seconds). El rol del token es informativo:
    la autorizacion real se resuelve contra la base en cada peticion."""
    expires_delta = timedelta(minutes=settings.access_token_expire_minutes)
    now = utcnow()
    expires_at = now + expires_delta
    payload = {
        "sub": user_id,
        "role": role,
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "jti": str(uuid4()),
    }
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    return token, int(expires_delta.total_seconds())


def decode_access_token(token: str) -> dict[str, Any]:
    return jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        options={"require": ["exp", "iat", "sub"]},
    )


# ---------------------------------------------------------------------------
# Billetera / Ethereum
# ---------------------------------------------------------------------------


def is_valid_address(value: str) -> bool:
    return isinstance(value, str) and bool(_ADDRESS_RE.match(value))


def normalize_address(value: str) -> str:
    if not is_valid_address(value):
        raise ValueError("Direccion EVM invalida")
    return value.lower()


def checksum_address(value: str) -> str:
    return to_checksum_address(normalize_address(value))


def is_valid_tx_hash(value: str) -> bool:
    return isinstance(value, str) and bool(_BYTES32_RE.match(value))


def is_valid_signature(value: str) -> bool:
    return isinstance(value, str) and bool(_SIGNATURE_RE.match(value))


def generate_nonce() -> str:
    return secrets.token_hex(32)


def build_wallet_challenge_message(
    *,
    user_id: str,
    address: str,
    nonce: str,
    issued_at: datetime,
    expires_at: datetime,
) -> str:
    """Mensaje legible que el frontend firma con MetaMask (`personal_sign`)."""
    return (
        "VotoChain CIP - Vinculacion de billetera\n"
        f"Usuario: {user_id}\n"
        f"Direccion: {checksum_address(address)}\n"
        f"Nonce: {nonce}\n"
        f"Emitido: {iso_utc(issued_at)}\n"
        f"Expira: {iso_utc(expires_at)}\n"
        "Proposito: demostrar control de esta billetera. No es una transaccion ni un voto."
    )


def recover_personal_sign_address(message: str, signature: str) -> str:
    """Recupera la direccion que firmo `message` con personal_sign. Devuelve lowercase."""
    if not is_valid_signature(signature):
        raise ValueError("Firma malformada")
    try:
        recovered = Account.recover_message(encode_defunct(text=message), signature=signature)
    except Exception as exc:  # noqa: BLE001 - cualquier fallo de firma es invalida
        raise ValueError("Firma invalida") from exc
    return str(recovered).lower()
