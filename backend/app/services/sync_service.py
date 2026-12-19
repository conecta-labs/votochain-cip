"""Verificacion y sincronizacion de operaciones on-chain + proyeccion de auditoria.

Estados de operacion: pending -> confirmed | failed (con reintentos idempotentes).

Una operacion SOLO pasa a `confirmed` cuando se verifica TODO:
  1. chainId del nodo RPC == CHAIN_ID configurado,
  2. recibo existente con status == 1,
  3. `to` == contrato configurado de la operacion,
  4. confirmaciones >= requeridas,
  5. log emitido por el contrato con el evento esperado y los IDs esperados,
  6. `tx.from` tiene el rol electoral autorizado en el contrato (`hasRole`).

La proyeccion local (padron, credencial, estado cacheado, eventos) se actualiza en la
misma transaccion que la confirmacion; si la operacion falla se revierte al estado previo.
"""

from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.chain.abi import DecodedLog
from app.chain.client import ChainClient
from app.chain.errors import ChainError
from app.core.chain_ids import is_zero_bytes32
from app.core.config import settings
from app.core.errors import ErrorCode
from app.core.time import utcnow
from app.models import (
    Ballot,
    ChainEvent,
    ChainIndexState,
    ChainOperation,
    Election,
    ElectoralList,
    Eligibility,
    OperationStatus,
    OperationType,
    RollEntry,
)
from app.services.audit_service import record_audit

# Mapa tipo de operacion -> evento que debe emitir el contrato (ABI final v1.0.0).
OP_EVENT: dict[str, str] = {
    OperationType.REGISTRAR_ELECCION.value: "ElectionCreated",
    OperationType.REGISTRAR_CEDULA.value: "BallotCreated",
    OperationType.REGISTRAR_LISTA.value: "OptionAdded",
    OperationType.HABILITAR_PARTICIPANTE.value: "VoterRegistered",
    OperationType.EMITIR_CREDENCIAL.value: "CredentialIssued",
    OperationType.REVOCAR_CREDENCIAL.value: "CredentialRevoked",
    OperationType.ABRIR_ELECCION.value: "ElectionOpened",
    OperationType.CERRAR_ELECCION.value: "ElectionClosed",
}

# Eventos publicos del contrato que se indexan como proyeccion NO autoritativa.
KNOWN_EVENTS = set(OP_EVENT.values()) | {
    "VoteCast",
    "VoterEnabledChanged",
    "VoterJurisdictionUpdated",
    "WalletReplaced",
}

# Mapeo payload -> nombre de argumento del evento final para verificacion de identidad.
_PAYLOAD_TO_EVENT_ARG: dict[str, str] = {
    "election_chain_id": "electionId",
    "ballot_chain_id": "ballotId",
    "list_chain_id": "optionId",
    "participant_chain_id": "voterId",
    "wallet": "wallet",
    "jurisdiction_chain_id": "jurisdictionId",
    "department_chain_id": "departmentId",
    "chapter_chain_id": "chapterId",
}


class RetryableVerificationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def retry_backoff_seconds(attempts: int) -> int:
    exponent = max(0, min(attempts - 1, 10))
    delay = settings.chain_retry_base_seconds * (2**exponent)
    return int(min(delay, settings.chain_retry_max_seconds))


def _as_int(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    try:
        return int(value, 16) if isinstance(value, str) and value.startswith("0x") else int(value)
    except (TypeError, ValueError):
        return None


def _lower(value: Any) -> str | None:
    if value is None:
        return None
    return str(value).lower()


def _matches(expected: Any, actual: Any) -> bool:
    if isinstance(expected, bool):
        return bool(actual) == expected
    if isinstance(expected, int):
        return _as_int(actual) == expected
    return str(actual).lower() == str(expected).lower()


def expected_event_checks(payload: dict[str, Any]) -> dict[str, Any]:
    checks: dict[str, Any] = {}
    for payload_key, arg_name in _PAYLOAD_TO_EVENT_ARG.items():
        value = payload.get(payload_key)
        if value is not None:
            checks[arg_name] = value
    return checks


def match_expected_event(operation: ChainOperation, decoded: list[DecodedLog]) -> DecodedLog | None:
    expected_name = OP_EVENT.get(operation.operation_type)
    if expected_name is None:
        return None
    checks = expected_event_checks(operation.payload or {})
    for log in decoded:
        if log.name != expected_name:
            continue
        args = log.args or {}
        if all(key in args and _matches(value, args[key]) for key, value in checks.items()):
            return log
    return None


def _jsonable(value: Any) -> Any:
    if isinstance(value, bytes):
        return "0x" + value.hex()
    if isinstance(value, dict):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_jsonable(item) for item in value]
    if isinstance(value, str | int | float | bool) or value is None:
        return value
    return str(value)


def sanitize_event_args(event_name: str, args: dict[str, Any]) -> dict[str, Any]:
    """Minimiza datos en la proyeccion local.

    Para VoteCast solo se conservan IDs publicos de cadena (eleccion, cedula y
    opcion; optionId = bytes32(0) => voto en blanco). Se descartan voterId y cualquier
    dato que permita vincular la seleccion con una identidad/sesion. Nunca se guardan
    nombres, correos, DNI ni wallet para VoteCast.
    """
    if event_name == "VoteCast":
        option_id = _lower(args.get("optionId"))
        return {
            "electionId": _lower(args.get("electionId")),
            "ballotId": _lower(args.get("ballotId")),
            "optionId": option_id,
            "es_blanco": bool(option_id is not None and is_zero_bytes32(option_id)),
        }
    return {str(key): _jsonable(value) for key, value in args.items()}


async def index_events(
    session: AsyncSession,
    *,
    chain_id: int,
    contract_address: str,
    decoded_logs: list[DecodedLog],
    fallback_tx_hash: str | None = None,
    fallback_block_number: int | None = None,
    fallback_block_hash: str | None = None,
) -> int:
    """Inserta eventos en la proyeccion de forma idempotente por (chain_id, tx_hash, log_index)."""
    created = 0
    for log in decoded_logs:
        tx_hash = _lower(log.tx_hash or fallback_tx_hash)
        if not tx_hash:
            continue
        log_index = int(log.log_index)
        exists = await session.scalar(
            select(ChainEvent.id).where(
                ChainEvent.chain_id == chain_id,
                ChainEvent.tx_hash == tx_hash,
                ChainEvent.log_index == log_index,
            )
        )
        if exists is not None:
            continue
        args = log.args or {}
        block_number = log.block_number if log.block_number is not None else fallback_block_number
        block_hash = _lower(log.block_hash or fallback_block_hash)
        session.add(
            ChainEvent(
                chain_id=chain_id,
                contract_address=contract_address.lower(),
                tx_hash=tx_hash,
                log_index=log_index,
                block_number=int(block_number or 0),
                block_hash=block_hash,
                event_name=log.name,
                election_chain_id=_lower(args.get("electionId")),
                ballot_chain_id=_lower(args.get("ballotId")),
                list_chain_id=_lower(args.get("optionId") or args.get("listId")),
                args=sanitize_event_args(log.name, args),
            )
        )
        await session.flush()
        created += 1
    return created


async def revert_projection(session: AsyncSession, operation: ChainOperation) -> None:
    payload = operation.payload or {}
    if operation.operation_type == OperationType.HABILITAR_PARTICIPANTE.value:
        for previous in payload.get("previous_eligibility_statuses") or []:
            eligibility = await session.get(Eligibility, previous.get("eligibility_id"))
            if eligibility is not None:
                eligibility.status = previous.get("status") or "NO_HABILITADA"
    elif operation.operation_type in (
        OperationType.EMITIR_CREDENCIAL.value,
        OperationType.REVOCAR_CREDENCIAL.value,
    ):
        roll = await session.get(RollEntry, payload.get("roll_entry_id"))
        if roll is not None:
            roll.credential_status = payload.get("previous_credential_status") or "NO_EMITIDA"


async def apply_confirmation(
    session: AsyncSession, operation: ChainOperation, event: DecodedLog, now: datetime
) -> None:
    payload = operation.payload or {}
    election = await session.get(Election, operation.election_id)
    op_type = operation.operation_type
    if op_type == OperationType.REGISTRAR_ELECCION.value and election is not None:
        election.chain_registered = True
        election.chain_registered_tx_hash = operation.tx_hash
        election.chain_registered_at = now
        if election.chain_status is None:
            election.chain_status = "Preparacion"
            election.chain_status_synced_at = now
    elif op_type == OperationType.REGISTRAR_CEDULA.value:
        ballot = await session.get(Ballot, payload.get("ballot_id"))
        if ballot is not None:
            ballot.chain_registered = True
            ballot.chain_registered_tx_hash = operation.tx_hash
            ballot.chain_registered_at = now
    elif op_type == OperationType.REGISTRAR_LISTA.value:
        electoral_list = await session.get(ElectoralList, payload.get("list_id"))
        if electoral_list is not None:
            electoral_list.chain_registered = True
            electoral_list.chain_registered_tx_hash = operation.tx_hash
            electoral_list.chain_registered_at = now
    elif op_type == OperationType.HABILITAR_PARTICIPANTE.value:
        roll = await session.get(RollEntry, payload.get("roll_entry_id"))
        if roll is not None:
            roll.chain_registered = True
            roll.chain_registered_tx_hash = operation.tx_hash
            roll.chain_registered_at = now
            eligibilities = (
                await session.execute(select(Eligibility).where(Eligibility.roll_entry_id == roll.id))
            ).scalars()
            for eligibility in eligibilities:
                eligibility.status = "HABILITADA"
                eligibility.enabled_tx_hash = operation.tx_hash
                eligibility.enabled_wallet = None
                eligibility.enabled_at = now
    elif op_type == OperationType.EMITIR_CREDENCIAL.value:
        roll = await session.get(RollEntry, payload.get("roll_entry_id"))
        if roll is not None:
            token_id = (event.args or {}).get("tokenId")
            roll.credential_status = "EMITIDA"
            roll.credential_token_id = (
                str(token_id) if token_id is not None else payload.get("participant_chain_id")
            )
            roll.credential_wallet = _lower((event.args or {}).get("wallet") or payload.get("wallet"))
            roll.credential_tx_hash = operation.tx_hash
            roll.credential_issued_at = now
            roll.credential_revoked_tx_hash = None
            roll.credential_revoked_at = None
    elif op_type == OperationType.REVOCAR_CREDENCIAL.value:
        roll = await session.get(RollEntry, payload.get("roll_entry_id"))
        if roll is not None:
            roll.credential_status = "REVOCADA"
            roll.credential_revoked_tx_hash = operation.tx_hash
            roll.credential_revoked_at = now
    elif op_type == OperationType.ABRIR_ELECCION.value and election is not None:
        election.chain_status = "Abierta"
        election.chain_status_synced_at = now
    elif op_type == OperationType.CERRAR_ELECCION.value and election is not None:
        election.chain_status = "Cerrada"
        election.chain_status_synced_at = now


async def _mark_failed(
    session: AsyncSession,
    operation: ChainOperation,
    code: str,
    message: str,
    now: datetime,
    *,
    tx_from: str | None = None,
    block_number: int | None = None,
) -> None:
    operation.status = OperationStatus.FAILED.value
    operation.failure_code = code
    operation.last_error_code = code
    operation.last_error = message
    operation.failed_at = now
    operation.next_retry_at = None
    if tx_from:
        operation.tx_from = tx_from
    if block_number is not None:
        operation.block_number = block_number
    await revert_projection(session, operation)
    record_audit(
        session,
        action="OPERATION_FAILED",
        entity_type="chain_operation",
        entity_id=operation.id,
        election_id=operation.election_id,
        actor_role="SYSTEM",
        details={
            "operation_type": operation.operation_type,
            "failure_code": code,
            "tx_hash": operation.tx_hash,
            "attempts": operation.attempts,
        },
    )


async def _mark_retry_or_fail(
    session: AsyncSession, operation: ChainOperation, code: str, message: str, now: datetime
) -> None:
    operation.last_error_code = code
    operation.last_error = message
    if operation.attempts >= operation.max_attempts:
        await _mark_failed(
            session,
            operation,
            code,
            f"Reintentos agotados ({operation.attempts}/{operation.max_attempts}): {message}",
            now,
        )
    else:
        operation.next_retry_at = now + timedelta(seconds=retry_backoff_seconds(operation.attempts))


async def verify_operation(
    session: AsyncSession, operation: ChainOperation, chain: ChainClient
) -> ChainOperation:
    """Verifica una operacion pendiente. Idempotente: si ya es final no hace nada."""
    if operation.status != OperationStatus.PENDING.value:
        return operation
    now = utcnow()
    operation.verified_at = now
    if not operation.tx_hash:
        operation.last_error_code = ErrorCode.OPERATION_WITHOUT_TX
        operation.last_error = "La operacion aun no tiene txHash adjunto"
        return operation

    operation.attempts += 1
    try:
        await chain.eth_chain_id()
        receipt = await chain.get_transaction_receipt(operation.tx_hash)
        if receipt is None:
            raise RetryableVerificationError("TX_NOT_FOUND", "La transaccion aun no tiene recibo on-chain")
        receipt_tx_hash = _lower(receipt.get("transactionHash"))
        if receipt_tx_hash and receipt_tx_hash != operation.tx_hash.lower():
            await _mark_failed(
                session,
                operation,
                "TX_HASH_MISMATCH",
                "El recibo devuelto por el RPC no corresponde al txHash de la operacion",
                now,
            )
            return operation
        block_number = _as_int(receipt.get("blockNumber"))
        if block_number is None:
            raise RetryableVerificationError("TX_NOT_FOUND", "El recibo no incluye blockNumber")
        latest_block = await chain.block_number()
        confirmations = max(0, latest_block - block_number + 1)
        operation.confirmations = confirmations

        receipt_status = _as_int(receipt.get("status"))
        tx_from = _lower(receipt.get("from"))
        to_address = _lower(receipt.get("to")) or ""
        if receipt_status != 1:
            await _mark_failed(
                session,
                operation,
                "TX_REVERTED",
                "La transaccion fue revertida on-chain (status = 0)",
                now,
                tx_from=tx_from,
                block_number=block_number,
            )
            return operation
        if to_address != operation.contract_address.lower():
            await _mark_failed(
                session,
                operation,
                "TX_TARGET_MISMATCH",
                "La transaccion no fue enviada al contrato electoral configurado",
                now,
                tx_from=tx_from,
                block_number=block_number,
            )
            return operation
        if confirmations < operation.required_confirmations:
            raise RetryableVerificationError(
                "AWAITING_CONFIRMATIONS",
                f"Se requieren {operation.required_confirmations} confirmaciones y hay {confirmations}",
            )

        decoded = chain.decode_logs(receipt.get("logs") or [])
        matched = match_expected_event(operation, decoded)
        if matched is None:
            await _mark_failed(
                session,
                operation,
                "EVENT_NOT_FOUND",
                f"No se encontro el evento {OP_EVENT.get(operation.operation_type)} "
                "emitido por el contrato con los identificadores esperados",
                now,
                tx_from=tx_from,
                block_number=block_number,
            )
            return operation
        if not tx_from:
            raise RetryableVerificationError("TX_FROM_MISSING", "El recibo no incluye el emisor")
        required_role = (operation.payload or {}).get("required_role") or settings.chain_admin_role
        required_role_name = (operation.payload or {}).get("required_role_name") or "ADMIN_ELECTORAL"
        authorized = await chain.has_role(required_role, tx_from)
        if not authorized:
            await _mark_failed(
                session,
                operation,
                "EMITTER_NOT_AUTHORIZED",
                f"El emisor de la transaccion no tiene el rol {required_role_name} requerido en el contrato",
                now,
                tx_from=tx_from,
                block_number=block_number,
            )
            return operation

        operation.status = OperationStatus.CONFIRMED.value
        operation.tx_from = tx_from
        operation.block_number = block_number
        operation.block_hash = _lower(receipt.get("blockHash"))
        operation.log_index = int(matched.log_index)
        operation.event_name = matched.name
        operation.confirmed_at = now
        operation.next_retry_at = None
        operation.last_error_code = None
        operation.last_error = None
        operation.failure_code = None
        await apply_confirmation(session, operation, matched, now)
        await index_events(
            session,
            chain_id=operation.chain_id,
            contract_address=operation.contract_address,
            decoded_logs=decoded,
            fallback_tx_hash=operation.tx_hash,
            fallback_block_number=block_number,
            fallback_block_hash=_lower(receipt.get("blockHash")),
        )
        record_audit(
            session,
            action="OPERATION_CONFIRMED",
            entity_type="chain_operation",
            entity_id=operation.id,
            election_id=operation.election_id,
            actor_role="SYSTEM",
            details={
                "operation_type": operation.operation_type,
                "tx_hash": operation.tx_hash,
                "block_number": block_number,
                "log_index": matched.log_index,
                "event_name": matched.name,
                "attempts": operation.attempts,
            },
        )
        return operation
    except RetryableVerificationError as exc:
        await _mark_retry_or_fail(session, operation, exc.code, exc.message, now)
        return operation
    except ChainError as exc:
        await _mark_retry_or_fail(session, operation, exc.code, str(exc), now)
        return operation


async def run_pending_verifications(
    session: AsyncSession, chain: ChainClient, *, limit: int = 20, now: datetime | None = None
) -> int:
    current = now or utcnow()
    stmt = (
        select(ChainOperation)
        .where(
            ChainOperation.status == OperationStatus.PENDING.value,
            ChainOperation.tx_hash.is_not(None),
            ChainOperation.attempts < ChainOperation.max_attempts,
            or_(
                ChainOperation.next_retry_at.is_(None),
                ChainOperation.next_retry_at <= current,
            ),
        )
        .order_by(ChainOperation.created_at)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )
    operations = list((await session.execute(stmt)).scalars().all())
    processed = 0
    for operation in operations:
        await verify_operation(session, operation, chain)
        await session.commit()
        processed += 1
    return processed


async def sync_registered_election_statuses(session: AsyncSession, chain: ChainClient) -> int:
    if not chain.configured:
        return 0
    elections = list(
        (await session.execute(select(Election).where(Election.chain_registered.is_(True)))).scalars().all()
    )
    changed = 0
    now = utcnow()
    for election in elections:
        if (
            election.contract_address
            and settings.chain_configured
            and election.contract_address.lower() != settings.contract_address.lower()
        ):
            continue
        try:
            status = await chain.get_election_status(election.chain_election_id)
        except ChainError:
            await session.rollback()
            raise
        if election.chain_status != status:
            changed += 1
        election.chain_status = status
        election.chain_status_synced_at = now
    await session.commit()
    return changed


async def scan_election_events(session: AsyncSession, election: Election, chain: ChainClient) -> int:
    """Escanea logs del contrato hacia la proyeccion local no autoritativa."""
    if not chain.configured:
        raise ChainError("Cadena no configurada", code=ErrorCode.CHAIN_NOT_CONFIGURED)
    if not election.chain_registered:
        return 0
    now = utcnow()
    latest = await chain.block_number()
    safe_block = latest - max(0, settings.chain_required_confirmations - 1)
    if safe_block < 0:
        return 0
    state = await session.scalar(select(ChainIndexState).where(ChainIndexState.election_id == election.id))
    if state is None:
        state = ChainIndexState(election_id=election.id, last_indexed_block=None)
        session.add(state)
        await session.flush()
    from_block = 0 if state.last_indexed_block is None else int(state.last_indexed_block) + 1
    if from_block > safe_block:
        return 0
    raw_logs = await chain.get_logs(from_block, safe_block)
    decoded = chain.decode_logs(raw_logs)
    election_chain_id = election.chain_election_id.lower()
    filtered = [
        log
        for log in decoded
        if log.name in KNOWN_EVENTS and _lower((log.args or {}).get("electionId")) == election_chain_id
    ]
    created = await index_events(
        session,
        chain_id=election.chain_id or settings.chain_id,
        contract_address=election.contract_address or settings.contract_address,
        decoded_logs=filtered,
        fallback_block_number=safe_block,
    )
    state.last_indexed_block = safe_block
    state.updated_at = now
    await session.flush()
    return created
