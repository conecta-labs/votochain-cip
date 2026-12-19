"""IDs publicos aleatorios (UUIDv4).

Se generan en la aplicacion (portable Postgres/SQLite) y se exponen como string.
Nunca se derivan de DNI, nombre, correo ni otro dato personal.
"""

import uuid
from typing import Annotated

from pydantic import StringConstraints

UUID_PATTERN = (
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)

PublicId = Annotated[str, StringConstraints(pattern=UUID_PATTERN)]


def new_id() -> str:
    """Nuevo identificador publico aleatorio (UUIDv4, 122 bits aleatorios)."""
    return str(uuid.uuid4())
