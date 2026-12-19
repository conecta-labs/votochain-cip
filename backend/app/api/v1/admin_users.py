from fastapi import APIRouter, Query, Response, status

from app.api.deps import AUTH_RESPONSES, AdminUser, ChainDep, DbSession
from app.models import Role, UserStatus
from app.schemas.admin import (
    JurisdictionCreate,
    UserAdminOut,
    UserCreate,
    UserUpdate,
)
from app.schemas.catalog import JurisdictionOut
from app.schemas.common import ErrorResponse
from app.schemas.wallet import WalletRevokeOut
from app.services import election_service, wallet_service

router = APIRouter(prefix="/admin", tags=["Administracion: usuarios y jurisdicciones"])

_ADMIN_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    404: {"model": ErrorResponse, "description": "Recurso no encontrado"},
    409: {"model": ErrorResponse, "description": "Conflicto de unicidad o regla de negocio"},
    422: {"model": ErrorResponse, "description": "Datos invalidos"},
}


@router.get(
    "/jurisdictions",
    response_model=list[JurisdictionOut],
    summary="Listar jurisdicciones (admin)",
    responses=_ADMIN_ERRORS,
)
async def admin_list_jurisdictions(user: AdminUser, session: DbSession) -> list[JurisdictionOut]:
    return [
        JurisdictionOut.model_validate(item) for item in await election_service.list_jurisdictions(session)
    ]


@router.post(
    "/jurisdictions",
    response_model=JurisdictionOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear jurisdiccion demo (NACIONAL / DEPARTAMENTAL / CAPITULO)",
    responses=_ADMIN_ERRORS,
)
async def admin_create_jurisdiction(
    payload: JurisdictionCreate, user: AdminUser, session: DbSession
) -> JurisdictionOut:
    item = await election_service.create_jurisdiction(session, actor=user, data=payload)
    return JurisdictionOut.model_validate(item)


@router.get(
    "/users",
    response_model=list[UserAdminOut],
    summary="Listar usuarios/colegiados con billetera activa",
    responses=_ADMIN_ERRORS,
)
async def admin_list_users(
    user: AdminUser,
    session: DbSession,
    role: Role | None = Query(default=None),
    status_filter: UserStatus | None = Query(default=None, alias="status"),
) -> list[UserAdminOut]:
    return await election_service.list_users(session, role=role, status=status_filter)


@router.post(
    "/users",
    response_model=UserAdminOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear usuario (ADMIN_ELECTORAL / PERSONERO / VOTANTE con colegiado ficticio)",
    responses=_ADMIN_ERRORS,
)
async def admin_create_user(payload: UserCreate, user: AdminUser, session: DbSession) -> UserAdminOut:
    return await election_service.create_user(session, actor=user, data=payload)


@router.get(
    "/users/{user_id}",
    response_model=UserAdminOut,
    summary="Detalle de usuario/colegiado",
    responses=_ADMIN_ERRORS,
)
async def admin_get_user(user_id: str, user: AdminUser, session: DbSession) -> UserAdminOut:
    return await election_service.get_user_detail(session, user_id)


@router.patch(
    "/users/{user_id}",
    response_model=UserAdminOut,
    summary="Actualizar metadatos de usuario/colegiado o contrasena",
    responses=_ADMIN_ERRORS,
)
async def admin_update_user(
    user_id: str, payload: UserUpdate, user: AdminUser, session: DbSession
) -> UserAdminOut:
    return await election_service.update_user(session, actor=user, user_id=user_id, data=payload)


@router.delete(
    "/users/{user_id}/wallet",
    response_model=WalletRevokeOut,
    summary="Revocar vinculo de billetera de un usuario (bloqueado con eleccion abierta o vinculo on-chain)",
    responses=_ADMIN_ERRORS,
)
async def admin_revoke_wallet(
    user_id: str,
    response: Response,
    user: AdminUser,
    session: DbSession,
    chain: ChainDep,
    reason: str | None = Query(default=None, max_length=80),
) -> WalletRevokeOut:
    return await wallet_service.revoke_wallet(
        session, actor=user, target_user_id=user_id, chain=chain, reason=reason
    )
