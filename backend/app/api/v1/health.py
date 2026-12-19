from fastapi import APIRouter, status
from sqlalchemy import text

from app.api.deps import ChainDep, DbSession
from app.core.config import settings
from app.core.errors import ApiError, ErrorCode
from app.core.time import iso_utc, utcnow
from app.schemas.health import HealthResponse

router = APIRouter(tags=["Salud"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Healthcheck de la API",
    description=(
        "Comprueba la conexion a PostgreSQL (`SELECT 1`) e informa el estado de la "
        "integracion on-chain (informativo; la API sigue `ok` si el RPC no responde)."
    ),
)
async def health(session: DbSession, chain: ChainDep) -> HealthResponse:
    try:
        await session.execute(text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001
        raise ApiError(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            ErrorCode.DATABASE_UNAVAILABLE,
            "No se pudo consultar PostgreSQL",
        ) from exc
    try:
        chain_health = await chain.health()
    except Exception as exc:  # noqa: BLE001
        chain_health = {"configured": chain.configured, "reachable": False, "error": str(exc)}
    return HealthResponse(
        status="ok",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.environment,
        database="ok",
        chain=chain_health,
        timestamp=iso_utc(utcnow()) or "",
    )
