from fastapi import APIRouter, Response, status

from app.api.deps import AUTH_RESPONSES, AdminUser, ChainDep, DbSession
from app.schemas.admin import (
    BallotCreate,
    BallotUpdate,
    ElectionCreate,
    ElectionUpdate,
    ListCreate,
    ListUpdate,
    RollEntryCreate,
    RollEntryOut,
    RollListView,
)
from app.schemas.catalog import (
    BallotOut,
    ElectionDetailOut,
    ElectoralListOut,
)
from app.schemas.common import ErrorResponse
from app.schemas.operations import OperationCreateRequest, OperationOut
from app.services import election_service, operation_service

router = APIRouter(prefix="/admin", tags=["Administracion: elecciones, cedulas, listas y padron"])

_ADMIN_OP_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    404: {"model": ErrorResponse, "description": "Recurso no encontrado"},
    409: {"model": ErrorResponse, "description": "Conflicto con el estado actual o regla de negocio"},
    422: {"model": ErrorResponse, "description": "Datos invalidos"},
    503: {"model": ErrorResponse, "description": "Cadena no configurada o no disponible"},
}


@router.post(
    "/elections",
    response_model=ElectionDetailOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear eleccion (metadata; el registro on-chain es una operacion aparte)",
    description=(
        "Genera un UUID publico aleatorio y su bytes32 on-chain keccak256(utf8(id)). "
        "El registro en el contrato se realiza con la operacion REGISTRAR_ELECCION."
    ),
    responses=_ADMIN_OP_ERRORS,
)
async def admin_create_election(
    payload: ElectionCreate, user: AdminUser, session: DbSession
) -> ElectionDetailOut:
    election = await election_service.create_election(session, actor=user, data=payload)
    return election_service.serialize_election_detail(election)


@router.patch(
    "/elections/{election_id}",
    response_model=ElectionDetailOut,
    summary="Actualizar metadata de eleccion (bloqueado en Abierta/Cerrada o si el nombre ya esta en cadena)",
    responses=_ADMIN_OP_ERRORS,
)
async def admin_update_election(
    election_id: str, payload: ElectionUpdate, user: AdminUser, session: DbSession
) -> ElectionDetailOut:
    election = await election_service.update_election(
        session, actor=user, election_id=election_id, data=payload
    )
    return election_service.serialize_election_detail(election)


@router.post(
    "/elections/{election_id}/ballots",
    response_model=BallotOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear cedula (CONSEJO_NACIONAL / DEPARTAMENTAL / CAPITULO)",
    responses=_ADMIN_OP_ERRORS,
)
async def admin_create_ballot(
    election_id: str, payload: BallotCreate, user: AdminUser, session: DbSession
) -> BallotOut:
    return await election_service.create_ballot(session, actor=user, election_id=election_id, data=payload)


@router.patch(
    "/ballots/{ballot_id}",
    response_model=BallotOut,
    summary="Actualizar metadata de cedula",
    responses=_ADMIN_OP_ERRORS,
)
async def admin_update_ballot(
    ballot_id: str, payload: BallotUpdate, user: AdminUser, session: DbSession
) -> BallotOut:
    return await election_service.update_ballot(session, actor=user, ballot_id=ballot_id, data=payload)


@router.post(
    "/ballots/{ballot_id}/lists",
    response_model=ElectoralListOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear lista/opcion de una cedula con candidatos ficticios",
    description=(
        "La jurisdiccion depende del ambito de la cedula: NACIONAL no lleva jurisdiction_code; "
        "DEPARTAMENTAL exige un codigo departamental; CAPITULO exige un codigo de capitulo. "
        "El voto en blanco no es una lista: es bytes32(0)."
    ),
    responses=_ADMIN_OP_ERRORS,
)
async def admin_create_list(
    ballot_id: str, payload: ListCreate, user: AdminUser, session: DbSession
) -> ElectoralListOut:
    return await election_service.create_list(session, actor=user, ballot_id=ballot_id, data=payload)


@router.patch(
    "/lists/{list_id}",
    response_model=ElectoralListOut,
    summary="Actualizar metadata de lista",
    responses=_ADMIN_OP_ERRORS,
)
async def admin_update_list(
    list_id: str, payload: ListUpdate, user: AdminUser, session: DbSession
) -> ElectoralListOut:
    return await election_service.update_list(session, actor=user, list_id=list_id, data=payload)


@router.post(
    "/elections/{election_id}/roll",
    response_model=RollEntryOut,
    status_code=status.HTTP_201_CREATED,
    summary="Incluir colegiado en el padron (crea elegibilidad por cedula en NO_HABILITADA)",
    description=(
        "Solo registra la intencion en PostgreSQL. La habilitacion real de cada cedula "
        "requiere una operacion HABILITAR_PARTICIPANTE confirmada on-chain."
    ),
    responses=_ADMIN_OP_ERRORS,
)
async def admin_add_roll_entry(
    election_id: str, payload: RollEntryCreate, user: AdminUser, session: DbSession
) -> RollEntryOut:
    return await election_service.add_roll_entry(
        session, actor=user, election_id=election_id, participant_id=payload.participant_id
    )


@router.get(
    "/elections/{election_id}/roll",
    response_model=RollListView,
    summary="Consultar padron con estado de habilitacion y credencial",
    responses=_ADMIN_OP_ERRORS,
)
async def admin_list_roll(election_id: str, user: AdminUser, session: DbSession) -> RollListView:
    return await election_service.list_roll(session, election_id)


@router.post(
    "/elections/{election_id}/operations",
    response_model=OperationOut,
    status_code=status.HTTP_201_CREATED,
    summary="Preparar operacion on-chain (devuelve calldata para firmar con MetaMask)",
    description=(
        "Crea una operacion `pending` idempotente por `idempotency_key` y devuelve `call` "
        "con funcion, argumentos, firma y calldata ABI. El backend no firma ni custodia claves: "
        "la cuenta ADMIN_ELECTORAL autorizada envia la transaccion y luego adjunta el txHash "
        "en POST /chain-operations/{id}/tx. Si la misma idempotency_key se repite con el mismo "
        "cuerpo se devuelve 200 con la operacion existente (`idempotent_replay=true`)."
    ),
    responses={
        **_ADMIN_OP_ERRORS,
        200: {"model": OperationOut, "description": "Replay idempotente de la operacion existente"},
    },
)
async def admin_create_operation(
    election_id: str,
    payload: OperationCreateRequest,
    response: Response,
    user: AdminUser,
    session: DbSession,
    chain: ChainDep,
) -> OperationOut:
    operation, replay = await operation_service.create_operation(
        session, actor=user, election_id=election_id, data=payload, chain=chain
    )
    response.status_code = status.HTTP_200_OK if replay else status.HTTP_201_CREATED
    return operation
