from fastapi import APIRouter, status

from app.api.deps import UNAUTHORIZED_RESPONSE, CurrentUser, DbSession
from app.core.errors import ApiError, ErrorCode
from app.core.security import checksum_address, create_access_token
from app.schemas.auth import (
    ColegiadoOut,
    LoginRequest,
    MeResponse,
    TokenResponse,
    UserOut,
    WalletBrief,
)
from app.schemas.common import ErrorResponse
from app.services.audit_service import record_audit
from app.services.auth_service import authenticate_user
from app.services.wallet_service import get_active_link

router = APIRouter(tags=["Autenticacion"])


@router.post(
    "/auth/login",
    response_model=TokenResponse,
    summary="Iniciar sesion (correo + contrasena)",
    description=(
        "Verifica la contrasena Argon2id y emite un JWT de acceso con expiracion. "
        "El rol efectivo se valida contra PostgreSQL en cada peticion."
    ),
    responses={
        401: {"model": ErrorResponse, "description": "Credenciales invalidas"},
        422: {"model": ErrorResponse, "description": "Cuerpo invalido"},
    },
)
async def login(payload: LoginRequest, session: DbSession) -> TokenResponse:
    user = await authenticate_user(session, payload.email, payload.password)
    if user is None:
        raise ApiError(
            status.HTTP_401_UNAUTHORIZED,
            ErrorCode.AUTH_INVALID_CREDENTIALS,
            "Correo o contrasena incorrectos",
        )
    token, expires_in = create_access_token(user_id=user.id, role=user.role)
    record_audit(session, action="AUTH_LOGIN", entity_type="user", entity_id=user.id, actor=user)
    await session.commit()
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        expires_in=expires_in,
        user=UserOut.model_validate(user),
    )


@router.get(
    "/auth/me",
    response_model=MeResponse,
    summary="Perfil del usuario autenticado",
    responses={**UNAUTHORIZED_RESPONSE, 401: {"model": ErrorResponse, "description": "No autenticado"}},
)
async def me(user: CurrentUser, session: DbSession) -> MeResponse:
    link = await get_active_link(session, user.id)
    return MeResponse(
        user=UserOut.model_validate(user),
        colegiado=ColegiadoOut.model_validate(user.colegiado) if user.colegiado else None,
        wallet=(
            WalletBrief(address=checksum_address(link.address), linked_at=link.linked_at)
            if link is not None
            else None
        ),
    )
