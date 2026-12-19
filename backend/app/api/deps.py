"""Dependencias FastAPI: sesion DB, cliente de cadena, usuario actual y roles."""

from collections.abc import Callable
from typing import Annotated

import jwt
from fastapi import Depends, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.chain.client import ChainClient
from app.core.config import settings
from app.core.errors import ApiError, ErrorCode, forbidden
from app.core.security import decode_access_token
from app.db.session import get_session
from app.models import Role, User, UserStatus
from app.schemas.common import ErrorResponse

bearer_scheme = HTTPBearer(
    auto_error=False,
    scheme_name="BearerAuth",
    description="JWT de acceso emitido por POST /api/v1/auth/login (Authorization: Bearer <token>)",
)

DbSession = Annotated[AsyncSession, Depends(get_session)]


def get_chain_client() -> ChainClient:
    return ChainClient(settings)


ChainDep = Annotated[ChainClient, Depends(get_chain_client)]

_UNAUTHORIZED_DESCRIPTION = "Falta el token, token invalido/expirado o usuario inactivo"
_FORBIDDEN_DESCRIPTION = "El rol autenticado no tiene permisos para esta operacion"

UNAUTHORIZED_RESPONSE: dict[int | str, dict] = {
    status.HTTP_401_UNAUTHORIZED: {
        "model": ErrorResponse,
        "description": _UNAUTHORIZED_DESCRIPTION,
    }
}
FORBIDDEN_RESPONSE: dict[int | str, dict] = {
    status.HTTP_403_FORBIDDEN: {
        "model": ErrorResponse,
        "description": _FORBIDDEN_DESCRIPTION,
    }
}
AUTH_RESPONSES: dict[int | str, dict] = {**UNAUTHORIZED_RESPONSE, **FORBIDDEN_RESPONSE}


async def get_current_user(
    session: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    if credentials is None or not credentials.credentials:
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.AUTH_NOT_AUTHENTICATED,
            "Debe iniciar sesion para acceder a este recurso",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(credentials.credentials)
    except jwt.PyJWTError as exc:
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.AUTH_INVALID_TOKEN,
            "Token invalido o expirado",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    if payload.get("type") != "access":
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.AUTH_INVALID_TOKEN,
            "Tipo de token invalido",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user_id = payload.get("sub")
    if not isinstance(user_id, str):
        raise ApiError(status.HTTP_401_UNAUTHORIZED, ErrorCode.AUTH_INVALID_TOKEN, "Token invalido")
    user = await session.get(User, user_id)
    if user is None:
        raise ApiError(status.HTTP_401_UNAUTHORIZED, ErrorCode.AUTH_INVALID_TOKEN, "Token invalido")
    if user.status != UserStatus.ACTIVO:
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.AUTH_USER_INACTIVE,
            "La cuenta esta inactiva",
        )
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_roles(*roles: Role) -> Callable:
    allowed = {role.value for role in roles}

    async def dependency(user: CurrentUser) -> User:
        # La autorizacion se resuelve con el rol persistido en BD, no con claims del token.
        if user.role not in allowed:
            raise forbidden()
        return user

    return dependency


AdminUser = Annotated[User, Depends(require_roles(Role.ADMIN_ELECTORAL))]
AuditorUser = Annotated[User, Depends(require_roles(Role.ADMIN_ELECTORAL, Role.PERSONERO))]
VoterUser = Annotated[User, Depends(require_roles(Role.VOTANTE))]
