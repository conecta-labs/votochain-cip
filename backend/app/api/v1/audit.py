from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import AUTH_RESPONSES, AuditorUser, DbSession
from app.models import AuditLog
from app.schemas.audit import AuditLogOut, AuditLogPage
from app.schemas.common import ErrorResponse

router = APIRouter(tags=["Auditoria administrativa"])

_AUDIT_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    422: {"model": ErrorResponse, "description": "Parametros invalidos"},
}


@router.get(
    "/audit/log",
    response_model=AuditLogPage,
    summary="Bitacora administrativa saneada (ADMIN_ELECTORAL / PERSONERO)",
    description=(
        "Registra altas/cambios de metadata, vinculacion de billetera y ciclo de vida de "
        "operaciones. Nunca contiene seleccion de voto, contrasenas, tokens, firmas ni IP."
    ),
    responses=_AUDIT_ERRORS,
)
async def list_audit_log(
    user: AuditorUser,
    session: DbSession,
    action: str | None = Query(default=None, max_length=64),
    entity_type: str | None = Query(default=None, max_length=48),
    election_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> AuditLogPage:
    conditions = []
    if action:
        conditions.append(AuditLog.action == action)
    if entity_type:
        conditions.append(AuditLog.entity_type == entity_type)
    if election_id:
        conditions.append(AuditLog.election_id == election_id)
    total = await session.scalar(select(func.count()).select_from(AuditLog).where(*conditions))
    rows = (
        await session.execute(
            select(AuditLog)
            .where(*conditions)
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return AuditLogPage(
        items=[AuditLogOut.model_validate(item) for item in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )
