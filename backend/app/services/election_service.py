"""Servicios de metadata administrativa: usuarios, colegiados, elecciones, cedulas,
listas, padron y consulta de participacion del votante.

No existe aqui ninguna operacion de emision/recepcion de votos: la seleccion del
votante nunca llega a este backend.
"""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.chain_ids import (
    BALLOT_SCOPE_TO_UINT8,
    ZERO_BYTES32,
    bytes32_from_public_id,
)
from app.core.config import settings
from app.core.errors import ErrorCode, conflict, not_found, unprocessable
from app.core.ids import new_id
from app.core.security import checksum_address, hash_password
from app.models import (
    Ballot,
    BallotScope,
    Candidate,
    Colegiado,
    Election,
    ElectionStatus,
    ElectoralList,
    Eligibility,
    EligibilityStatus,
    Jurisdiction,
    JurisdictionLevel,
    Role,
    RollEntry,
    User,
    UserStatus,
    WalletLink,
)
from app.schemas.admin import (
    BallotCreate,
    BallotUpdate,
    ColegiadoCreate,
    ElectionCreate,
    ElectionUpdate,
    EligibilityAdminOut,
    JurisdictionCreate,
    ListCreate,
    ListUpdate,
    RollEntryOut,
    RollListView,
    UserAdminOut,
    UserCreate,
    UserUpdate,
)
from app.schemas.auth import ColegiadoOut
from app.schemas.catalog import (
    BallotOut,
    CandidateOut,
    ElectionDetailOut,
    ElectionSummaryOut,
    ElectoralListOut,
    ParticipationBallotOut,
    ParticipationOptionOut,
    ParticipationOut,
)
from app.services.audit_service import record_audit
from app.services.wallet_service import get_active_link, get_active_links_map, wallet_info

# ---------------------------------------------------------------------------
# Jurisdicciones
# ---------------------------------------------------------------------------


async def list_jurisdictions(session: AsyncSession) -> list[Jurisdiction]:
    return list(
        (await session.execute(select(Jurisdiction).order_by(Jurisdiction.level, Jurisdiction.code)))
        .scalars()
        .all()
    )


async def _require_jurisdiction(
    session: AsyncSession, code: str, expected_level: str | None = None
) -> Jurisdiction:
    jurisdiction = await session.scalar(select(Jurisdiction).where(Jurisdiction.code == code))
    # Compatibilidad de alias para capitulos: LIMA_CENTRO -> CAP_LIMA_CENTRO (seed/demo).
    if jurisdiction is None and not code.startswith("CAP_"):
        jurisdiction = await session.scalar(select(Jurisdiction).where(Jurisdiction.code == f"CAP_{code}"))
    if jurisdiction is None:
        raise not_found(ErrorCode.JURISDICTION_NOT_FOUND, f"Jurisdiccion {code!r} no encontrada")
    if expected_level is not None and jurisdiction.level != expected_level:
        raise unprocessable(
            ErrorCode.JURISDICTION_LEVEL_INVALID,
            f"La jurisdiccion {code!r} debe ser de nivel {expected_level}",
        )
    return jurisdiction


async def create_jurisdiction(
    session: AsyncSession, *, actor: User, data: JurisdictionCreate
) -> Jurisdiction:
    code = data.code.upper()
    if await session.scalar(select(Jurisdiction.id).where(Jurisdiction.code == code)):
        raise conflict(ErrorCode.JURISDICTION_CODE_EXISTS, f"Ya existe la jurisdiccion {code}")
    parent_code = data.parent_code.upper() if data.parent_code else None
    if data.level == JurisdictionLevel.NACIONAL:
        if parent_code is not None:
            raise unprocessable(
                ErrorCode.JURISDICTION_LEVEL_INVALID, "Una jurisdiccion NACIONAL no tiene padre"
            )
    else:
        if parent_code is None:
            raise unprocessable(
                ErrorCode.JURISDICTION_LEVEL_INVALID,
                "Una jurisdiccion departamental o de capitulo requiere parent_code",
            )
        parent = await _require_jurisdiction(session, parent_code)
        if data.level == JurisdictionLevel.DEPARTAMENTAL and parent.level != JurisdictionLevel.NACIONAL:
            raise unprocessable(
                ErrorCode.JURISDICTION_LEVEL_INVALID,
                "El padre de una jurisdiccion DEPARTAMENTAL debe ser NACIONAL",
            )
        if data.level == JurisdictionLevel.CAPITULO and parent.level != JurisdictionLevel.DEPARTAMENTAL:
            raise unprocessable(
                ErrorCode.JURISDICTION_LEVEL_INVALID,
                "El padre de un CAPITULO debe ser DEPARTAMENTAL",
            )
    jurisdiction_id = new_id()
    jurisdiction = Jurisdiction(
        id=jurisdiction_id,
        chain_jurisdiction_id=bytes32_from_public_id(jurisdiction_id),
        code=code,
        name=data.name.strip(),
        level=data.level.value,
        parent_code=parent_code,
    )
    session.add(jurisdiction)
    await session.flush()
    record_audit(
        session,
        action="JURISDICTION_CREATED",
        entity_type="jurisdiction",
        entity_id=jurisdiction.id,
        actor=actor,
        details={"code": code, "level": data.level.value},
    )
    await session.commit()
    return jurisdiction


# ---------------------------------------------------------------------------
# Usuarios y colegiados ficticios
# ---------------------------------------------------------------------------


def _serialize_user(user: User, active_link: WalletLink | None) -> UserAdminOut:
    return UserAdminOut(
        id=user.id,
        email=user.email,
        role=user.role,
        status=user.status,
        full_name=user.full_name,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
        colegiado=ColegiadoOut.model_validate(user.colegiado) if user.colegiado else None,
        wallet=wallet_info(active_link) if active_link else None,
    )


async def _validate_colegiado_jurisdictions(
    session: AsyncSession, department_code: str, chapter_code: str
) -> tuple[str, str]:
    department = await _require_jurisdiction(session, department_code, JurisdictionLevel.DEPARTAMENTAL.value)
    chapter = await _require_jurisdiction(session, chapter_code, JurisdictionLevel.CAPITULO.value)
    if chapter.parent_code != department.code:
        raise unprocessable(
            ErrorCode.JURISDICTION_LEVEL_INVALID,
            "El capitulo no pertenece al departamento indicado",
        )
    return department.code, chapter.code


async def create_user(session: AsyncSession, *, actor: User, data: UserCreate) -> UserAdminOut:
    email = str(data.email).strip().lower()
    if await session.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise conflict(ErrorCode.USER_EMAIL_EXISTS, "Ya existe un usuario con ese correo")
    user = User(
        id=new_id(),
        email=email,
        password_hash=hash_password(data.password),
        role=data.role.value,
        status=UserStatus.ACTIVO.value,
        full_name=(data.full_name or "").strip() or None,
    )
    canonical_department = ""
    canonical_chapter = ""
    if data.role == Role.VOTANTE:
        assert data.colegiado is not None  # validado por schema
        profile: ColegiadoCreate = data.colegiado
        if await session.scalar(select(Colegiado.id).where(Colegiado.fictional_dni == profile.fictional_dni)):
            raise conflict(ErrorCode.COLEGIADO_DNI_EXISTS, "El DNI ficticio ya esta registrado")
        if await session.scalar(select(Colegiado.id).where(Colegiado.cip_code == profile.cip_code)):
            raise conflict(ErrorCode.COLEGIADO_CIP_EXISTS, "El codigo CIP ficticio ya esta registrado")
        canonical_department, canonical_chapter = await _validate_colegiado_jurisdictions(
            session, profile.department_code, profile.chapter_code
        )
        if not user.full_name:
            user.full_name = profile.full_name
    session.add(user)
    await session.flush()
    colegiado_id: str | None = None
    if data.role == Role.VOTANTE and data.colegiado is not None:
        colegiado = Colegiado(
            id=new_id(),
            user_id=user.id,
            full_name=data.colegiado.full_name.strip(),
            fictional_dni=data.colegiado.fictional_dni,
            cip_code=data.colegiado.cip_code,
            department_code=canonical_department,
            chapter_code=canonical_chapter,
            status=UserStatus.ACTIVO.value,
        )
        session.add(colegiado)
        await session.flush()
        colegiado_id = colegiado.id
    record_audit(
        session,
        action="USER_CREATED",
        entity_type="user",
        entity_id=user.id,
        actor=actor,
        details={"role": data.role.value, "email": email, "colegiado_id": colegiado_id},
    )
    await session.commit()
    loaded = await session.scalar(
        select(User).where(User.id == user.id).options(selectinload(User.colegiado))
    )
    assert loaded is not None
    return _serialize_user(loaded, None)


async def list_users(
    session: AsyncSession, *, role: Role | None = None, status: UserStatus | None = None
) -> list[UserAdminOut]:
    stmt = select(User).options(selectinload(User.colegiado)).order_by(User.created_at)
    if role is not None:
        stmt = stmt.where(User.role == role.value)
    if status is not None:
        stmt = stmt.where(User.status == status.value)
    users = list((await session.execute(stmt)).scalars().all())
    links = await get_active_links_map(session, [user.id for user in users])
    return [_serialize_user(user, links.get(user.id)) for user in users]


async def get_user_detail(session: AsyncSession, user_id: str) -> UserAdminOut:
    user = await session.scalar(select(User).where(User.id == user_id).options(selectinload(User.colegiado)))
    if user is None:
        raise not_found(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado")
    link = await get_active_link(session, user.id)
    return _serialize_user(user, link)


async def update_user(session: AsyncSession, *, actor: User, user_id: str, data: UserUpdate) -> UserAdminOut:
    user = await session.scalar(select(User).where(User.id == user_id).options(selectinload(User.colegiado)))
    if user is None:
        raise not_found(ErrorCode.USER_NOT_FOUND, "Usuario no encontrado")
    changes: list[str] = []
    if data.full_name is not None:
        user.full_name = data.full_name.strip()
        if user.colegiado is not None:
            user.colegiado.full_name = data.full_name.strip()
        changes.append("full_name")
    if data.status is not None:
        user.status = data.status.value
        if user.colegiado is not None:
            user.colegiado.status = data.status.value
        changes.append("status")
    if data.password is not None:
        user.password_hash = hash_password(data.password)
        changes.append("password")
    if data.department_code is not None or data.chapter_code is not None:
        if user.colegiado is None:
            raise unprocessable(ErrorCode.COLEGIADO_NOT_FOUND, "El usuario no tiene perfil de colegiado")
        new_department = data.department_code or user.colegiado.department_code
        new_chapter = data.chapter_code or user.colegiado.chapter_code
        if new_department != user.colegiado.department_code or new_chapter != user.colegiado.chapter_code:
            has_roll = await session.scalar(
                select(RollEntry.id).where(RollEntry.participant_id == user.colegiado.id).limit(1)
            )
            if has_roll is not None:
                raise conflict(
                    ErrorCode.COLEGIADO_HAS_ROLL_ENTRIES,
                    "No se puede cambiar la jurisdiccion de un colegiado que ya esta en un padron",
                )
            new_department, new_chapter = await _validate_colegiado_jurisdictions(
                session, new_department, new_chapter
            )
            user.colegiado.department_code = new_department
            user.colegiado.chapter_code = new_chapter
            changes.append("jurisdiction")
    record_audit(
        session,
        action="USER_UPDATED",
        entity_type="user",
        entity_id=user.id,
        actor=actor,
        details={"changed_fields": changes},
    )
    await session.commit()
    link = await get_active_link(session, user.id)
    return _serialize_user(user, link)


# ---------------------------------------------------------------------------
# Elecciones
# ---------------------------------------------------------------------------


def _election_options():
    return selectinload(Election.ballots).selectinload(Ballot.lists).selectinload(ElectoralList.candidates)


async def load_election_detail(session: AsyncSession, election_id: str) -> Election:
    election = await session.scalar(
        select(Election).where(Election.id == election_id).options(_election_options())
    )
    if election is None:
        raise not_found(ErrorCode.ELECTION_NOT_FOUND, "Eleccion no encontrada")
    return election


async def list_elections(session: AsyncSession) -> list[Election]:
    return list(
        (
            await session.execute(
                select(Election).options(_election_options()).order_by(Election.created_at.desc())
            )
        )
        .scalars()
        .all()
    )


def serialize_election_detail(election: Election) -> ElectionDetailOut:
    return ElectionDetailOut.model_validate(election)


def _guard_election_setup(election: Election) -> None:
    if election.chain_status in (ElectionStatus.ABIERTA, ElectionStatus.CERRADA):
        raise conflict(
            ErrorCode.ELECTION_LOCKED,
            "La eleccion no admite cambios de configuracion en su estado actual",
            details={"chain_status": election.chain_status},
        )


async def create_election(session: AsyncSession, *, actor: User, data: ElectionCreate) -> Election:
    election_id = new_id()
    election = Election(
        id=election_id,
        name=data.name.strip(),
        description=data.description,
        start_at=data.start_at,
        end_at=data.end_at,
        chain_election_id=bytes32_from_public_id(election_id),
        chain_id=settings.chain_id,
        contract_address=settings.contract_address or None,
        chain_registered=False,
        chain_status=None,
        created_by=actor.id,
    )
    session.add(election)
    await session.flush()
    record_audit(
        session,
        action="ELECTION_CREATED",
        entity_type="election",
        entity_id=election.id,
        election_id=election.id,
        actor=actor,
        details={"chain_election_id": election.chain_election_id},
    )
    await session.commit()
    return await load_election_detail(session, election.id)


async def update_election(
    session: AsyncSession, *, actor: User, election_id: str, data: ElectionUpdate
) -> Election:
    election = await load_election_detail(session, election_id)
    _guard_election_setup(election)
    changes: list[str] = []
    payload = data.model_dump(exclude_unset=True)
    if "name" in payload and payload["name"] is not None and payload["name"].strip() != election.name:
        if election.chain_registered:
            raise conflict(
                ErrorCode.ELECTION_LOCKED,
                "El nombre ya fue registrado en cadena y no puede modificarse",
            )
        election.name = payload["name"].strip()
        changes.append("name")
    if "description" in payload:
        election.description = payload["description"]
        changes.append("description")
    if "start_at" in payload:
        election.start_at = payload["start_at"]
        changes.append("start_at")
    if "end_at" in payload:
        election.end_at = payload["end_at"]
        changes.append("end_at")
    if election.start_at and election.end_at:
        start = _aware(election.start_at)
        end = _aware(election.end_at)
        if end <= start:
            raise unprocessable(ErrorCode.VALIDATION_ERROR, "end_at debe ser posterior a start_at")
    record_audit(
        session,
        action="ELECTION_UPDATED",
        entity_type="election",
        entity_id=election.id,
        election_id=election.id,
        actor=actor,
        details={"changed_fields": changes},
    )
    await session.commit()
    return await load_election_detail(session, election.id)


def _aware(value: datetime) -> datetime:
    from app.core.time import as_utc

    return as_utc(value)


# ---------------------------------------------------------------------------
# Cedulas y listas
# ---------------------------------------------------------------------------


async def _load_ballot(session: AsyncSession, ballot_id: str) -> Ballot:
    ballot = await session.scalar(select(Ballot).where(Ballot.id == ballot_id))
    if ballot is None:
        raise not_found(ErrorCode.BALLOT_NOT_FOUND, "Cedula no encontrada")
    return ballot


async def _load_list(session: AsyncSession, list_id: str) -> ElectoralList:
    item = await session.scalar(select(ElectoralList).where(ElectoralList.id == list_id))
    if item is None:
        raise not_found(ErrorCode.LIST_NOT_FOUND, "Lista no encontrada")
    return item


async def _resolve_ballot_jurisdiction(
    session: AsyncSession, scope: str, jurisdiction_code: str | None
) -> tuple[str | None, str]:
    """Jurisdiccion de una cedula: Nacional = bytes32(0); Departamento/Capitulo = bytes32
    de la jurisdiccion existente del nivel correspondiente (mismo bytes32 que el votante)."""
    if scope == BallotScope.NACIONAL.value:
        if jurisdiction_code is not None:
            raise unprocessable(
                ErrorCode.BALLOT_JURISDICTION_NOT_ALLOWED,
                "Una cedula NACIONAL no debe indicar jurisdiction_code",
            )
        return None, ZERO_BYTES32
    if not jurisdiction_code:
        raise unprocessable(
            ErrorCode.BALLOT_JURISDICTION_REQUIRED,
            "La cedula requiere jurisdiction_code segun su ambito",
        )
    expected = (
        JurisdictionLevel.DEPARTAMENTAL.value
        if scope == BallotScope.DEPARTAMENTAL.value
        else JurisdictionLevel.CAPITULO.value
    )
    jurisdiction = await _require_jurisdiction(session, jurisdiction_code)
    if jurisdiction.level != expected:
        raise unprocessable(
            ErrorCode.BALLOT_JURISDICTION_LEVEL_INVALID,
            f"Para la cedula {scope} la jurisdiccion debe ser de nivel {expected}",
        )
    return jurisdiction.code, jurisdiction.chain_jurisdiction_id


async def create_ballot(
    session: AsyncSession, *, actor: User, election_id: str, data: BallotCreate
) -> BallotOut:
    election = await load_election_detail(session, election_id)
    _guard_election_setup(election)
    jurisdiction_code, jurisdiction_chain_id = await _resolve_ballot_jurisdiction(
        session, data.scope.value, data.jurisdiction_code
    )
    position = data.position if data.position is not None else len(election.ballots) + 1
    ballot_id = new_id()
    ballot = Ballot(
        id=ballot_id,
        election_id=election.id,
        title=data.title.strip(),
        description=data.description,
        scope=data.scope.value,
        position=position,
        jurisdiction_code=jurisdiction_code,
        jurisdiction_chain_id=jurisdiction_chain_id,
        chain_ballot_id=bytes32_from_public_id(ballot_id),
        chain_registered=False,
    )
    session.add(ballot)
    await session.flush()
    record_audit(
        session,
        action="BALLOT_CREATED",
        entity_type="ballot",
        entity_id=ballot.id,
        election_id=election.id,
        actor=actor,
        details={"scope": ballot.scope, "chain_ballot_id": ballot.chain_ballot_id},
    )
    await session.commit()
    loaded = await session.scalar(
        select(Ballot)
        .where(Ballot.id == ballot.id)
        .options(selectinload(Ballot.lists).selectinload(ElectoralList.candidates))
    )
    assert loaded is not None
    return BallotOut.model_validate(loaded)


async def update_ballot(
    session: AsyncSession, *, actor: User, ballot_id: str, data: BallotUpdate
) -> BallotOut:
    ballot = await _load_ballot(session, ballot_id)
    election = await session.get(Election, ballot.election_id)
    assert election is not None
    _guard_election_setup(election)
    changes: list[str] = []
    if data.title is not None and data.title.strip() != ballot.title:
        if ballot.chain_registered:
            raise conflict(
                ErrorCode.BALLOT_LOCKED, "El titulo ya fue registrado en cadena y no puede modificarse"
            )
        ballot.title = data.title.strip()
        changes.append("title")
    if data.description is not None:
        ballot.description = data.description
        changes.append("description")
    record_audit(
        session,
        action="BALLOT_UPDATED",
        entity_type="ballot",
        entity_id=ballot.id,
        election_id=election.id,
        actor=actor,
        details={"changed_fields": changes},
    )
    await session.commit()
    loaded = await session.scalar(
        select(Ballot)
        .where(Ballot.id == ballot.id)
        .options(selectinload(Ballot.lists).selectinload(ElectoralList.candidates))
    )
    assert loaded is not None
    return BallotOut.model_validate(loaded)


async def jurisdiction_chain_id_for_code(session: AsyncSession, code: str) -> str:
    """bytes32 on-chain de una jurisdiccion (keccak256 del UUID publico de la jurisdiccion)."""
    jurisdiction = await session.scalar(select(Jurisdiction).where(Jurisdiction.code == code))
    if jurisdiction is None:
        raise not_found(ErrorCode.JURISDICTION_NOT_FOUND, f"Jurisdiccion {code!r} no encontrada")
    return jurisdiction.chain_jurisdiction_id


async def create_list(
    session: AsyncSession, *, actor: User, ballot_id: str, data: ListCreate
) -> ElectoralListOut:
    ballot = await _load_ballot(session, ballot_id)
    election = await session.get(Election, ballot.election_id)
    assert election is not None
    _guard_election_setup(election)
    # La jurisdiccion vive en la cedula; las listas/opciones la heredan (ABI final v1.0.0).
    jurisdiction_code = ballot.jurisdiction_code
    jurisdiction_chain_id = ballot.jurisdiction_chain_id
    conditions = [ElectoralList.ballot_id == ballot.id, ElectoralList.number == data.number]
    if jurisdiction_code is None:
        conditions.append(ElectoralList.jurisdiction_code.is_(None))
    else:
        conditions.append(ElectoralList.jurisdiction_code == jurisdiction_code)
    if await session.scalar(select(ElectoralList.id).where(*conditions).limit(1)):
        raise conflict(
            ErrorCode.LIST_NUMBER_EXISTS,
            "Ya existe una lista con ese numero para la cedula",
        )
    list_id = new_id()
    electoral_list = ElectoralList(
        id=list_id,
        election_id=election.id,
        ballot_id=ballot.id,
        name=data.name.strip(),
        number=data.number,
        jurisdiction_code=jurisdiction_code,
        jurisdiction_chain_id=jurisdiction_chain_id,
        color=data.color,
        chain_list_id=bytes32_from_public_id(list_id),
        chain_registered=False,
    )
    session.add(electoral_list)
    await session.flush()
    for index, candidate in enumerate(data.candidates):
        session.add(
            Candidate(
                id=new_id(),
                list_id=electoral_list.id,
                full_name=candidate.full_name.strip(),
                position=candidate.position if candidate.position else index + 1,
            )
        )
    await session.flush()
    record_audit(
        session,
        action="LIST_CREATED",
        entity_type="list",
        entity_id=electoral_list.id,
        election_id=election.id,
        actor=actor,
        details={
            "ballot_id": ballot.id,
            "number": electoral_list.number,
            "jurisdiction_code": jurisdiction_code,
            "chain_list_id": electoral_list.chain_list_id,
            "list_entries_count": len(data.candidates),
        },
    )
    await session.commit()
    loaded = await session.scalar(
        select(ElectoralList)
        .where(ElectoralList.id == electoral_list.id)
        .options(selectinload(ElectoralList.candidates))
    )
    assert loaded is not None
    return ElectoralListOut.model_validate(loaded)


async def update_list(
    session: AsyncSession, *, actor: User, list_id: str, data: ListUpdate
) -> ElectoralListOut:
    electoral_list = await _load_list(session, list_id)
    election = await session.get(Election, electoral_list.election_id)
    assert election is not None
    _guard_election_setup(election)
    changes: list[str] = []
    if data.name is not None and data.name.strip() != electoral_list.name:
        if electoral_list.chain_registered:
            raise conflict(
                ErrorCode.LIST_LOCKED, "El nombre ya fue registrado en cadena y no puede modificarse"
            )
        electoral_list.name = data.name.strip()
        changes.append("name")
    if data.color is not None:
        electoral_list.color = data.color
        changes.append("color")
    record_audit(
        session,
        action="LIST_UPDATED",
        entity_type="list",
        entity_id=electoral_list.id,
        election_id=election.id,
        actor=actor,
        details={"changed_fields": changes},
    )
    await session.commit()
    loaded = await session.scalar(
        select(ElectoralList)
        .where(ElectoralList.id == electoral_list.id)
        .options(selectinload(ElectoralList.candidates))
    )
    assert loaded is not None
    return ElectoralListOut.model_validate(loaded)


# ---------------------------------------------------------------------------
# Padron (roll) y participacion del votante
# ---------------------------------------------------------------------------


def _ballot_applies_to_colegiado(ballot: Ballot, colegiado: Colegiado) -> bool:
    """Aplicabilidad de una cedula segun la jurisdiccion del colegiado (regla del contrato).

    Nacional aplica a todos; Departamental exige mismo departamento; Capitulo exige mismo
    capitulo. La cedula guarda el codigo de su jurisdiccion (NULL para Nacional).
    """
    if ballot.scope == BallotScope.NACIONAL.value:
        return True
    if ballot.scope == BallotScope.DEPARTAMENTAL.value:
        return ballot.jurisdiction_code == colegiado.department_code
    if ballot.scope == BallotScope.CAPITULO.value:
        return ballot.jurisdiction_code == colegiado.chapter_code
    return False


def _roll_options():
    return (
        selectinload(RollEntry.colegiado),
        selectinload(RollEntry.eligibilities).selectinload(Eligibility.ballot),
    )


def _serialize_roll_entry(roll: RollEntry, active_link: WalletLink | None) -> RollEntryOut:
    eligibilities = sorted(roll.eligibilities, key=lambda item: item.ballot.position)
    return RollEntryOut(
        id=roll.id,
        election_id=roll.election_id,
        participant_id=roll.participant_id,
        participant_chain_id=bytes32_from_public_id(roll.participant_id),
        chain_registered=roll.chain_registered,
        chain_registered_tx_hash=roll.chain_registered_tx_hash,
        chain_registered_at=roll.chain_registered_at,
        credential_status=roll.credential_status,
        credential_token_id=roll.credential_token_id,
        credential_wallet=roll.credential_wallet,
        credential_tx_hash=roll.credential_tx_hash,
        credential_issued_at=roll.credential_issued_at,
        credential_revoked_tx_hash=roll.credential_revoked_tx_hash,
        credential_revoked_at=roll.credential_revoked_at,
        created_at=roll.created_at,
        colegiado=ColegiadoOut.model_validate(roll.colegiado),
        wallet=wallet_info(active_link) if active_link else None,
        eligibilities=[
            EligibilityAdminOut(
                id=item.id,
                ballot_id=item.ballot_id,
                ballot_title=item.ballot.title,
                status=item.status,
                jurisdiction_chain_id=item.jurisdiction_chain_id,
                enabled_tx_hash=item.enabled_tx_hash,
                enabled_wallet=item.enabled_wallet,
                enabled_at=item.enabled_at,
            )
            for item in eligibilities
        ],
    )


async def _load_roll(session: AsyncSession, roll_entry_id: str) -> RollEntry:
    roll = await session.scalar(
        select(RollEntry).where(RollEntry.id == roll_entry_id).options(*_roll_options())
    )
    if roll is None:
        raise not_found(ErrorCode.ROLL_ENTRY_NOT_FOUND, "Registro de padron no encontrado")
    return roll


async def add_roll_entry(
    session: AsyncSession, *, actor: User, election_id: str, participant_id: str
) -> RollEntryOut:
    election = await load_election_detail(session, election_id)
    _guard_election_setup(election)
    colegiado = await session.get(Colegiado, participant_id)
    if colegiado is None:
        raise not_found(ErrorCode.COLEGIADO_NOT_FOUND, "Colegiado no encontrado")
    user = await session.get(User, colegiado.user_id)
    if (
        user is None
        or user.role != Role.VOTANTE
        or user.status != UserStatus.ACTIVO
        or colegiado.status != UserStatus.ACTIVO
    ):
        raise conflict(
            ErrorCode.COLEGIADO_NOT_ELIGIBLE,
            "El participante debe ser un colegiado ficticio con usuario VOTANTE activo",
        )
    existing = await session.scalar(
        select(RollEntry.id).where(
            RollEntry.election_id == election.id, RollEntry.participant_id == participant_id
        )
    )
    if existing is not None:
        raise conflict(
            ErrorCode.ROLL_ENTRY_ALREADY_EXISTS,
            "El participante ya esta incluido en el padron de la eleccion",
        )
    if not election.ballots:
        raise unprocessable(
            ErrorCode.ELECTION_WITHOUT_BALLOTS,
            "Defina las cedulas de la eleccion antes de agregar participantes al padron",
        )
    roll = RollEntry(
        id=new_id(),
        election_id=election.id,
        participant_id=participant_id,
        credential_status="NO_EMITIDA",
        created_by=actor.id,
    )
    session.add(roll)
    await session.flush()
    applicable_ballots = [
        ballot for ballot in election.ballots if _ballot_applies_to_colegiado(ballot, colegiado)
    ]
    for ballot in applicable_ballots:
        session.add(
            Eligibility(
                id=new_id(),
                roll_entry_id=roll.id,
                election_id=election.id,
                ballot_id=ballot.id,
                jurisdiction_chain_id=ballot.jurisdiction_chain_id,
                status=EligibilityStatus.NO_HABILITADA.value,
            )
        )
    await session.flush()
    record_audit(
        session,
        action="ROLL_ENTRY_CREATED",
        entity_type="roll_entry",
        entity_id=roll.id,
        election_id=election.id,
        actor=actor,
        details={"participant_id": participant_id, "ballots_count": len(applicable_ballots)},
    )
    await session.commit()
    loaded = await _load_roll(session, roll.id)
    link = await get_active_link(session, colegiado.user_id)
    return _serialize_roll_entry(loaded, link)


async def list_roll(session: AsyncSession, election_id: str) -> RollListView:
    election = await session.get(Election, election_id)
    if election is None:
        raise not_found(ErrorCode.ELECTION_NOT_FOUND, "Eleccion no encontrada")
    rolls = list(
        (
            await session.execute(
                select(RollEntry)
                .where(RollEntry.election_id == election_id)
                .options(*_roll_options())
                .order_by(RollEntry.created_at)
            )
        )
        .scalars()
        .all()
    )
    user_ids = [roll.colegiado.user_id for roll in rolls]
    links = await get_active_links_map(session, user_ids)
    items = [_serialize_roll_entry(roll, links.get(roll.colegiado.user_id)) for roll in rolls]
    return RollListView(items=items, total=len(items))


def _list_applies_to_colegiado(electoral_list: ElectoralList, scope: str, colegiado: Colegiado) -> bool:
    if scope == BallotScope.NACIONAL.value:
        return electoral_list.jurisdiction_code is None
    if scope == BallotScope.DEPARTAMENTAL.value:
        return electoral_list.jurisdiction_code == colegiado.department_code
    if scope == BallotScope.CAPITULO.value:
        return electoral_list.jurisdiction_code == colegiado.chapter_code
    return False


async def get_participation(session: AsyncSession, *, user: User, election_id: str) -> ParticipationOut:
    election = await load_election_detail(session, election_id)
    colegiado = await session.scalar(select(Colegiado).where(Colegiado.user_id == user.id))
    if colegiado is None:
        raise not_found(ErrorCode.COLEGIADO_NOT_FOUND, "El usuario no tiene perfil de colegiado")
    roll = await session.scalar(
        select(RollEntry)
        .where(RollEntry.election_id == election.id, RollEntry.participant_id == colegiado.id)
        .options(*_roll_options())
    )
    if roll is None:
        raise not_found(
            ErrorCode.ROLL_ENTRY_NOT_FOUND,
            "El colegiado no esta incluido en el padron de esta eleccion",
        )
    link = await get_active_link(session, user.id)
    ballots_out: list[ParticipationBallotOut] = []
    ordered = sorted(roll.eligibilities, key=lambda item: item.ballot.position)
    for eligibility in ordered:
        ballot = eligibility.ballot
        options = [
            ParticipationOptionOut(
                id=item.id,
                chain_id=item.chain_list_id,
                name=item.name,
                number=item.number,
                jurisdiction_code=item.jurisdiction_code,
                color=item.color,
                candidates=[CandidateOut.model_validate(c) for c in item.candidates],
            )
            for item in ballot.lists
            if _list_applies_to_colegiado(item, ballot.scope, colegiado)
        ]
        ballots_out.append(
            ParticipationBallotOut(
                ballot_id=ballot.id,
                chain_ballot_id=ballot.chain_ballot_id,
                title=ballot.title,
                description=ballot.description,
                scope=ballot.scope,
                position=ballot.position,
                eligibility_status=eligibility.status,
                enabled_tx_hash=eligibility.enabled_tx_hash,
                enabled_at=eligibility.enabled_at,
                blank_vote_chain_id=ZERO_BYTES32,
                options=options,
            )
        )
    return ParticipationOut(
        enrolled=True,
        election=ElectionSummaryOut.model_validate(election),
        participant=ColegiadoOut.model_validate(colegiado).model_dump(mode="json"),
        participant_chain_id=bytes32_from_public_id(colegiado.id),
        wallet=(
            {"address": checksum_address(link.address), "linked_at": link.linked_at}
            if link is not None
            else None
        ),
        roll_entry_id=roll.id,
        credential_status=roll.credential_status,
        credential_token_id=roll.credential_token_id,
        credential_tx_hash=roll.credential_tx_hash,
        credential_wallet=roll.credential_wallet,
        credential_issued_at=roll.credential_issued_at,
        credential_revoked_at=roll.credential_revoked_at,
        ballots=ballots_out,
    )


__all__ = [
    "BALLOT_SCOPE_TO_UINT8",
    "add_roll_entry",
    "create_ballot",
    "create_election",
    "create_jurisdiction",
    "create_list",
    "create_user",
    "get_participation",
    "get_user_detail",
    "list_elections",
    "list_jurisdictions",
    "list_roll",
    "list_users",
    "load_election_detail",
    "serialize_election_detail",
    "update_ballot",
    "update_election",
    "update_list",
    "update_user",
]
