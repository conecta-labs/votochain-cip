import pytest
from eth_utils import keccak
from sqlalchemy import select

from app.core.chain_ids import (
    BALLOT_SCOPE_TO_UINT8,
    ZERO_BYTES32,
    bytes32_from_public_id,
    is_bytes32,
    is_zero_bytes32,
)
from app.models import (
    Ballot,
    Candidate,
    Colegiado,
    Election,
    ElectoralList,
    Eligibility,
    Jurisdiction,
    RollEntry,
    User,
)
from app.scripts.seed_demo import SEED_ELECTION_ID, SEED_JURISDICTIONS


def test_bytes32_derivation_is_deterministic_keccak_of_public_id() -> None:
    public_id = "e1000000-0000-4000-8000-000000000001"
    value = bytes32_from_public_id(public_id)
    assert value == "0x" + keccak(text=public_id).hex()
    # Coincide con electionId publicado en contracts/exports/demo-seed.json
    assert value == "0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f"
    assert is_bytes32(value)
    assert len(value) == 66
    assert value == value.lower()
    assert bytes32_from_public_id(public_id) == value
    assert bytes32_from_public_id("otro-id") != value


def test_zero_bytes32_represents_blank_vote_and_national_scope() -> None:
    assert ZERO_BYTES32 == "0x" + "00" * 32
    assert is_zero_bytes32(ZERO_BYTES32)
    assert is_zero_bytes32(ZERO_BYTES32.upper().replace("0X", "0x"))
    assert not is_zero_bytes32(bytes32_from_public_id(SEED_ELECTION_ID))
    assert BALLOT_SCOPE_TO_UINT8 == {"NACIONAL": 0, "DEPARTAMENTAL": 1, "CAPITULO": 2}


@pytest.mark.asyncio
async def test_seeded_on_chain_ids_match_demo_seed_and_not_personal_data(session_factory) -> None:
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        jurisdictions = (await session.execute(select(Jurisdiction))).scalars().all()
        ballots = (await session.execute(select(Ballot))).scalars().all()
        lists = (await session.execute(select(ElectoralList))).scalars().all()
        candidates = (await session.execute(select(Candidate))).scalars().all()
        colegiados = (await session.execute(select(Colegiado))).scalars().all()
        users = (await session.execute(select(User))).scalars().all()
        rolls = (await session.execute(select(RollEntry))).scalars().all()
        eligibilities = (await session.execute(select(Eligibility))).scalars().all()

    assert election is not None
    assert election.name == "Elecciones Generales CIP 2026 (Demo)"
    assert election.chain_election_id == bytes32_from_public_id(election.id)
    assert election.chain_election_id == (
        "0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f"
    )
    assert election.chain_registered is False
    assert election.chain_status is None

    # Jurisdicciones: 6, cada una con chain_jurisdiction_id = keccak256(utf8(uuid))
    assert len(jurisdictions) == 6
    assert {item.code for item in jurisdictions} == {
        "NACIONAL",
        "LIMA",
        "AREQUIPA",
        "CAP_LIMA_CENTRO",
        "CAP_LIMA_NORTE",
        "CAP_AREQUIPA_SUR",
    }
    by_code = {item.code: item for item in jurisdictions}
    expected_ids = {item["code"]: item["id"] for item in SEED_JURISDICTIONS}
    for code, jurisdiction in by_code.items():
        assert jurisdiction.id == expected_ids[code]
        assert jurisdiction.chain_jurisdiction_id == bytes32_from_public_id(jurisdiction.id)
    # Coinciden con demo-seed.json (departamentos y capitulos con UUID hasheado)
    assert by_code["LIMA"].chain_jurisdiction_id == (
        "0x1fb5ab9d87f63bc28c55ee64ae267cea49b7b0d83b344099374905bf76417833"
    )
    assert by_code["CAP_LIMA_CENTRO"].chain_jurisdiction_id == (
        "0x9b37bbfaa9aa443a6380493c25fbf4cf55bc368c9b22d253c99a7b45beb49ec7"
    )

    assert [(b.title, b.scope) for b in sorted(ballots, key=lambda b: b.position)] == [
        ("Consejo Nacional", "NACIONAL"),
        ("Consejo Departamental - Lima", "DEPARTAMENTAL"),
        ("Capítulo - Lima Centro", "CAPITULO"),
    ]
    assert len(lists) == 7
    assert len(candidates) == 14
    assert len(rolls) == 6
    assert len(colegiados) == 6

    for ballot in ballots:
        assert ballot.chain_ballot_id == bytes32_from_public_id(ballot.id)
        assert is_bytes32(ballot.chain_ballot_id)
        if ballot.scope == "NACIONAL":
            assert ballot.jurisdiction_code is None
            assert ballot.jurisdiction_chain_id == ZERO_BYTES32
        else:
            assert ballot.jurisdiction_code is not None
            assert ballot.jurisdiction_chain_id == by_code[ballot.jurisdiction_code].chain_jurisdiction_id
    ballot_by_id = {ballot.id: ballot for ballot in ballots}
    national_chain_ids = {
        "0x337013995cc588a18ad548fe2d20f6f00f0735b6bb7b5b6fedd1336d088e7b13",
        "0x0e99bb33619fbc2329b4e64281d1b1f1bc020a1cc5f8457333c9682f26e2de58",
        "0x029089961102f588a4b6e96f973b690ea129ff0c6c975afd426d78ab2d13b05e",
    }
    assert {ballot.chain_ballot_id for ballot in ballots} == national_chain_ids

    for item in lists:
        ballot = ballot_by_id[item.ballot_id]
        assert item.chain_list_id == bytes32_from_public_id(item.id)
        assert is_bytes32(item.chain_list_id)
        # La opcion hereda la jurisdiccion de su cedula
        assert item.jurisdiction_code == ballot.jurisdiction_code
        assert item.jurisdiction_chain_id == ballot.jurisdiction_chain_id

    # Ningun bytes32 on-chain deriva de DNI, correo, nombre o codigo CIP
    on_chain_values: list[str] = [election.chain_election_id]
    on_chain_values += [item.chain_jurisdiction_id for item in jurisdictions]
    on_chain_values += [b.chain_ballot_id for b in ballots]
    on_chain_values += [item.chain_list_id for item in lists]
    derived_from_personal: set[str] = set()
    for colegiado in colegiados:
        for value in (
            colegiado.fictional_dni,
            colegiado.cip_code,
            colegiado.full_name,
        ):
            derived_from_personal.add("0x" + keccak(text=value).hex())
    for user in users:
        derived_from_personal.add("0x" + keccak(text=user.email).hex())
    assert not (set(on_chain_values) & derived_from_personal)

    # Los IDs publicos son UUID distintos
    ids = (
        [election.id]
        + [b.id for b in ballots]
        + [item.id for item in lists]
        + [j.id for j in jurisdictions]
        + [c.id for c in colegiados]
    )
    assert all(len(item) == 36 for item in ids)
    assert len(ids) == len(set(ids))

    # Elegibilidad: solo cedulas aplicables a la jurisdiccion del colegiado
    colegiado_by_id = {item.id: item for item in colegiados}
    by_roll: dict[str, list[Eligibility]] = {}
    for item in eligibilities:
        by_roll.setdefault(item.roll_entry_id, []).append(item)
    expected_ballot_titles = {
        "000000000001": {
            "Consejo Nacional",
            "Consejo Departamental - Lima",
            "Capítulo - Lima Centro",
        },
        "000000000002": {
            "Consejo Nacional",
            "Consejo Departamental - Lima",
            "Capítulo - Lima Centro",
        },
        "000000000003": {"Consejo Nacional", "Consejo Departamental - Lima"},
        "000000000004": {"Consejo Nacional"},
        "000000000005": {
            "Consejo Nacional",
            "Consejo Departamental - Lima",
            "Capítulo - Lima Centro",
        },
        "000000000006": {"Consejo Nacional"},
    }
    for roll in rolls:
        colegiado = colegiado_by_id[roll.participant_id]
        suffix = colegiado.id[-12:]
        applicable = by_roll.get(roll.id, [])
        assert {ballot_by_id[item.ballot_id].title for item in applicable} == expected_ballot_titles[suffix]
        for item in applicable:
            ballot = ballot_by_id[item.ballot_id]
            assert item.jurisdiction_chain_id == ballot.jurisdiction_chain_id
            assert item.status == "NO_HABILITADA"
        assert roll.chain_registered is False
        assert roll.credential_status == "NO_EMITIDA"
