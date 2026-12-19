"""Vinculacion segura de billetera (personal_sign + desafio de un solo uso).

Reglas:
- Desafio aleatorio, ligado a (usuario autenticado, direccion), TTL corto, un solo uso.
- La firma se valida con recuperacion de direccion (eth-account).
- Una direccion pertenece a una unica identidad para siempre (`wallet_addresses`).
- Reemplazo de billetera bloqueado si:
    a) existe una eleccion en estado Abierta (verificado en cadena; fail-closed si el RPC
       falla), o
    b) el usuario ya tiene habilitacion/credencial en cadena o pendiente (evita doble voto
       por cambio de wallet).
- Se auditan desafios expirados y reutilizados rechazados (sin firmas ni datos de voto).
"""

from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.chain.client import ChainClient
from app.chain.errors import ChainError, chain_error_to_api
from app.core.config import settings
from app.core.errors import ApiError, ErrorCode, conflict, not_found
from app.core.security import (
    build_wallet_challenge_message,
    checksum_address,
    generate_nonce,
    normalize_address,
    recover_personal_sign_address,
)
from app.core.time import as_utc, utcnow
from app.models import (
    ChallengeStatus,
    Colegiado,
    Election,
    ElectionStatus,
    Eligibility,
    EligibilityStatus,
    RollEntry,
    User,
    WalletAddress,
    WalletChallenge,
    WalletLink,
    WalletLinkStatus,
)
from app.schemas.wallet import (
    PendingChallengeOut,
    WalletChallengeOut,
    WalletInfo,
    WalletRevokeOut,
    WalletStatusOut,
    WalletVerifyOut,
)
from app.services.audit_service import record_audit


def wallet_info(link: WalletLink) -> WalletInfo:
    return WalletInfo(address=checksum_address(link.address), linked_at=link.linked_at)


async def get_active_link(session: AsyncSession, user_id: str) -> WalletLink | None:
    return await session.scalar(
        select(WalletLink).where(WalletLink.user_id == user_id, WalletLink.status == WalletLinkStatus.ACTIVA)
    )


async def get_active_links_map(session: AsyncSession, user_ids: list[str]) -> dict[str, WalletLink]:
    if not user_ids:
        return {}
    rows = (
        await session.execute(
            select(WalletLink).where(
                WalletLink.user_id.in_(user_ids), WalletLink.status == WalletLinkStatus.ACTIVA
            )
        )
    ).scalars()
    return {link.user_id: link for link in rows}


async def has_chain_binding(session: AsyncSession, user_id: str) -> bool:
    """True si el colegiado del usuario tiene habilitacion/credencial en cadena o pendiente."""
    colegiado_id = await session.scalar(select(Colegiado.id).where(Colegiado.user_id == user_id))
    if colegiado_id is None:
        return False
    eligibility_count = await session.scalar(
        select(Eligibility.id)
        .join(RollEntry, Eligibility.roll_entry_id == RollEntry.id)
        .where(
            RollEntry.participant_id == colegiado_id,
            Eligibility.status.in_([EligibilityStatus.HABILITADA, EligibilityStatus.PENDIENTE]),
        )
        .limit(1)
    )
    if eligibility_count is not None:
        return True
    credential = await session.scalar(
        select(RollEntry.id)
        .where(
            RollEntry.participant_id == colegiado_id,
            RollEntry.credential_status.in_(["EMITIDA", "PENDIENTE", "REVOCACION_PENDIENTE"]),
        )
        .limit(1)
    )
    return credential is not None


async def assert_no_open_election(session: AsyncSession, chain: ChainClient) -> None:
    """Bloquea cambios de billetera si alguna eleccion esta Abierta.

    Fuente de verdad: cadena (getElectionState). Si el RPC no esta disponible para
    elecciones registradas, falla cerrado con 503 CHAIN_UNAVAILABLE.
    """
    elections = (await session.execute(select(Election))).scalars().all()
    now = utcnow()
    for election in elections:
        other_contract = bool(
            election.contract_address
            and settings.chain_configured
            and election.contract_address.lower() != settings.contract_address.lower()
        )
        if not election.chain_registered or not chain.configured or other_contract:
            if election.chain_status == ElectionStatus.ABIERTA:
                raise conflict(
                    ErrorCode.WALLET_CHANGE_BLOCKED_ELECTION_OPEN,
                    "No se puede cambiar la billetera mientras exista una eleccion abierta",
                )
            continue
        try:
            live_status = await chain.get_election_status(election.chain_election_id)
        except ChainError as exc:
            raise chain_error_to_api(exc) from exc
        election.chain_status = live_status
        election.chain_status_synced_at = now
        if live_status == ElectionStatus.ABIERTA:
            raise conflict(
                ErrorCode.WALLET_CHANGE_BLOCKED_ELECTION_OPEN,
                "No se puede cambiar la billetera mientras exista una eleccion abierta",
            )


async def _assert_change_allowed(session: AsyncSession, chain: ChainClient, user: User) -> None:
    if await has_chain_binding(session, user.id):
        raise conflict(
            ErrorCode.WALLET_CHANGE_BLOCKED_CHAIN_BINDING,
            "La identidad ya tiene habilitacion o credencial en cadena; el reemplazo de billetera "
            "no esta habilitado en este MVP",
        )
    try:
        await assert_no_open_election(session, chain)
    except ApiError:
        raise


async def create_challenge(
    session: AsyncSession, *, user: User, address: str, chain: ChainClient
) -> WalletChallengeOut:
    addr = normalize_address(address)
    registry = await session.get(WalletAddress, addr)
    if registry is not None and registry.first_user_id != user.id:
        raise conflict(
            ErrorCode.WALLET_ADDRESS_IN_USE,
            "La direccion ya fue asignada a otra identidad y no puede reutilizarse",
        )
    active = await get_active_link(session, user.id)
    if active is not None:
        if active.address.lower() == addr:
            raise conflict(ErrorCode.WALLET_ALREADY_LINKED, "La direccion ya esta vinculada a este usuario")
        try:
            await _assert_change_allowed(session, chain, user)
        except ApiError:
            # No persistir cache parcial si se rechaza
            await session.rollback()
            raise

    pending = (
        await session.execute(
            select(WalletChallenge).where(
                WalletChallenge.user_id == user.id,
                WalletChallenge.status == ChallengeStatus.PENDIENTE,
            )
        )
    ).scalars()
    for previous in pending:
        previous.status = ChallengeStatus.REEMPLAZADO

    now = utcnow()
    expires_at = now + timedelta(seconds=settings.wallet_challenge_ttl_seconds)
    nonce = generate_nonce()
    message = build_wallet_challenge_message(
        user_id=user.id,
        address=addr,
        nonce=nonce,
        issued_at=now,
        expires_at=expires_at,
    )
    challenge = WalletChallenge(
        user_id=user.id,
        address=addr,
        nonce=nonce,
        message=message,
        status=ChallengeStatus.PENDIENTE,
        expires_at=expires_at,
        created_at=now,
    )
    session.add(challenge)
    await session.flush()
    record_audit(
        session,
        action="WALLET_CHALLENGE_CREATED",
        entity_type="wallet_challenge",
        entity_id=challenge.id,
        actor=user,
        details={"address": addr, "expires_at": expires_at},
    )
    await session.commit()
    return WalletChallengeOut(
        challenge_id=challenge.id,
        address=checksum_address(addr),
        nonce=nonce,
        message=message,
        expires_at=expires_at,
        ttl_seconds=settings.wallet_challenge_ttl_seconds,
    )


async def _reject_and_audit(
    session: AsyncSession,
    *,
    challenge: WalletChallenge,
    user: User,
    action: str,
    code: str,
    message: str,
    mark_status: str | None = None,
) -> None:
    if mark_status is not None:
        challenge.status = mark_status
    record_audit(
        session,
        action=action,
        entity_type="wallet_challenge",
        entity_id=challenge.id,
        actor=user,
        details={"challenge_id": challenge.id, "address": challenge.address},
    )
    await session.commit()
    raise conflict(code, message)


async def verify_challenge(
    session: AsyncSession,
    *,
    user: User,
    challenge_id: str,
    address: str,
    signature: str,
    chain: ChainClient,
) -> WalletVerifyOut:
    addr = normalize_address(address)
    challenge = await session.scalar(
        select(WalletChallenge).where(WalletChallenge.id == challenge_id, WalletChallenge.user_id == user.id)
    )
    if challenge is None:
        raise not_found(ErrorCode.WALLET_CHALLENGE_NOT_FOUND, "Desafio no encontrado")

    now = utcnow()
    if challenge.status == ChallengeStatus.CONSUMIDO:
        await _reject_and_audit(
            session,
            challenge=challenge,
            user=user,
            action="WALLET_CHALLENGE_REUSED_REJECTED",
            code=ErrorCode.WALLET_CHALLENGE_ALREADY_USED,
            message="El desafio ya fue consumido y no puede reutilizarse",
        )
    if challenge.status == ChallengeStatus.EXPIRADO:
        await _reject_and_audit(
            session,
            challenge=challenge,
            user=user,
            action="WALLET_CHALLENGE_EXPIRED_REJECTED",
            code=ErrorCode.WALLET_CHALLENGE_EXPIRED,
            message="El desafio expiro; solicite uno nuevo",
        )
    if challenge.status == ChallengeStatus.REEMPLAZADO:
        raise conflict(
            ErrorCode.WALLET_CHALLENGE_REPLACED,
            "El desafio fue reemplazado por uno mas reciente",
        )
    if as_utc(challenge.expires_at) <= now:
        await _reject_and_audit(
            session,
            challenge=challenge,
            user=user,
            action="WALLET_CHALLENGE_EXPIRED_REJECTED",
            code=ErrorCode.WALLET_CHALLENGE_EXPIRED,
            message="El desafio expiro; solicite uno nuevo",
            mark_status=ChallengeStatus.EXPIRADO,
        )
    if challenge.address.lower() != addr:
        raise conflict(
            ErrorCode.WALLET_ADDRESS_MISMATCH,
            "La direccion enviada no coincide con la direccion del desafio",
        )
    try:
        recovered = recover_personal_sign_address(challenge.message, signature)
    except ValueError as exc:
        raise ApiError(
            400, ErrorCode.WALLET_SIGNATURE_INVALID, "La firma no es valida para el desafio"
        ) from exc
    if recovered != challenge.address.lower():
        raise ApiError(
            400,
            ErrorCode.WALLET_SIGNATURE_INVALID,
            "La firma recuperada no corresponde a la direccion del desafio",
        )

    # Pre-validaciones antes de consumir el desafio
    registry = await session.get(WalletAddress, addr)
    if registry is not None and registry.first_user_id != user.id:
        raise conflict(
            ErrorCode.WALLET_ADDRESS_IN_USE,
            "La direccion ya fue asignada a otra identidad y no puede reutilizarse",
        )
    active = await get_active_link(session, user.id)
    if active is not None:
        if active.address.lower() == addr:
            raise conflict(ErrorCode.WALLET_ALREADY_LINKED, "La direccion ya esta vinculada a este usuario")
        try:
            await _assert_change_allowed(session, chain, user)
        except ApiError:
            await session.rollback()
            raise

    # Consumo atomico: solo una peticion puede pasar de PENDIENTE a CONSUMIDO
    result = await session.execute(
        update(WalletChallenge)
        .where(
            WalletChallenge.id == challenge.id,
            WalletChallenge.user_id == user.id,
            WalletChallenge.status == ChallengeStatus.PENDIENTE,
        )
        .values(status=ChallengeStatus.CONSUMIDO, used_at=now)
    )
    if result.rowcount != 1:
        await session.rollback()
        fresh = await session.get(WalletChallenge, challenge.id)
        if fresh is not None and fresh.status == ChallengeStatus.CONSUMIDO:
            raise conflict(
                ErrorCode.WALLET_CHALLENGE_ALREADY_USED,
                "El desafio ya fue consumido y no puede reutilizarse",
            )
        if fresh is not None and fresh.status == ChallengeStatus.EXPIRADO:
            raise conflict(ErrorCode.WALLET_CHALLENGE_EXPIRED, "El desafio expiro; solicite uno nuevo")
        raise conflict(
            ErrorCode.WALLET_CHALLENGE_REPLACED,
            "El desafio fue reemplazado por uno mas reciente",
        )

    replaced_address: str | None = None
    try:
        if registry is None:
            session.add(WalletAddress(address=addr, first_user_id=user.id, created_at=now))
            await session.flush()
        if active is not None:
            replaced_address = checksum_address(active.address)
            active.status = WalletLinkStatus.REEMPLAZADA
            active.ended_at = now
            active.ended_reason = "REEMPLAZADA"
            await session.flush()
        link = WalletLink(
            user_id=user.id,
            address=addr,
            status=WalletLinkStatus.ACTIVA,
            linked_at=now,
            created_at=now,
        )
        session.add(link)
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise conflict(
            ErrorCode.WALLET_ADDRESS_IN_USE,
            "La direccion o el vinculo fueron modificados concurrentemente; reintente",
        ) from exc

    record_audit(
        session,
        action="WALLET_LINKED",
        entity_type="wallet_link",
        entity_id=link.id,
        actor=user,
        details={"address": addr, "replaced_address": replaced_address},
    )
    if replaced_address is not None:
        record_audit(
            session,
            action="WALLET_REPLACED",
            entity_type="wallet_link",
            entity_id=link.id,
            actor=user,
            details={"old_address": replaced_address, "new_address": addr},
        )
    await session.commit()
    return WalletVerifyOut(
        user_id=user.id,
        wallet=wallet_info(link),
        replaced_address=replaced_address,
    )


async def get_wallet_status(session: AsyncSession, *, user: User, chain: ChainClient) -> WalletStatusOut:
    active = await get_active_link(session, user.id)
    now = utcnow()
    pending = await session.scalar(
        select(WalletChallenge)
        .where(
            WalletChallenge.user_id == user.id,
            WalletChallenge.status == ChallengeStatus.PENDIENTE,
            WalletChallenge.expires_at > now,
        )
        .order_by(WalletChallenge.created_at.desc())
        .limit(1)
    )
    locked = False
    lock_reason: str | None = None
    if await has_chain_binding(session, user.id):
        locked = True
        lock_reason = "CHAIN_BINDING"
    else:
        try:
            await assert_no_open_election(session, chain)
        except ApiError as exc:
            locked = True
            lock_reason = (
                "ELECTION_OPEN" if exc.code == ErrorCode.WALLET_CHANGE_BLOCKED_ELECTION_OPEN else exc.code
            )
        except ChainError as exc:  # pragma: no cover - defensivo
            locked = True
            lock_reason = exc.code
    await session.commit()
    return WalletStatusOut(
        wallet=wallet_info(active) if active is not None else None,
        pending_challenge=(
            PendingChallengeOut(id=pending.id, expires_at=pending.expires_at) if pending is not None else None
        ),
        locked_for_changes=locked,
        lock_reason=lock_reason,
    )


async def revoke_wallet(
    session: AsyncSession, *, actor: User, target_user_id: str, chain: ChainClient, reason: str | None
) -> WalletRevokeOut:
    target = await session.get(User, target_user_id)
    if target is None:
        raise not_found(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado")
    active = await get_active_link(session, target.id)
    if active is None:
        raise not_found(ErrorCode.WALLET_NOT_LINKED, "El usuario no tiene billetera activa")
    try:
        await _assert_change_allowed(session, chain, target)
    except ApiError:
        await session.rollback()
        raise
    now = utcnow()
    address = checksum_address(active.address)
    active.status = WalletLinkStatus.REVOCADA
    active.ended_at = now
    active.ended_reason = (reason or "REVOCADA_POR_ADMIN")[:80]
    # Invalidar desafios pendientes del usuario
    pending = (
        await session.execute(
            select(WalletChallenge).where(
                WalletChallenge.user_id == target.id,
                WalletChallenge.status == ChallengeStatus.PENDIENTE,
            )
        )
    ).scalars()
    for challenge in pending:
        challenge.status = ChallengeStatus.REEMPLAZADO
    record_audit(
        session,
        action="WALLET_REVOKED",
        entity_type="wallet_link",
        entity_id=active.id,
        actor=actor,
        details={
            "address": active.address,
            "target_user_id": target.id,
            "reason": active.ended_reason,
        },
    )
    await session.commit()
    return WalletRevokeOut(
        message="Billetera revocada por administracion electoral",
        address=address,
        revoked_at=now,
    )
