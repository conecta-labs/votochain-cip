"""Preparacion, adjuncion de txHash, verificacion y reintento de operaciones on-chain.

Adaptado al ABI final v1.0.0 del Carril 3 (`contracts/exports/abi/VotoChainElection.json`):
  - createElection / createBallot / addOption / registerVoter
  - issueCredential / revokeCredential (rol CREDENTIAL_ISSUER)
  - openElection / closeElection (rol ADMIN_ELECTORAL)
  - vistas: getElectionState, getOptionVotes, getBallotBlankVotes, getBallotTotalVotes, hasRole

El backend NO firma transacciones: construye el calldata y devuelve `call` para que la cuenta
autorizada (ADMIN_ELECTORAL_ROLE o CREDENTIAL_ISSUER_ROLE segun la operacion) lo envie con
MetaMask (EIP-1193) u otro firmante permitido. El txHash se adjunta despues y solo entonces se
verifica recibo, evento, chainId, contrato y rol del emisor.
"""

import hashlib
import json
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.chain.client import ChainClient
from app.chain.errors import ChainError, chain_error_to_api
from app.core.chain_ids import BALLOT_SCOPE_TO_UINT8, bytes32_from_public_id
from app.core.config import settings
from app.core.errors import (
    ErrorCode,
    conflict,
    not_found,
    service_unavailable,
    unprocessable,
)
from app.core.ids import new_id
from app.core.time import utcnow
from app.models import (
    Ballot,
    ChainOperation,
    Colegiado,
    Election,
    ElectionStatus,
    ElectoralList,
    EligibilityStatus,
    OperationStatus,
    OperationType,
    RollEntry,
    User,
)
from app.schemas.operations import (
    CallDescriptorOut,
    OperationCreateRequest,
    OperationOut,
)
from app.services.audit_service import record_audit
from app.services.election_service import jurisdiction_chain_id_for_code, load_election_detail
from app.services.sync_service import verify_operation
from app.services.wallet_service import get_active_link

# Campos permitidos/requeridos por tipo de operacion en OperationCreateRequest
_ALLOWED_FIELDS: dict[str, set[str]] = {
    OperationType.REGISTRAR_ELECCION.value: set(),
    OperationType.REGISTRAR_CEDULA.value: {"ballot_id"},
    OperationType.REGISTRAR_LISTA.value: {"list_id", "ballot_id"},
    OperationType.HABILITAR_PARTICIPANTE.value: {"participant_id"},
    OperationType.EMITIR_CREDENCIAL.value: {"participant_id"},
    OperationType.REVOCAR_CREDENCIAL.value: {"participant_id", "reason"},
    OperationType.ABRIR_ELECCION.value: set(),
    OperationType.CERRAR_ELECCION.value: set(),
}
_REQUIRED_FIELDS: dict[str, set[str]] = {
    OperationType.REGISTRAR_ELECCION.value: set(),
    OperationType.REGISTRAR_CEDULA.value: {"ballot_id"},
    OperationType.REGISTRAR_LISTA.value: {"list_id"},
    OperationType.HABILITAR_PARTICIPANTE.value: {"participant_id"},
    OperationType.EMITIR_CREDENCIAL.value: {"participant_id"},
    OperationType.REVOCAR_CREDENCIAL.value: {"participant_id"},
    OperationType.ABRIR_ELECCION.value: set(),
    OperationType.CERRAR_ELECCION.value: set(),
}
# Operaciones que el contrato solo permite en estado Preparacion
_PREPARACION_OPS = {
    OperationType.REGISTRAR_CEDULA.value,
    OperationType.REGISTRAR_LISTA.value,
    OperationType.HABILITAR_PARTICIPANTE.value,
    OperationType.EMITIR_CREDENCIAL.value,
}
# Operaciones firmadas por CREDENTIAL_ISSUER_ROLE (el resto por ADMIN_ELECTORAL_ROLE)
_ISSUER_OPS = {
    OperationType.EMITIR_CREDENCIAL.value,
    OperationType.REVOCAR_CREDENCIAL.value,
}


def _role_for_operation(op_type: str) -> tuple[str, str]:
    if op_type in _ISSUER_OPS:
        return settings.chain_credential_issuer_role, "CREDENTIAL_ISSUER"
    return settings.chain_admin_role, "ADMIN_ELECTORAL"


def _request_hash(data: OperationCreateRequest) -> str:
    canonical = json.dumps(
        {
            "operation_type": data.operation_type.value,
            "ballot_id": data.ballot_id,
            "list_id": data.list_id,
            "participant_id": data.participant_id,
            "reason": data.reason,
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _operation_out(operation: ChainOperation, *, replay: bool = False) -> OperationOut:
    out = OperationOut.model_validate(operation)
    call: CallDescriptorOut | None = None
    if operation.call_data and operation.call_function:
        payload = operation.payload or {}
        call = CallDescriptorOut(
            chain_id=operation.chain_id,
            contract_address=operation.contract_address,
            function=operation.call_function,
            signature=payload.get("call_signature") or operation.call_function,
            args=list(operation.call_args or []),
            data=operation.call_data,
        )
    return out.model_copy(update={"call": call, "idempotent_replay": replay})


def _validate_target_fields(data: OperationCreateRequest) -> None:
    op_type = data.operation_type.value
    provided = {
        "ballot_id": data.ballot_id,
        "list_id": data.list_id,
        "participant_id": data.participant_id,
        "reason": data.reason,
    }
    non_null = {key for key, value in provided.items() if value is not None}
    missing = _REQUIRED_FIELDS[op_type] - non_null
    if missing:
        raise unprocessable(
            ErrorCode.OPERATION_TARGET_INVALID,
            f"Faltan campos requeridos para {op_type}: {sorted(missing)}",
            details={"missing": sorted(missing)},
        )
    extra = non_null - _ALLOWED_FIELDS[op_type]
    if extra:
        raise unprocessable(
            ErrorCode.OPERATION_TARGET_INVALID,
            f"Campos no permitidos para {op_type}: {sorted(extra)}",
            details={"unexpected": sorted(extra)},
        )


async def _find_by_key(
    session: AsyncSession, election_id: str, idempotency_key: str
) -> ChainOperation | None:
    return await session.scalar(
        select(ChainOperation).where(
            ChainOperation.election_id == election_id,
            ChainOperation.idempotency_key == idempotency_key,
        )
    )


async def _load_roll(session: AsyncSession, *, election_id: str, participant_id: str) -> RollEntry | None:
    return await session.scalar(
        select(RollEntry).where(
            RollEntry.election_id == election_id,
            RollEntry.participant_id == participant_id,
        )
    )


async def _pending_operations_count(session: AsyncSession, election_id: str) -> int:
    count = await session.scalar(
        select(func.count())
        .select_from(ChainOperation)
        .where(
            ChainOperation.election_id == election_id,
            ChainOperation.status == OperationStatus.PENDING.value,
        )
    )
    return int(count or 0)


async def _assert_open_ready(session: AsyncSession, election: Election) -> None:
    """Pre-validacion de negocio para openElection (el contrato sigue siendo la verdad)."""
    ballots = list(election.ballots)
    without_options = [ballot.id for ballot in ballots if not ballot.lists]
    registered_voters = await session.scalar(
        select(func.count())
        .select_from(RollEntry)
        .where(
            RollEntry.election_id == election.id,
            RollEntry.chain_registered.is_(True),
        )
    )
    problems: dict[str, Any] = {}
    if not ballots:
        problems["ballots"] = 0
    if without_options:
        problems["ballots_without_options"] = without_options
    if not registered_voters:
        problems["registered_voters"] = 0
    if problems:
        raise conflict(
            ErrorCode.ELECTION_NOT_READY,
            "La eleccion aun no cumple los requisitos para abrirse: se requiere al menos una "
            "cedula con opciones y un votante registrado en cadena",
            details=problems,
        )


async def create_operation(
    session: AsyncSession,
    *,
    actor: User,
    election_id: str,
    data: OperationCreateRequest,
    chain: ChainClient,
) -> tuple[OperationOut, bool]:
    election = await session.get(Election, election_id)
    if election is None:
        raise not_found(ErrorCode.ELECTION_NOT_FOUND, "Eleccion no encontrada")
    request_hash = _request_hash(data)
    existing = await _find_by_key(session, election_id, data.idempotency_key)
    if existing is not None:
        if existing.request_hash != request_hash:
            raise conflict(
                ErrorCode.IDEMPOTENCY_KEY_CONFLICT,
                "La idempotency_key ya fue usada con una operacion distinta",
                details={"operation_id": existing.id},
            )
        return _operation_out(existing, replay=True), True

    # Configuracion de cadena obligatoria para preparar una operacion real
    try:
        await chain.eth_chain_id()
    except ChainError as exc:
        raise chain_error_to_api(exc) from exc
    if not settings.chain_configured or not chain.configured:
        raise service_unavailable(
            ErrorCode.CHAIN_NOT_CONFIGURED,
            "La integracion on-chain no esta configurada (CHAIN_RPC_URL/CHAIN_ID/CONTRACT_ADDRESS)",
        )
    if election.contract_address is None:
        election.chain_id = settings.chain_id
        election.contract_address = settings.contract_address
    if (
        election.chain_id != settings.chain_id
        or election.contract_address.lower() != settings.contract_address.lower()
    ):
        raise service_unavailable(
            ErrorCode.CHAIN_CONFIGURATION_ERROR,
            "La eleccion fue creada para otra red/contrato distinto al configurado actualmente",
        )

    _validate_target_fields(data)
    op_type = data.operation_type.value
    now = utcnow()
    role_bytes32, role_name = _role_for_operation(op_type)
    payload: dict[str, Any] = {
        "call_signature": None,
        "required_role": role_bytes32,
        "required_role_name": role_name,
    }
    target_type: str
    target_id: str
    function_name: str
    call_args: list[Any]
    roll: RollEntry | None = None

    live_status: str | None = None
    if op_type != OperationType.REGISTRAR_ELECCION.value:
        if not election.chain_registered:
            raise conflict(
                ErrorCode.ELECTION_NOT_REGISTERED,
                "La eleccion aun no esta registrada en cadena",
            )
        try:
            live_status = await chain.get_election_status(election.chain_election_id)
        except ChainError as exc:
            raise chain_error_to_api(exc) from exc
        election.chain_status = live_status
        election.chain_status_synced_at = now

    # ------------------------------------------------------------------
    # Reglas de estado / objetivo por tipo de operacion (ABI final v1.0.0)
    # ------------------------------------------------------------------
    if op_type == OperationType.REGISTRAR_ELECCION.value:
        if election.chain_registered:
            raise conflict(ErrorCode.ELECTION_ALREADY_REGISTERED, "La eleccion ya esta registrada en cadena")
        if election.chain_status in (ElectionStatus.ABIERTA, ElectionStatus.CERRADA):
            raise conflict(
                ErrorCode.ELECTION_LOCKED,
                "La eleccion no admite registro en su estado actual",
                details={"chain_status": election.chain_status},
            )
        payload.update({"election_chain_id": election.chain_election_id, "nombre": election.name})
        function_name = "createElection"
        call_args = [election.chain_election_id, election.name]
        target_type, target_id = "election", election.id
    else:
        assert live_status is not None
        if op_type in _PREPARACION_OPS and live_status != ElectionStatus.PREPARACION.value:
            raise conflict(
                ErrorCode.ELECTION_LOCKED,
                "La eleccion ya no esta en Preparacion; esta operacion esta bloqueada",
                details={"chain_status": live_status, "operation_type": op_type},
            )
        if op_type == OperationType.REVOCAR_CREDENCIAL.value and live_status not in (
            ElectionStatus.PREPARACION.value,
            ElectionStatus.ABIERTA.value,
        ):
            raise conflict(
                ErrorCode.ELECTION_LOCKED,
                "La eleccion esta cerrada; no se pueden revocar credenciales",
                details={"chain_status": live_status, "operation_type": op_type},
            )

    if op_type == OperationType.ABRIR_ELECCION.value:
        assert live_status is not None
        if live_status == ElectionStatus.ABIERTA.value:
            raise conflict(ErrorCode.ELECTION_ALREADY_OPEN, "La eleccion ya esta abierta")
        if live_status != ElectionStatus.PREPARACION.value:
            raise conflict(
                ErrorCode.ELECTION_LOCKED,
                "Solo se puede abrir una eleccion en Preparacion",
                details={"chain_status": live_status},
            )
        pending = await _pending_operations_count(session, election.id)
        if pending:
            raise conflict(
                ErrorCode.PENDING_OPERATIONS_EXIST,
                "Existen operaciones pendientes; confirmelas o espere su resultado antes de abrir",
                details={"pending_count": pending},
            )
        await _assert_open_ready(session, await load_election_detail(session, election.id))
        payload.update({"election_chain_id": election.chain_election_id})
        function_name = "openElection"
        call_args = [election.chain_election_id]
        target_type, target_id = "election", election.id

    elif op_type == OperationType.CERRAR_ELECCION.value:
        assert live_status is not None
        if live_status == ElectionStatus.CERRADA.value:
            raise conflict(ErrorCode.ELECTION_ALREADY_CLOSED, "La eleccion ya esta cerrada")
        if live_status != ElectionStatus.ABIERTA.value:
            raise conflict(
                ErrorCode.ELECTION_NOT_OPEN,
                "Solo se puede cerrar una eleccion abierta",
                details={"chain_status": live_status},
            )
        payload.update({"election_chain_id": election.chain_election_id})
        function_name = "closeElection"
        call_args = [election.chain_election_id]
        target_type, target_id = "election", election.id

    elif op_type == OperationType.REGISTRAR_CEDULA.value:
        ballot = await session.get(Ballot, data.ballot_id)
        if ballot is None or ballot.election_id != election.id:
            raise not_found(ErrorCode.BALLOT_NOT_FOUND, "Cedula no encontrada en la eleccion")
        if ballot.chain_registered:
            raise conflict(ErrorCode.BALLOT_ALREADY_REGISTERED, "La cedula ya esta registrada en cadena")
        payload.update(
            {
                "ballot_id": ballot.id,
                "ballot_chain_id": ballot.chain_ballot_id,
                "election_chain_id": election.chain_election_id,
                "jurisdiction_chain_id": ballot.jurisdiction_chain_id,
            }
        )
        function_name = "createBallot"
        call_args = [
            election.chain_election_id,
            ballot.chain_ballot_id,
            ballot.title,
            BALLOT_SCOPE_TO_UINT8[ballot.scope],
            ballot.jurisdiction_chain_id,
        ]
        target_type, target_id = "ballot", ballot.id

    elif op_type == OperationType.REGISTRAR_LISTA.value:
        electoral_list = await session.get(ElectoralList, data.list_id)
        if electoral_list is None or electoral_list.election_id != election.id:
            raise not_found(ErrorCode.LIST_NOT_FOUND, "Lista no encontrada en la eleccion")
        if electoral_list.chain_registered:
            raise conflict(ErrorCode.LIST_ALREADY_REGISTERED, "La lista ya esta registrada en cadena")
        if data.ballot_id is not None and data.ballot_id != electoral_list.ballot_id:
            raise unprocessable(
                ErrorCode.OPERATION_TARGET_INVALID,
                "ballot_id no corresponde a la cedula de la lista indicada",
            )
        ballot = await session.get(Ballot, electoral_list.ballot_id)
        assert ballot is not None
        payload.update(
            {
                "ballot_id": ballot.id,
                "ballot_chain_id": ballot.chain_ballot_id,
                "list_id": electoral_list.id,
                "list_chain_id": electoral_list.chain_list_id,
                "election_chain_id": election.chain_election_id,
            }
        )
        function_name = "addOption"
        call_args = [
            election.chain_election_id,
            ballot.chain_ballot_id,
            electoral_list.chain_list_id,
            electoral_list.name,
        ]
        target_type, target_id = "list", electoral_list.id

    elif op_type in (
        OperationType.EMITIR_CREDENCIAL.value,
        OperationType.REVOCAR_CREDENCIAL.value,
    ):
        roll = await _load_roll(session, election_id=election.id, participant_id=data.participant_id)
        if roll is None:
            raise not_found(
                ErrorCode.ROLL_ENTRY_NOT_FOUND,
                "El participante no esta en el padron de la eleccion",
            )
        participant_chain_id = bytes32_from_public_id(roll.participant_id)
        if op_type == OperationType.EMITIR_CREDENCIAL.value:
            if roll.credential_status == "EMITIDA":
                raise conflict(
                    ErrorCode.CREDENTIAL_ALREADY_ISSUED,
                    "El participante ya tiene credencial emitida",
                )
            if roll.credential_status not in ("NO_EMITIDA", "REVOCADA"):
                raise conflict(
                    ErrorCode.CREDENTIAL_NOT_ISSUABLE,
                    "El participante tiene una operacion de credencial pendiente",
                    details={"credential_status": roll.credential_status},
                )
            if not roll.chain_registered:
                raise conflict(
                    ErrorCode.CREDENTIAL_NOT_ISSUABLE,
                    "El votante debe estar registrado en el padron on-chain (registerVoter) "
                    "antes de emitir su credencial",
                    details={"chain_registered": False},
                )
            colegiado = await session.get(Colegiado, roll.participant_id)
            assert colegiado is not None
            link = await get_active_link(session, colegiado.user_id)
            if link is None:
                raise conflict(
                    ErrorCode.WALLET_REQUIRED,
                    "El participante debe vincular una billetera antes de emitir su credencial",
                )
            payload.update(
                {
                    "roll_entry_id": roll.id,
                    "participant_id": roll.participant_id,
                    "participant_chain_id": participant_chain_id,
                    "election_chain_id": election.chain_election_id,
                    "wallet": link.address.lower(),
                    "previous_credential_status": roll.credential_status,
                }
            )
            function_name = "issueCredential"
            call_args = [election.chain_election_id, participant_chain_id, link.address]
        else:
            if roll.credential_status == "REVOCADA":
                raise conflict(ErrorCode.CREDENTIAL_NOT_ISSUED, "La credencial ya fue revocada")
            if roll.credential_status != "EMITIDA":
                raise conflict(
                    ErrorCode.CREDENTIAL_NOT_ISSUED,
                    "La credencial no esta emitida y activa para revocar",
                    details={"credential_status": roll.credential_status},
                )
            payload.update(
                {
                    "roll_entry_id": roll.id,
                    "participant_id": roll.participant_id,
                    "participant_chain_id": participant_chain_id,
                    "election_chain_id": election.chain_election_id,
                    "wallet": roll.credential_wallet,
                    "previous_credential_status": roll.credential_status,
                    "reason": data.reason,
                }
            )
            function_name = "revokeCredential"
            call_args = [election.chain_election_id, participant_chain_id]
        target_type, target_id = "roll_entry", roll.id

    elif op_type == OperationType.HABILITAR_PARTICIPANTE.value:
        roll = await _load_roll(session, election_id=election.id, participant_id=data.participant_id)
        if roll is None:
            raise not_found(
                ErrorCode.ROLL_ENTRY_NOT_FOUND,
                "El participante no esta en el padron de la eleccion",
            )
        if roll.chain_registered or any(
            item.status in (EligibilityStatus.HABILITADA.value, EligibilityStatus.PENDIENTE.value)
            for item in roll.eligibilities
        ):
            raise conflict(
                ErrorCode.ELIGIBILITY_ALREADY_ENABLED,
                "El participante ya esta registrado en el padron on-chain o tiene una operacion pendiente",
            )
        colegiado = await session.get(Colegiado, roll.participant_id)
        assert colegiado is not None
        department_chain_id = await jurisdiction_chain_id_for_code(session, colegiado.department_code)
        chapter_chain_id = await jurisdiction_chain_id_for_code(session, colegiado.chapter_code)
        participant_chain_id = bytes32_from_public_id(roll.participant_id)
        payload.update(
            {
                "roll_entry_id": roll.id,
                "participant_id": roll.participant_id,
                "participant_chain_id": participant_chain_id,
                "election_chain_id": election.chain_election_id,
                "department_chain_id": department_chain_id,
                "chapter_chain_id": chapter_chain_id,
                "previous_eligibility_statuses": [
                    {"eligibility_id": item.id, "status": item.status} for item in roll.eligibilities
                ],
            }
        )
        function_name = "registerVoter"
        call_args = [
            election.chain_election_id,
            participant_chain_id,
            department_chain_id,
            chapter_chain_id,
        ]
        target_type, target_id = "roll_entry", roll.id

    elif op_type != OperationType.REGISTRAR_ELECCION.value:  # pragma: no cover - Pydantic cierra el enum
        raise unprocessable(ErrorCode.OPERATION_TARGET_INVALID, f"Operacion no soportada: {op_type}")

    # Duplicado pendiente del mismo tipo/objetivo
    pending_duplicate = await session.scalar(
        select(ChainOperation.id)
        .where(
            ChainOperation.election_id == election.id,
            ChainOperation.operation_type == op_type,
            ChainOperation.target_id == target_id,
            ChainOperation.status == OperationStatus.PENDING.value,
        )
        .limit(1)
    )
    if pending_duplicate is not None:
        raise conflict(
            ErrorCode.OPERATION_ALREADY_EXISTS,
            "Ya existe una operacion pendiente del mismo tipo para el mismo objetivo",
            details={"operation_id": pending_duplicate},
        )

    try:
        signature = chain.function_signature(function_name)
        call_data = chain.encode_function(function_name, call_args)
    except ChainError as exc:
        raise chain_error_to_api(exc) from exc
    except (KeyError, ValueError) as exc:
        raise service_unavailable(
            ErrorCode.CHAIN_CONFIGURATION_ERROR,
            f"No se pudo codificar la llamada {function_name}: {exc}",
        ) from exc
    payload["call_signature"] = signature

    operation = ChainOperation(
        id=new_id(),
        election_id=election.id,
        operation_type=op_type,
        target_type=target_type,
        target_id=target_id,
        idempotency_key=data.idempotency_key,
        request_hash=request_hash,
        payload=payload,
        status=OperationStatus.PENDING.value,
        chain_id=election.chain_id,
        contract_address=election.contract_address,
        call_function=function_name,
        call_args=call_args,
        call_data=call_data,
        required_confirmations=settings.chain_required_confirmations,
        max_attempts=settings.chain_max_attempts,
        created_by=actor.id,
    )
    session.add(operation)

    # Proyeccion local en estado PENDIENTE (nunca confirmada antes del recibo)
    if op_type == OperationType.HABILITAR_PARTICIPANTE.value and roll is not None:
        for item in roll.eligibilities:
            item.status = EligibilityStatus.PENDIENTE.value
    elif op_type == OperationType.EMITIR_CREDENCIAL.value and roll is not None:
        roll.credential_status = "PENDIENTE"
    elif op_type == OperationType.REVOCAR_CREDENCIAL.value and roll is not None:
        roll.credential_status = "REVOCACION_PENDIENTE"

    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        replay = await _find_by_key(session, election_id, data.idempotency_key)
        if replay is not None and replay.request_hash == request_hash:
            return _operation_out(replay, replay=True), True
        raise conflict(
            ErrorCode.IDEMPOTENCY_KEY_CONFLICT,
            "La idempotency_key ya fue usada con una operacion distinta",
        ) from exc

    record_audit(
        session,
        action="OPERATION_CREATED",
        entity_type="chain_operation",
        entity_id=operation.id,
        election_id=election.id,
        actor=actor,
        details={
            "operation_type": op_type,
            "target_type": target_type,
            "target_id": target_id,
            "idempotency_key": data.idempotency_key,
            "required_role": role_name,
        },
    )
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        replay = await _find_by_key(session, election_id, data.idempotency_key)
        if replay is not None and replay.request_hash == request_hash:
            return _operation_out(replay, replay=True), True
        raise conflict(
            ErrorCode.OPERATION_ALREADY_EXISTS,
            "Conflicto al crear la operacion; reintente o consulte operaciones pendientes",
        ) from exc
    return _operation_out(operation), False


async def attach_transaction(
    session: AsyncSession,
    *,
    actor: User,
    operation_id: str,
    tx_hash: str,
    chain: ChainClient,
) -> OperationOut:
    operation = await session.get(ChainOperation, operation_id)
    if operation is None:
        raise not_found(ErrorCode.OPERATION_NOT_FOUND, "Operacion no encontrada")
    normalized = tx_hash.lower()
    if operation.status != OperationStatus.PENDING.value:
        if operation.tx_hash == normalized:
            return _operation_out(operation)
        raise conflict(
            ErrorCode.OPERATION_ALREADY_FINAL,
            "La operacion ya es definitiva y no admite otro txHash",
            details={"status": operation.status},
        )
    if operation.tx_hash is not None:
        if operation.tx_hash == normalized:
            return _operation_out(operation)
        raise conflict(
            ErrorCode.OPERATION_TX_ALREADY_SET,
            "La operacion ya tiene otro txHash adjunto",
        )
    other = await session.scalar(
        select(ChainOperation.id).where(
            ChainOperation.tx_hash == normalized, ChainOperation.id != operation.id
        )
    )
    if other is not None:
        raise conflict(
            ErrorCode.OPERATION_TX_ALREADY_USED,
            "El txHash ya esta asociado a otra operacion",
            details={"operation_id": other},
        )
    now = utcnow()
    operation.tx_hash = normalized
    operation.submitted_at = now
    operation.next_retry_at = now
    operation.last_error_code = None
    operation.last_error = None
    record_audit(
        session,
        action="OPERATION_TX_ATTACHED",
        entity_type="chain_operation",
        entity_id=operation.id,
        election_id=operation.election_id,
        actor=actor,
        details={"operation_type": operation.operation_type, "tx_hash": normalized},
    )
    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise conflict(
            ErrorCode.OPERATION_TX_ALREADY_USED, "El txHash ya esta asociado a otra operacion"
        ) from exc

    await verify_operation(session, operation, chain)
    await session.commit()
    return _operation_out(operation)


async def verify_operation_now(
    session: AsyncSession, *, actor: User, operation_id: str, chain: ChainClient
) -> OperationOut:
    operation = await session.get(ChainOperation, operation_id)
    if operation is None:
        raise not_found(ErrorCode.OPERATION_NOT_FOUND, "Operacion no encontrada")
    if operation.status != OperationStatus.PENDING.value:
        return _operation_out(operation)
    if not operation.tx_hash:
        raise conflict(
            ErrorCode.OPERATION_WITHOUT_TX,
            "La operacion aun no tiene txHash; envie la transaccion y adjunte el hash",
        )
    await verify_operation(session, operation, chain)
    await session.commit()
    return _operation_out(operation)


async def retry_operation(
    session: AsyncSession, *, actor: User, operation_id: str, chain: ChainClient
) -> OperationOut:
    operation = await session.get(ChainOperation, operation_id)
    if operation is None:
        raise not_found(ErrorCode.OPERATION_NOT_FOUND, "Operacion no encontrada")
    if operation.status != OperationStatus.FAILED.value:
        raise conflict(
            ErrorCode.OPERATION_NOT_RETRIABLE,
            "Solo se reintentan operaciones en estado failed",
            details={"status": operation.status},
        )
    operation.status = OperationStatus.PENDING.value
    operation.attempts = 0
    operation.confirmations = 0
    operation.next_retry_at = utcnow()
    operation.failed_at = None
    operation.failure_code = None
    operation.last_error_code = None
    operation.last_error = None
    operation.confirmed_at = None
    record_audit(
        session,
        action="OPERATION_RETRIED",
        entity_type="chain_operation",
        entity_id=operation.id,
        election_id=operation.election_id,
        actor=actor,
        details={"operation_type": operation.operation_type, "tx_hash": operation.tx_hash},
    )
    await session.flush()
    await verify_operation(session, operation, chain)
    await session.commit()
    return _operation_out(operation)


async def get_operation(session: AsyncSession, operation_id: str) -> OperationOut:
    operation = await session.get(ChainOperation, operation_id)
    if operation is None:
        raise not_found(ErrorCode.OPERATION_NOT_FOUND, "Operacion no encontrada")
    return _operation_out(operation)


async def list_operations(
    session: AsyncSession,
    *,
    election_id: str | None = None,
    status: OperationStatus | None = None,
    operation_type: OperationType | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[OperationOut], int]:
    conditions = []
    if election_id is not None:
        conditions.append(ChainOperation.election_id == election_id)
    if status is not None:
        conditions.append(ChainOperation.status == status.value)
    if operation_type is not None:
        conditions.append(ChainOperation.operation_type == operation_type.value)
    total = await session.scalar(select(func.count()).select_from(ChainOperation).where(*conditions))
    rows = (
        await session.execute(
            select(ChainOperation)
            .where(*conditions)
            .order_by(ChainOperation.created_at.desc(), ChainOperation.id.desc())
            .limit(limit)
            .offset(offset)
        )
    ).scalars()
    return [_operation_out(item) for item in rows], int(total or 0)


__all__ = [
    "attach_transaction",
    "create_operation",
    "get_operation",
    "list_operations",
    "retry_operation",
    "verify_operation_now",
]
