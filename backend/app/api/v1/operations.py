from fastapi import APIRouter, Query

from app.api.deps import AUTH_RESPONSES, AdminUser, AuditorUser, ChainDep, DbSession
from app.models import OperationStatus, OperationType
from app.schemas.common import ErrorResponse
from app.schemas.operations import (
    OperationOut,
    OperationPage,
    OperationTxRequest,
)
from app.services import operation_service

router = APIRouter(prefix="/chain-operations", tags=["Operaciones on-chain y sincronizacion"])

_OP_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    404: {"model": ErrorResponse, "description": "Operacion no encontrada"},
    409: {"model": ErrorResponse, "description": "Conflicto de estado/idempotencia/txHash"},
    422: {"model": ErrorResponse, "description": "Datos invalidos"},
}


@router.get(
    "",
    response_model=OperationPage,
    summary="Listar operaciones on-chain (ADMIN_ELECTORAL / PERSONERO)",
    responses=_OP_ERRORS,
)
async def list_chain_operations(
    user: AuditorUser,
    session: DbSession,
    election_id: str | None = Query(default=None),
    status: OperationStatus | None = Query(default=None),
    operation_type: OperationType | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> OperationPage:
    items, total = await operation_service.list_operations(
        session,
        election_id=election_id,
        status=status,
        operation_type=operation_type,
        limit=limit,
        offset=offset,
    )
    return OperationPage(items=items, total=total, limit=limit, offset=offset)


@router.get(
    "/{operation_id}",
    response_model=OperationOut,
    summary="Detalle de una operacion on-chain",
    responses=_OP_ERRORS,
)
async def get_chain_operation(operation_id: str, user: AuditorUser, session: DbSession) -> OperationOut:
    return await operation_service.get_operation(session, operation_id)


@router.post(
    "/{operation_id}/tx",
    response_model=OperationOut,
    summary="Adjuntar txHash y disparar verificacion (recibo + evento + rol)",
    description=(
        "El txHash debe ser unico entre operaciones. La operacion permanece `pending` hasta "
        "verificar recibo exitoso, evento esperado, chainId, contrato destino y `hasRole` del "
        "emisor. Solo entonces pasa a `confirmed` y actualiza la proyeccion local. Si el RPC "
        "todavia no tiene el recibo, queda `pending` con reintento programado."
    ),
    responses={
        **_OP_ERRORS,
        503: {"model": ErrorResponse, "description": "Cadena no configurada o no disponible"},
    },
)
async def attach_operation_tx(
    operation_id: str,
    payload: OperationTxRequest,
    user: AdminUser,
    session: DbSession,
    chain: ChainDep,
) -> OperationOut:
    return await operation_service.attach_transaction(
        session, actor=user, operation_id=operation_id, tx_hash=payload.tx_hash, chain=chain
    )


@router.post(
    "/{operation_id}/verify",
    response_model=OperationOut,
    summary="Forzar verificacion inmediata de una operacion pendiente",
    responses=_OP_ERRORS,
)
async def verify_operation_now(
    operation_id: str, user: AdminUser, session: DbSession, chain: ChainDep
) -> OperationOut:
    return await operation_service.verify_operation_now(
        session, actor=user, operation_id=operation_id, chain=chain
    )


@router.post(
    "/{operation_id}/retry",
    response_model=OperationOut,
    summary="Reintentar una operacion en estado failed (mismo txHash, contadores reiniciados)",
    responses=_OP_ERRORS,
)
async def retry_operation(
    operation_id: str, user: AdminUser, session: DbSession, chain: ChainDep
) -> OperationOut:
    return await operation_service.retry_operation(
        session, actor=user, operation_id=operation_id, chain=chain
    )
