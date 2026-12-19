"""Auditoria administrativa saneada.

Reglas:
- `details` solo guarda metadatos operativos (IDs, estados, contadores, tx hashes).
- Se RECHAZAN claves que puedan contener seleccion de voto/candidato, contrasenas o secretos.
- No se registra direccion IP, user-agent, cuerpo de peticiones ni tokens.
"""

from datetime import datetime
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.time import iso_utc
from app.models import AuditLog, User

# Fragmentos prohibidos en claves de `details` (comparacion en minusculas).
FORBIDDEN_KEY_FRAGMENTS = (
    "selection",
    "seleccion",
    "selected",
    "select",
    "sufragio",
    "vote",
    "voto",
    "candidate",
    "candidato",
    "choice",
    "opcion",
    "password",
    "contrasena",
    "secret",
    "jwt",
    "signature",
    "firma",
    "authorization",
)


class AuditDetailError(ValueError):
    """Error de programacion: se intento auditar un detalle prohibido."""


def _validate_keys(value: Any) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            key_text = str(key).lower()
            for fragment in FORBIDDEN_KEY_FRAGMENTS:
                if fragment in key_text:
                    raise AuditDetailError(
                        f"La clave de auditoria {key!r} contiene un fragmento prohibido ({fragment!r})"
                    )
            _validate_keys(item)
    elif isinstance(value, list | tuple):
        for item in value:
            _validate_keys(item)


def _jsonable(value: Any) -> Any:
    if isinstance(value, datetime):
        return iso_utc(value)
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_jsonable(item) for item in value]
    if isinstance(value, str | int | float | bool) or value is None:
        return value
    return str(value)


def sanitize_details(details: dict[str, Any] | None) -> dict[str, Any]:
    if not details:
        return {}
    _validate_keys(details)
    return _jsonable(details)


def record_audit(
    session: AsyncSession,
    *,
    action: str,
    entity_type: str,
    entity_id: str | None = None,
    election_id: str | None = None,
    actor: User | None = None,
    actor_role: str | None = None,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        actor_user_id=actor.id if actor is not None else None,
        actor_role=actor.role if actor is not None else (actor_role or "SYSTEM"),
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        election_id=election_id,
        details=sanitize_details(details),
    )
    session.add(entry)
    return entry
