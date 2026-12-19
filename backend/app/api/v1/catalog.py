from fastapi import APIRouter, Query
from sqlalchemy import func, select

from app.api.deps import AUTH_RESPONSES, AuditorUser, ChainDep, CurrentUser, DbSession, VoterUser
from app.core.config import settings
from app.core.errors import ErrorCode, not_found
from app.models import ChainEvent, Election
from app.schemas.audit import ChainEventOut, ChainEventPage, ElectionResultsOut
from app.schemas.catalog import (
    ElectionDetailOut,
    ElectionStatusOut,
    ElectionSummaryOut,
    JurisdictionOut,
    ParticipationOut,
)
from app.schemas.common import ErrorResponse
from app.services import election_service, results_service

router = APIRouter(tags=["Catalogo electoral y resultados"])

_PUBLIC_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    404: {"model": ErrorResponse, "description": "Recurso no encontrado"},
}


@router.get(
    "/jurisdictions",
    response_model=list[JurisdictionOut],
    summary="Listar jurisdicciones demo",
    responses=_PUBLIC_ERRORS,
)
async def list_jurisdictions(user: CurrentUser, session: DbSession) -> list[JurisdictionOut]:
    return [
        JurisdictionOut.model_validate(item) for item in await election_service.list_jurisdictions(session)
    ]


@router.get(
    "/elections",
    response_model=list[ElectionSummaryOut],
    summary="Listar elecciones (metadata + ultimo estado on-chain cacheado)",
    responses=_PUBLIC_ERRORS,
)
async def list_elections(user: CurrentUser, session: DbSession) -> list[ElectionSummaryOut]:
    return [
        ElectionSummaryOut.model_validate(item) for item in await election_service.list_elections(session)
    ]


@router.get(
    "/elections/{election_id}",
    response_model=ElectionDetailOut,
    summary="Detalle de eleccion con cedulas, listas y candidatos",
    responses=_PUBLIC_ERRORS,
)
async def get_election(election_id: str, user: CurrentUser, session: DbSession) -> ElectionDetailOut:
    election = await election_service.load_election_detail(session, election_id)
    return election_service.serialize_election_detail(election)


@router.get(
    "/elections/{election_id}/status",
    response_model=ElectionStatusOut,
    summary="Estado de la eleccion (en vivo desde el contrato; cache solo si el RPC falla)",
    responses={
        **_PUBLIC_ERRORS,
        409: {"model": ErrorResponse, "description": "Eleccion no registrada en cadena"},
        503: {"model": ErrorResponse, "description": "Cadena no configurada o no disponible"},
    },
)
async def get_election_status(
    election_id: str, user: CurrentUser, session: DbSession, chain: ChainDep
) -> ElectionStatusOut:
    election = await election_service.load_election_detail(session, election_id)
    return await results_service.get_live_status(session, election, chain)


@router.get(
    "/elections/{election_id}/results",
    response_model=ElectionResultsOut,
    summary="Resultados oficiales leidos en vivo del Smart Contract",
    description=(
        "Cada total se obtiene con eth_call al contrato configurado. PostgreSQL no "
        "almacena votos ni conteos. Si la cadena no responde se devuelve 503 (sin fallback local)."
    ),
    responses={
        **_PUBLIC_ERRORS,
        409: {"model": ErrorResponse, "description": "Eleccion no registrada en cadena"},
        503: {"model": ErrorResponse, "description": "Cadena no configurada o no disponible"},
    },
)
async def get_election_results(
    election_id: str, user: CurrentUser, session: DbSession, chain: ChainDep
) -> ElectionResultsOut:
    election = await election_service.load_election_detail(session, election_id)
    return await results_service.get_results(session, election, chain)


@router.get(
    "/elections/{election_id}/audit/events",
    response_model=ChainEventPage,
    summary="Proyeccion local NO autoritativa de eventos on-chain (auditoria)",
    description=(
        "Evidencia indexada con txHash + logIndex + blockNumber, sin unirla a datos "
        "personales. Para VoteCast solo expone IDs publicos de cadena (eleccion, "
        "cedula y opcion); descarta voterId y wallet. No es fuente de resultados."
    ),
    responses=_PUBLIC_ERRORS,
)
async def list_election_events(
    election_id: str,
    user: AuditorUser,
    session: DbSession,
    event_name: str | None = Query(default=None, max_length=80),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> ChainEventPage:
    election = await session.get(Election, election_id)
    if election is None:
        raise not_found(ErrorCode.ELECTION_NOT_FOUND, "Eleccion no encontrada")
    conditions = [
        ChainEvent.election_chain_id == election.chain_election_id,
        ChainEvent.chain_id == (election.chain_id or settings.chain_id),
    ]
    existing_contract = election.contract_address
    if existing_contract:
        conditions.append(ChainEvent.contract_address == existing_contract.lower())
    if event_name:
        conditions.append(ChainEvent.event_name == event_name)
    total = await session.scalar(select(func.count()).select_from(ChainEvent).where(*conditions))
    rows = (
        await session.execute(
            select(ChainEvent)
            .where(*conditions)
            .order_by(ChainEvent.block_number.desc(), ChainEvent.log_index.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return ChainEventPage(
        items=[ChainEventOut.model_validate(item) for item in rows],
        total=int(total or 0),
        limit=limit,
        offset=offset,
    )


@router.get(
    "/me/elections/{election_id}/participation",
    response_model=ParticipationOut,
    summary="Panel del votante: padron, credencial, billetera y cedulas aplicables",
    description=(
        "Solo metadatos y estados de elegibilidad. No existe ningun campo de seleccion "
        "de voto porque el backend no la recibe ni la almacena."
    ),
    responses={
        **_PUBLIC_ERRORS,
        403: {"model": ErrorResponse, "description": "Requiere rol VOTANTE"},
    },
)
async def my_participation(election_id: str, user: VoterUser, session: DbSession) -> ParticipationOut:
    return await election_service.get_participation(session, user=user, election_id=election_id)
