"""Seed demo reproducible e idempotente (datos 100% ficticios), alineado a
`contracts/exports/demo-seed.json` (ABI v1.0.0, Carril 3).

Replica en PostgreSQL los UUID publicos y metadatos del escenario demo publicado por el
Carril 3 para que el flujo en vivo (crear/registrar via operaciones on-chain firmadas con
MetaMask) produzca exactamente los mismos IDs on-chain:

- 6 jurisdicciones ficticias: Nacional, Lima, Arequipa, Lima Centro, Lima Norte, Arequipa Sur.
- 8 usuarios demo: admin electoral, personero/auditor y 6 votantes con colegiado ficticio
  (DNI 00000001..00000006, CIP-DEMO-0001..0000006; UUIDs de participante f0000000-...-0001..6).
- 1 eleccion en Preparacion, SIN registrar en cadena: "Elecciones Generales CIP 2026 (Demo)"
  (UUID e1000000-0000-4000-8000-000000000001).
- 3 cedulas: Consejo Nacional (3 opciones), Consejo Departamental - Lima (2) y
  Capítulo - Lima Centro (2): 7 listas/opciones con candidatos ficticios.
- Padron: 6 colegiados con elegibilidad SOLO para las cedulas aplicables a su jurisdiccion
  (Lima/Lima Centro: 3; Lima/Lima Norte: 2; Arequipa/Arequipa Sur: 1) en NO_HABILITADA y
  credencial NO_EMITIDA.

NO crea vinculos de billetera, credenciales emitidas, operaciones on-chain, votos ni conteos.
El contrato/seed on-chain del Carril 3 precarga votos y credenciales para su propia demo; este
seed de PostgreSQL no replica esos votos (el backend nunca almacena selecciones).

Uso:
    python -m app.scripts.seed_demo
"""

import asyncio
import json
import uuid
from datetime import UTC, datetime
from functools import lru_cache

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.chain_ids import ZERO_BYTES32, bytes32_from_public_id
from app.core.config import settings
from app.core.security import hash_password
from app.db.session import SessionLocal  # noqa: F401 - reexport usado por scripts/worker locales
from app.models import (
    Ballot,
    Candidate,
    Colegiado,
    Election,
    ElectoralList,
    Eligibility,
    EligibilityStatus,
    Jurisdiction,
    RollEntry,
    User,
    UserStatus,
)
from app.services.audit_service import record_audit

DEMO_PASSWORDS: dict[str, str] = {
    "admin": "DemoAdmin2026!",
    "personero": "DemoPersonero2026!",
    "votante": "DemoVotante2026!",
}

# --- Jurisdicciones (UUIDs fijos del escenario demo publicado por Carril 3) ---
SEED_JURISDICTIONS: list[dict] = [
    {
        "id": "a1000000-0000-4000-8000-000000000001",
        "code": "NACIONAL",
        "name": "Peru (ficticio)",
        "level": "NACIONAL",
        "parent_code": None,
    },
    {
        "id": "a0000000-0000-4000-8000-000000000001",
        "code": "LIMA",
        "name": "Lima",
        "level": "DEPARTAMENTAL",
        "parent_code": "NACIONAL",
    },
    {
        "id": "a0000000-0000-4000-8000-000000000002",
        "code": "AREQUIPA",
        "name": "Arequipa",
        "level": "DEPARTAMENTAL",
        "parent_code": "NACIONAL",
    },
    {
        "id": "c0000000-0000-4000-8000-000000000001",
        "code": "CAP_LIMA_CENTRO",
        "name": "Lima Centro",
        "level": "CAPITULO",
        "parent_code": "LIMA",
    },
    {
        "id": "c0000000-0000-4000-8000-000000000002",
        "code": "CAP_LIMA_NORTE",
        "name": "Lima Norte",
        "level": "CAPITULO",
        "parent_code": "LIMA",
    },
    {
        "id": "c0000000-0000-4000-8000-000000000003",
        "code": "CAP_AREQUIPA_SUR",
        "name": "Arequipa Sur",
        "level": "CAPITULO",
        "parent_code": "AREQUIPA",
    },
]

SEED_USERS: list[dict] = [
    {
        "id": "11111111-1111-4111-8111-111111111111",
        "email": "admin@votochain.demo",
        "role": "ADMIN_ELECTORAL",
        "full_name": "Administrador Electoral Demo",
        "password_key": "admin",
    },
    {
        "id": "22222222-2222-4222-8222-222222222222",
        "email": "personero@votochain.demo",
        "role": "PERSONERO",
        "full_name": "Personero Auditor Demo",
        "password_key": "personero",
    },
]

_VOTERS: list[tuple[str, str, str, str]] = [
    ("1", "LIMA", "CAP_LIMA_CENTRO"),
    ("2", "LIMA", "CAP_LIMA_CENTRO"),
    ("3", "LIMA", "CAP_LIMA_NORTE"),
    ("4", "AREQUIPA", "CAP_AREQUIPA_SUR"),
    ("5", "LIMA", "CAP_LIMA_CENTRO"),
    ("6", "AREQUIPA", "CAP_AREQUIPA_SUR"),
]
for _index, _department, _chapter in _VOTERS:
    SEED_USERS.append(
        {
            "id": f"33333333-3333-4333-8333-33333333333{_index}",
            "email": f"votante{_index}@votochain.demo",
            "role": "VOTANTE",
            "full_name": f"Votante Demo {_index}",
            "password_key": "votante",
            "colegiado": {
                "id": f"f0000000-0000-4000-8000-00000000000{_index}",
                "full_name": f"Colegiado Ficticio {_index}",
                "fictional_dni": f"0000000{_index}",
                "cip_code": f"CIP-DEMO-000{_index}",
                "department_code": _department,
                "chapter_code": _chapter,
            },
        }
    )

SEED_ELECTION_ID = "e1000000-0000-4000-8000-000000000001"
SEED_ELECTION_NAME = "Elecciones Generales CIP 2026 (Demo)"
SEED_ELECTION_DESCRIPTION = (
    "Eleccion academica con datos ficticios (sin relacion con el CIP real), alineada al "
    "escenario demo del contrato. Los votos se emiten desde la billetera del votante "
    "directamente al contrato; el backend no recibe ni almacena selecciones."
)
SEED_ELECTION_START = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)
SEED_ELECTION_END = datetime(2026, 12, 20, 22, 0, tzinfo=UTC)


def _option(option_id: str, name: str, number: int, color: str, candidate_prefix: str) -> dict:
    return {
        "id": option_id,
        "name": name,
        "number": number,
        "color": color,
        "candidates": [
            f"{candidate_prefix} - Candidato Ficticio A",
            f"{candidate_prefix} - Candidato Ficticio B",
        ],
    }


SEED_BALLOTS: list[dict] = [
    {
        "id": "b0000000-0000-4000-8000-000000000001",
        "title": "Consejo Nacional",
        "scope": "NACIONAL",
        "position": 1,
        "jurisdiction_code": None,
        "description": "Cedula nacional: aplica a todos los colegiados (demo).",
        "options": [
            _option(
                "01000000-0000-4000-8000-000000000001",
                "Lista 1 - Ingeniería Digital",
                1,
                "#1D4ED8",
                "Nacional Lista 1",
            ),
            _option(
                "01000000-0000-4000-8000-000000000002",
                "Lista 2 - Renovación Gremial",
                2,
                "#B91C1C",
                "Nacional Lista 2",
            ),
            _option(
                "01000000-0000-4000-8000-000000000003",
                "Lista 3 - Unidad Colegiada",
                3,
                "#047857",
                "Nacional Lista 3",
            ),
        ],
    },
    {
        "id": "b0000000-0000-4000-8000-000000000002",
        "title": "Consejo Departamental - Lima",
        "scope": "DEPARTAMENTAL",
        "position": 2,
        "jurisdiction_code": "LIMA",
        "description": "Cedula departamental: aplica a colegiados del departamento Lima (demo).",
        "options": [
            _option(
                "02000000-0000-4000-8000-000000000001",
                "Lista 1 - Lima Íntegra",
                1,
                "#1D4ED8",
                "Departamental Lima Lista 1",
            ),
            _option(
                "02000000-0000-4000-8000-000000000002",
                "Lista 2 - Lima Progresa",
                2,
                "#B45309",
                "Departamental Lima Lista 2",
            ),
        ],
    },
    {
        "id": "b0000000-0000-4000-8000-000000000003",
        "title": "Capítulo - Lima Centro",
        "scope": "CAPITULO",
        "position": 3,
        "jurisdiction_code": "CAP_LIMA_CENTRO",
        "description": "Cedula de capitulo: aplica a colegiados del Capitulo Lima Centro (demo).",
        "options": [
            _option(
                "03000000-0000-4000-8000-000000000001",
                "Lista 1 - Centro Unido",
                1,
                "#0F766E",
                "Capitulo Lima Centro Lista 1",
            ),
            _option(
                "03000000-0000-4000-8000-000000000002",
                "Lista 2 - Centro Técnico",
                2,
                "#7C3AED",
                "Capitulo Lima Centro Lista 2",
            ),
        ],
    },
]

# IDs de opciones frecuentes en pruebas/documentacion
SEED_OPTION_NACIONAL_1 = SEED_BALLOTS[0]["options"][0]["id"]
SEED_OPTION_DEPARTAMENTAL_LIMA_1 = SEED_BALLOTS[1]["options"][0]["id"]
SEED_OPTION_CAPITULO_LIMA_CENTRO_1 = SEED_BALLOTS[2]["options"][0]["id"]

_SEED_CANDIDATE_NS = uuid.UUID("6f1d7c1e-2a49-4d1b-9a56-0c6b7e8f9a10")


def demo_candidate_id(option_id: str, position: int) -> str:
    return str(uuid.uuid5(_SEED_CANDIDATE_NS, f"candidate:{option_id}:{position}"))


@lru_cache(maxsize=8)
def _hash_cached(password: str) -> str:
    return hash_password(password)


def resolve_seed_passwords() -> dict[str, str]:
    configured = {
        "admin": settings.seed_admin_password,
        "personero": settings.seed_personero_password,
        "votante": settings.seed_votante_password,
    }
    if settings.environment == "production":
        missing = [key for key, value in configured.items() if not value]
        if missing:
            raise RuntimeError(
                "En produccion el seed demo exige SEED_ADMIN_PASSWORD, SEED_PERSONERO_PASSWORD "
                f"y SEED_VOTANTE_PASSWORD (faltan: {', '.join(missing)}). No ejecute el seed demo "
                "en produccion si no corresponde."
            )
        resolved = configured
    else:
        resolved = {key: (configured[key] or DEMO_PASSWORDS[key]) for key in DEMO_PASSWORDS}
    for key, value in resolved.items():
        if len(value) < 8:
            raise RuntimeError(f"La clave demo para {key} debe tener al menos 8 caracteres")
    return resolved


def _ballot_applies_to_colegiado(ballot: dict, profile: dict) -> bool:
    if ballot["scope"] == "NACIONAL":
        return True
    if ballot["scope"] == "DEPARTAMENTAL":
        return ballot["jurisdiction_code"] == profile["department_code"]
    return ballot["jurisdiction_code"] == profile["chapter_code"]


async def seed_demo(session: AsyncSession) -> dict[str, int]:
    """Ejecuta el seed idempotente. Devuelve contadores de elementos creados en esta corrida."""
    created = {
        "jurisdictions": 0,
        "users": 0,
        "colegiados": 0,
        "elections": 0,
        "ballots": 0,
        "lists": 0,
        "list_entries": 0,
        "roll_entries": 0,
        "eligibilities": 0,
    }

    jurisdiction_ids: dict[str, str] = {}
    for spec in SEED_JURISDICTIONS:
        existing = await session.scalar(select(Jurisdiction).where(Jurisdiction.code == spec["code"]))
        if existing is None:
            existing = await session.get(Jurisdiction, spec["id"])
        if existing is None:
            existing = Jurisdiction(
                id=spec["id"],
                code=spec["code"],
                name=spec["name"],
                level=spec["level"],
                parent_code=spec["parent_code"],
                chain_jurisdiction_id=bytes32_from_public_id(spec["id"]),
            )
            session.add(existing)
            await session.flush()
            created["jurisdictions"] += 1
        jurisdiction_ids[spec["code"]] = existing.id
    await session.flush()

    passwords = resolve_seed_passwords()
    admin_id: str | None = None
    colegiados_by_email: dict[str, Colegiado] = {}
    for spec in SEED_USERS:
        existing = await session.scalar(select(User).where(func.lower(User.email) == spec["email"]))
        if existing is None:
            user_id = spec["id"]
            if await session.get(User, user_id) is not None:
                user_id = str(uuid.uuid4())
            existing = User(
                id=user_id,
                email=spec["email"],
                password_hash=_hash_cached(passwords[spec["password_key"]]),
                role=spec["role"],
                status=UserStatus.ACTIVO.value,
                full_name=spec["full_name"],
            )
            session.add(existing)
            await session.flush()
            created["users"] += 1
        if spec["role"] == "ADMIN_ELECTORAL":
            admin_id = existing.id
        profile = spec.get("colegiado")
        if profile is not None:
            colegiado = await session.scalar(select(Colegiado).where(Colegiado.user_id == existing.id))
            if colegiado is None:
                dni = profile["fictional_dni"]
                cip = profile["cip_code"]
                if await session.scalar(select(Colegiado.id).where(Colegiado.fictional_dni == dni)):
                    dni = f"{int(dni) + 9000:08d}"
                if await session.scalar(select(Colegiado.id).where(Colegiado.cip_code == cip)):
                    cip = f"{cip}-{str(uuid.uuid4())[:4].upper()}"
                colegiado_id = profile["id"]
                if await session.get(Colegiado, colegiado_id) is not None:
                    colegiado_id = str(uuid.uuid4())
                colegiado = Colegiado(
                    id=colegiado_id,
                    user_id=existing.id,
                    full_name=profile["full_name"],
                    fictional_dni=dni,
                    cip_code=cip,
                    department_code=profile["department_code"],
                    chapter_code=profile["chapter_code"],
                    status=UserStatus.ACTIVO.value,
                )
                session.add(colegiado)
                await session.flush()
                created["colegiados"] += 1
            colegiados_by_email[spec["email"]] = colegiado

    election = await session.get(Election, SEED_ELECTION_ID)
    if election is None:
        election = Election(
            id=SEED_ELECTION_ID,
            name=SEED_ELECTION_NAME,
            description=SEED_ELECTION_DESCRIPTION,
            start_at=SEED_ELECTION_START,
            end_at=SEED_ELECTION_END,
            chain_election_id=bytes32_from_public_id(SEED_ELECTION_ID),
            chain_id=settings.chain_id,
            contract_address=settings.contract_address or None,
            chain_registered=False,
            chain_status=None,
            created_by=admin_id,
        )
        session.add(election)
        await session.flush()
        created["elections"] += 1

    ballots: list[Ballot] = []
    for spec in SEED_BALLOTS:
        ballot = await session.get(Ballot, spec["id"])
        if ballot is None:
            ballot_id = spec["id"]
            if await session.scalar(
                select(Ballot.id).where(Ballot.chain_ballot_id == bytes32_from_public_id(ballot_id))
            ):
                ballot_id = str(uuid.uuid4())
            jurisdiction_code = spec["jurisdiction_code"]
            jurisdiction_chain_id = (
                ZERO_BYTES32
                if jurisdiction_code is None
                else bytes32_from_public_id(jurisdiction_ids[jurisdiction_code])
            )
            ballot = Ballot(
                id=ballot_id,
                election_id=election.id,
                title=spec["title"],
                description=spec["description"],
                scope=spec["scope"],
                position=spec["position"],
                jurisdiction_code=jurisdiction_code,
                jurisdiction_chain_id=jurisdiction_chain_id,
                chain_ballot_id=bytes32_from_public_id(ballot_id),
                chain_registered=False,
            )
            session.add(ballot)
            await session.flush()
            created["ballots"] += 1
        ballots.append(ballot)

        for option in spec["options"]:
            option_id = option["id"]
            if await session.get(ElectoralList, option_id) is not None:
                continue
            option_jurisdiction_code = spec["jurisdiction_code"]
            option_jurisdiction_chain_id = (
                ZERO_BYTES32
                if option_jurisdiction_code is None
                else bytes32_from_public_id(jurisdiction_ids[option_jurisdiction_code])
            )
            electoral_list = ElectoralList(
                id=option_id,
                election_id=election.id,
                ballot_id=ballot.id,
                name=option["name"],
                number=option["number"],
                jurisdiction_code=option_jurisdiction_code,
                jurisdiction_chain_id=option_jurisdiction_chain_id,
                color=option["color"],
                chain_list_id=bytes32_from_public_id(option_id),
                chain_registered=False,
            )
            session.add(electoral_list)
            await session.flush()
            created["lists"] += 1
            for position, candidate_name in enumerate(option["candidates"], start=1):
                session.add(
                    Candidate(
                        id=demo_candidate_id(option_id, position),
                        list_id=electoral_list.id,
                        full_name=candidate_name,
                        position=position,
                    )
                )
                created["list_entries"] += 1
    await session.flush()

    ballot_specs_by_id = {spec["id"]: spec for spec in SEED_BALLOTS}
    for spec in SEED_USERS:
        profile = spec.get("colegiado")
        if profile is None:
            continue
        colegiado = colegiados_by_email[spec["email"]]
        roll = await session.scalar(
            select(RollEntry).where(
                RollEntry.election_id == election.id,
                RollEntry.participant_id == colegiado.id,
            )
        )
        if roll is not None:
            continue
        roll = RollEntry(
            id=str(uuid.uuid5(_SEED_CANDIDATE_NS, f"roll:{election.id}:{colegiado.id}")),
            election_id=election.id,
            participant_id=colegiado.id,
            chain_registered=False,
            credential_status="NO_EMITIDA",
            created_by=admin_id,
        )
        session.add(roll)
        await session.flush()
        created["roll_entries"] += 1
        for ballot in ballots:
            spec_for_ballot = ballot_specs_by_id.get(ballot.id)
            if spec_for_ballot is None or not _ballot_applies_to_colegiado(spec_for_ballot, profile):
                continue
            session.add(
                Eligibility(
                    id=str(uuid.uuid5(_SEED_CANDIDATE_NS, f"eligibility:{roll.id}:{ballot.id}")),
                    roll_entry_id=roll.id,
                    election_id=election.id,
                    ballot_id=ballot.id,
                    jurisdiction_chain_id=ballot.jurisdiction_chain_id,
                    status=EligibilityStatus.NO_HABILITADA.value,
                )
            )
            created["eligibilities"] += 1
    await session.flush()

    if any(created.values()):
        record_audit(
            session,
            action="DEMO_SEEDED",
            entity_type="system",
            entity_id=election.id,
            election_id=election.id,
            actor_role="SYSTEM",
            details={"created": created},
        )
    await session.commit()
    return created


async def _main() -> None:
    engine = create_async_engine(settings.database_url)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    try:
        async with factory() as session:
            summary = await seed_demo(session)
    finally:
        await engine.dispose()
    print(
        json.dumps(
            {
                "seed": "ok",
                "created": summary,
                "election_id": SEED_ELECTION_ID,
                "accounts": [{"email": spec["email"], "role": spec["role"]} for spec in SEED_USERS],
            },
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    asyncio.run(_main())
