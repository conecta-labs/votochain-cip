import pytest
from eth_utils import keccak

from app.core.chain_ids import ZERO_BYTES32, bytes32_from_public_id
from app.models import Election
from app.scripts.seed_demo import (
    SEED_BALLOTS,
    SEED_ELECTION_ID,
    SEED_ELECTION_NAME,
    SEED_OPTION_NACIONAL_1,
)
from tests.helpers import (
    API,
    SEED_PARTICIPANT_1,
    VOTANTE1_ADDR,
    VOTANTE1_KEY,
    admin_headers,
    link_wallet,
    login,
)

LIMA_JURISDICTION_ID = "a0000000-0000-4000-8000-000000000001"
LIMA_CENTRO_CHAPTER_ID = "c0000000-0000-4000-8000-000000000001"


async def _create_election(client, headers, name="Eleccion de prueba") -> dict:
    response = await client.post(
        f"{API}/admin/elections",
        headers=headers,
        json={"name": name, "description": "Metadata de prueba"},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def _create_ballot(client, headers, election_id, title, scope, jurisdiction_code=None) -> dict:
    body = {"title": title, "scope": scope}
    if jurisdiction_code is not None:
        body["jurisdiction_code"] = jurisdiction_code
    response = await client.post(f"{API}/admin/elections/{election_id}/ballots", headers=headers, json=body)
    assert response.status_code == 201, response.text
    return response.json()


async def _create_list(client, headers, ballot_id, **payload) -> dict:
    body = {
        "name": "Lista de prueba",
        "number": 1,
        "candidates": [{"full_name": "Candidato Ficticio X"}],
    }
    body.update(payload)
    return await client.post(f"{API}/admin/ballots/{ballot_id}/lists", headers=headers, json=body)


@pytest.mark.asyncio
async def test_create_jurisdiction_validations(client) -> None:
    headers = await admin_headers(client)
    created = await client.post(
        f"{API}/admin/jurisdictions",
        headers=headers,
        json={
            "code": "ICA",
            "name": "Departamento Ica (ficticio)",
            "level": "DEPARTAMENTAL",
            "parent_code": "NACIONAL",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["code"] == "ICA"

    listed = await client.get(f"{API}/admin/jurisdictions", headers=headers)
    assert listed.status_code == 200
    by_code = {item["code"]: item for item in listed.json()}
    assert by_code["ICA"]["chain_jurisdiction_id"] == "0x" + keccak(text=by_code["ICA"]["id"]).hex()
    # El seed conserva los chain ids del escenario demo del contrato
    assert by_code["LIMA"]["chain_jurisdiction_id"] == "0x" + keccak(text=LIMA_JURISDICTION_ID).hex()

    duplicate = await client.post(
        f"{API}/admin/jurisdictions",
        headers=headers,
        json={"code": "ICA", "name": "Otra", "level": "DEPARTAMENTAL", "parent_code": "NACIONAL"},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "JURISDICTION_CODE_EXISTS"

    wrong_parent = await client.post(
        f"{API}/admin/jurisdictions",
        headers=headers,
        json={
            "code": "CAP_ICA",
            "name": "Capitulo Ica",
            "level": "CAPITULO",
            "parent_code": "NACIONAL",
        },
    )
    assert wrong_parent.status_code == 422
    assert wrong_parent.json()["error"]["code"] == "JURISDICTION_LEVEL_INVALID"

    national_with_parent = await client.post(
        f"{API}/admin/jurisdictions",
        headers=headers,
        json={"code": "OTRO", "name": "Otro", "level": "NACIONAL", "parent_code": "NACIONAL"},
    )
    assert national_with_parent.status_code == 422


@pytest.mark.asyncio
async def test_create_users_validations_and_password_update(client) -> None:
    headers = await admin_headers(client)
    voter_payload = {
        "email": "nuevo.votante@votochain.demo",
        "password": "ClaveNueva2026!",
        "role": "VOTANTE",
        "colegiado": {
            "full_name": "Colegiado Ficticio Nueve",
            "fictional_dni": "00000009",
            "cip_code": "CIP-DEMO-0009",
            "department_code": "LIMA",
            "chapter_code": "CAP_LIMA_CENTRO",
        },
    }
    created = await client.post(f"{API}/admin/users", headers=headers, json=voter_payload)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["role"] == "VOTANTE"
    assert body["colegiado"]["cip_code"] == "CIP-DEMO-0009"
    assert body["wallet"] is None

    dup_email = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={
            **voter_payload,
            "colegiado": {
                **voter_payload["colegiado"],
                "fictional_dni": "00000010",
                "cip_code": "CIP-DEMO-0010",
            },
        },
    )
    assert dup_email.status_code == 409
    assert dup_email.json()["error"]["code"] == "USER_EMAIL_EXISTS"

    dup_dni = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={
            **voter_payload,
            "email": "otro@votochain.demo",
            "colegiado": {**voter_payload["colegiado"], "cip_code": "CIP-DEMO-0011"},
        },
    )
    assert dup_dni.status_code == 409
    assert dup_dni.json()["error"]["code"] == "COLEGIADO_DNI_EXISTS"

    no_colegiado = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={"email": "sin.perfil@votochain.demo", "password": "ClaveNueva2026!", "role": "VOTANTE"},
    )
    assert no_colegiado.status_code == 422
    admin_with_colegiado = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={**voter_payload, "email": "admin.dos@votochain.demo", "role": "ADMIN_ELECTORAL"},
    )
    assert admin_with_colegiado.status_code == 422

    bad_chapter = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={
            **voter_payload,
            "email": "mal.chapter@votochain.demo",
            "colegiado": {
                **voter_payload["colegiado"],
                "fictional_dni": "00000012",
                "cip_code": "CIP-DEMO-0012",
                "chapter_code": "CAP_AREQUIPA_SUR",
            },
        },
    )
    assert bad_chapter.status_code == 422
    assert bad_chapter.json()["error"]["code"] == "JURISDICTION_LEVEL_INVALID"

    new_headers = await login(client, "nuevo.votante@votochain.demo", "ClaveNueva2026!")
    user_id = (await client.get(f"{API}/auth/me", headers=new_headers)).json()["user"]["id"]
    changed = await client.patch(
        f"{API}/admin/users/{user_id}",
        headers=headers,
        json={"password": "OtraClave2026!", "full_name": "Colegiado Renombrado"},
    )
    assert changed.status_code == 200, changed.text
    old_login = await client.post(
        f"{API}/auth/login",
        json={"email": "nuevo.votante@votochain.demo", "password": "ClaveNueva2026!"},
    )
    assert old_login.status_code == 401
    await login(client, "nuevo.votante@votochain.demo", "OtraClave2026!")

    listed = await client.get(f"{API}/admin/users?role=VOTANTE", headers=headers)
    assert listed.status_code == 200
    assert all(item["role"] == "VOTANTE" for item in listed.json())
    assert len(listed.json()) == 7  # 6 del seed + 1 nuevo


@pytest.mark.asyncio
async def test_election_ballot_list_metadata_and_locks(client, session_factory) -> None:
    headers = await admin_headers(client)
    election = await _create_election(client, headers)
    election_id = election["id"]
    assert election["chain_election_id"] == "0x" + keccak(text=election_id).hex()
    assert election["chain_registered"] is False
    assert election["chain_status"] is None

    renamed = await client.patch(
        f"{API}/admin/elections/{election_id}",
        headers=headers,
        json={"name": "Eleccion de prueba renombrada"},
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Eleccion de prueba renombrada"

    bad_dates = await client.patch(
        f"{API}/admin/elections/{election_id}",
        headers=headers,
        json={"start_at": "2026-12-20T20:00:00Z", "end_at": "2026-12-20T19:00:00Z"},
    )
    assert bad_dates.status_code == 422

    # Validaciones de jurisdiccion en la cedula (la jurisdiccion vive en la cedula)
    nat_with_jur = await client.post(
        f"{API}/admin/elections/{election_id}/ballots",
        headers=headers,
        json={"title": "Mala", "scope": "NACIONAL", "jurisdiction_code": "LIMA"},
    )
    assert nat_with_jur.status_code == 422
    assert nat_with_jur.json()["error"]["code"] == "BALLOT_JURISDICTION_NOT_ALLOWED"
    dept_without = await client.post(
        f"{API}/admin/elections/{election_id}/ballots",
        headers=headers,
        json={"title": "Mala", "scope": "DEPARTAMENTAL"},
    )
    assert dept_without.status_code == 422
    assert dept_without.json()["error"]["code"] == "BALLOT_JURISDICTION_REQUIRED"
    dept_wrong_level = await client.post(
        f"{API}/admin/elections/{election_id}/ballots",
        headers=headers,
        json={"title": "Mala", "scope": "DEPARTAMENTAL", "jurisdiction_code": "CAP_LIMA_CENTRO"},
    )
    assert dept_wrong_level.status_code == 422
    assert dept_wrong_level.json()["error"]["code"] == "BALLOT_JURISDICTION_LEVEL_INVALID"

    national = await _create_ballot(client, headers, election_id, "Consejo Nacional", "NACIONAL")
    dept = await _create_ballot(
        client, headers, election_id, "Consejo Departamental - Lima", "DEPARTAMENTAL", "LIMA"
    )
    chapter = await _create_ballot(
        client, headers, election_id, "Capítulo - Lima Centro", "CAPITULO", "CAP_LIMA_CENTRO"
    )
    assert [b["position"] for b in (national, dept, chapter)] == [1, 2, 3]
    assert national["jurisdiction_chain_id"] == ZERO_BYTES32
    assert dept["jurisdiction_chain_id"] == "0x" + keccak(text=LIMA_JURISDICTION_ID).hex()
    assert chapter["jurisdiction_chain_id"] == "0x" + keccak(text=LIMA_CENTRO_CHAPTER_ID).hex()
    for ballot in (national, dept, chapter):
        assert ballot["chain_ballot_id"] == "0x" + keccak(text=ballot["id"]).hex()

    nat = await _create_list(
        client,
        headers,
        national["id"],
        name="Lista Nacional 1",
        number=1,
        color="#1D4ED8",
        candidates=[
            {"full_name": "Candidato Ficticio N1", "position": 1},
            {"full_name": "Candidato Ficticio N2", "position": 2},
        ],
    )
    assert nat.status_code == 201, nat.text
    nat_body = nat.json()
    assert nat_body["jurisdiction_chain_id"] == ZERO_BYTES32
    assert nat_body["chain_list_id"] == "0x" + keccak(text=nat_body["id"]).hex()
    assert len(nat_body["candidates"]) == 2
    assert nat_body["chain_registered"] is False

    nat_dup = await _create_list(client, headers, national["id"], name="Otra", number=1)
    assert nat_dup.status_code == 409
    assert nat_dup.json()["error"]["code"] == "LIST_NUMBER_EXISTS"

    # Las listas heredan la jurisdiccion de su cedula
    dep_lima = await _create_list(client, headers, dept["id"], name="Lista Lima 1", number=1)
    assert dep_lima.status_code == 201, dep_lima.text
    assert dep_lima.json()["jurisdiction_chain_id"] == "0x" + keccak(text=LIMA_JURISDICTION_ID).hex()
    cap_lima = await _create_list(client, headers, chapter["id"], name="Lista Cap Lima Centro 1", number=1)
    assert cap_lima.status_code == 201, cap_lima.text
    assert cap_lima.json()["jurisdiction_chain_id"] == "0x" + keccak(text=LIMA_CENTRO_CHAPTER_ID).hex()

    updated_list = await client.patch(
        f"{API}/admin/lists/{nat_body['id']}",
        headers=headers,
        json={"name": "Lista Nacional 1 editada", "color": "#047857"},
    )
    assert updated_list.status_code == 200
    assert updated_list.json()["name"] == "Lista Nacional 1 editada"

    updated_ballot = await client.patch(
        f"{API}/admin/ballots/{national['id']}",
        headers=headers,
        json={"title": "Consejo Nacional (ed)", "description": "desc"},
    )
    assert updated_ballot.status_code == 200

    detail = await client.get(f"{API}/elections/{election_id}", headers=headers)
    assert detail.status_code == 200
    assert len(detail.json()["ballots"]) == 3

    async with session_factory() as session:
        row = await session.get(Election, election_id)
        row.chain_registered = True
        await session.commit()
    locked_name = await client.patch(
        f"{API}/admin/elections/{election_id}",
        headers=headers,
        json={"name": "No permitido"},
    )
    assert locked_name.status_code == 409
    assert locked_name.json()["error"]["code"] == "ELECTION_LOCKED"

    async with session_factory() as session:
        row = await session.get(Election, election_id)
        row.chain_status = "Abierta"
        await session.commit()
    locked_everything = await client.patch(
        f"{API}/admin/elections/{election_id}",
        headers=headers,
        json={"description": "tampoco"},
    )
    assert locked_everything.status_code == 409
    assert locked_everything.json()["error"]["code"] == "ELECTION_LOCKED"
    locked_ballot = await client.patch(
        f"{API}/admin/ballots/{national['id']}",
        headers=headers,
        json={"description": "tampoco"},
    )
    assert locked_ballot.status_code == 409
    locked_list = await client.patch(
        f"{API}/admin/lists/{nat_body['id']}",
        headers=headers,
        json={"color": "#000000"},
    )
    assert locked_list.status_code == 409
    locked_roll = await client.post(
        f"{API}/admin/elections/{election_id}/roll",
        headers=headers,
        json={"participant_id": SEED_PARTICIPANT_1},
    )
    assert locked_roll.status_code == 409
    assert locked_roll.json()["error"]["code"] == "ELECTION_LOCKED"


@pytest.mark.asyncio
async def test_ballot_and_list_title_locked_after_registered(client, session_factory) -> None:
    from app.models import Ballot, ElectoralList

    headers = await admin_headers(client)
    election = await _create_election(client, headers)
    ballot = await _create_ballot(client, headers, election["id"], "Cedula X", "NACIONAL")
    created_list = await _create_list(client, headers, ballot["id"], name="Lista X", number=1)
    list_id = created_list.json()["id"]
    async with session_factory() as session:
        b = await session.get(Ballot, ballot["id"])
        b.chain_registered = True
        lst = await session.get(ElectoralList, list_id)
        lst.chain_registered = True
        await session.commit()

    locked_ballot = await client.patch(
        f"{API}/admin/ballots/{ballot['id']}", headers=headers, json={"title": "Otro titulo"}
    )
    assert locked_ballot.status_code == 409
    assert locked_ballot.json()["error"]["code"] == "BALLOT_LOCKED"
    desc_ok = await client.patch(
        f"{API}/admin/ballots/{ballot['id']}", headers=headers, json={"description": "Solo descripcion"}
    )
    assert desc_ok.status_code == 200
    locked_list = await client.patch(
        f"{API}/admin/lists/{list_id}", headers=headers, json={"name": "Otro nombre"}
    )
    assert locked_list.status_code == 409
    assert locked_list.json()["error"]["code"] == "LIST_LOCKED"


@pytest.mark.asyncio
async def test_roll_entry_creates_eligibility_and_participation_by_jurisdiction(
    client, session_factory
) -> None:
    headers = await admin_headers(client)
    election = await _create_election(client, headers, name="Eleccion padron")
    election_id = election["id"]
    national = await _create_ballot(client, headers, election_id, "Consejo Nacional", "NACIONAL")
    dept_lima = await _create_ballot(
        client, headers, election_id, "Consejo Departamental - Lima", "DEPARTAMENTAL", "LIMA"
    )
    dept_aqp = await _create_ballot(
        client, headers, election_id, "Consejo Departamental - Arequipa", "DEPARTAMENTAL", "AREQUIPA"
    )
    cap_centro = await _create_ballot(
        client, headers, election_id, "Capitulo - Lima Centro", "CAPITULO", "CAP_LIMA_CENTRO"
    )
    cap_aqp = await _create_ballot(
        client, headers, election_id, "Capitulo - Arequipa Sur", "CAPITULO", "CAP_AREQUIPA_SUR"
    )
    await _create_list(client, headers, national["id"], name="Nacional 1", number=1)
    await _create_list(client, headers, dept_lima["id"], name="Lima 1", number=1)
    await _create_list(client, headers, dept_aqp["id"], name="Arequipa 1", number=1)
    await _create_list(client, headers, cap_centro["id"], name="Cap Lima Centro 1", number=1)
    await _create_list(client, headers, cap_aqp["id"], name="Cap Arequipa Sur 1", number=1)

    missing = await client.post(
        f"{API}/admin/elections/{election_id}/roll",
        headers=headers,
        json={"participant_id": "00000000-0000-4000-8000-000000000000"},
    )
    assert missing.status_code == 404
    assert missing.json()["error"]["code"] == "COLEGIADO_NOT_FOUND"

    added = await client.post(
        f"{API}/admin/elections/{election_id}/roll",
        headers=headers,
        json={"participant_id": SEED_PARTICIPANT_1},
    )
    assert added.status_code == 201, added.text
    roll = added.json()
    assert roll["participant_id"] == SEED_PARTICIPANT_1
    assert roll["participant_chain_id"] == "0x" + keccak(text=SEED_PARTICIPANT_1).hex()
    assert roll["chain_registered"] is False
    assert roll["credential_status"] == "NO_EMITIDA"
    # Votante 1: Lima / Lima Centro -> solo 3 cedulas aplicables de 5
    assert len(roll["eligibilities"]) == 3
    by_ballot = {item["ballot_title"]: item for item in roll["eligibilities"]}
    assert set(by_ballot) == {
        "Consejo Nacional",
        "Consejo Departamental - Lima",
        "Capitulo - Lima Centro",
    }
    assert by_ballot["Consejo Nacional"]["status"] == "NO_HABILITADA"
    assert by_ballot["Consejo Nacional"]["jurisdiction_chain_id"] == ZERO_BYTES32
    assert (
        by_ballot["Consejo Departamental - Lima"]["jurisdiction_chain_id"]
        == "0x" + keccak(text=LIMA_JURISDICTION_ID).hex()
    )
    assert (
        by_ballot["Capitulo - Lima Centro"]["jurisdiction_chain_id"]
        == "0x" + keccak(text=LIMA_CENTRO_CHAPTER_ID).hex()
    )

    duplicate = await client.post(
        f"{API}/admin/elections/{election_id}/roll",
        headers=headers,
        json={"participant_id": SEED_PARTICIPANT_1},
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "ROLL_ENTRY_ALREADY_EXISTS"

    voter_headers = await login(client, "votante1@votochain.demo", "DemoVotante2026!")
    user_id = (await client.get(f"{API}/auth/me", headers=voter_headers)).json()["user"]["id"]
    blocked = await client.patch(
        f"{API}/admin/users/{user_id}",
        headers=headers,
        json={"department_code": "AREQUIPA", "chapter_code": "CAP_AREQUIPA_SUR"},
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "COLEGIADO_HAS_ROLL_ENTRIES"

    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    participation = await client.get(f"{API}/me/elections/{election_id}/participation", headers=voter_headers)
    assert participation.status_code == 200, participation.text
    body = participation.json()
    assert body["enrolled"] is True
    assert body["roll_entry_id"] == roll["id"]
    assert body["wallet"]["address"].lower() == VOTANTE1_ADDR
    names_by_ballot = {
        item["title"]: [option["name"] for option in item["options"]] for item in body["ballots"]
    }
    assert names_by_ballot == {
        "Consejo Nacional": ["Nacional 1"],
        "Consejo Departamental - Lima": ["Lima 1"],
        "Capitulo - Lima Centro": ["Cap Lima Centro 1"],
    }
    for item in body["ballots"]:
        assert item["blank_vote_chain_id"] == ZERO_BYTES32
        assert item["eligibility_status"] == "NO_HABILITADA"
        assert not ({"selection", "selected_list", "vote", "voto"} & set(item))

    roll_list = await client.get(f"{API}/admin/elections/{election_id}/roll", headers=headers)
    assert roll_list.status_code == 200
    assert roll_list.json()["total"] == 1
    assert roll_list.json()["items"][0]["wallet"]["address"].lower() == VOTANTE1_ADDR


@pytest.mark.asyncio
async def test_voter_from_other_jurisdiction_only_gets_applicable_ballots(client) -> None:
    # La semilla ya incluye a votante4 (Arequipa / Arequipa Sur) en el padron demo
    voter4 = await login(client, "votante4@votochain.demo", "DemoVotante2026!")
    participation = await client.get(f"{API}/me/elections/{SEED_ELECTION_ID}/participation", headers=voter4)
    assert participation.status_code == 200
    body = participation.json()
    # Solo aplica la cedula Nacional; las cedulas de Lima no son de su jurisdiccion
    assert [item["title"] for item in body["ballots"]] == ["Consejo Nacional"]
    assert [option["name"] for option in body["ballots"][0]["options"]] == [
        "Lista 1 - Ingeniería Digital",
        "Lista 2 - Renovación Gremial",
        "Lista 3 - Unidad Colegiada",
    ]


@pytest.mark.asyncio
async def test_seed_roll_entries_respect_jurisdiction_for_all_voters(client) -> None:
    headers = await admin_headers(client)
    roll = await client.get(f"{API}/admin/elections/{SEED_ELECTION_ID}/roll", headers=headers)
    assert roll.status_code == 200
    assert roll.json()["total"] == 6
    counts = sorted(len(item["eligibilities"]) for item in roll.json()["items"])
    assert counts == [1, 1, 2, 3, 3, 3]


@pytest.mark.asyncio
async def test_chapter_code_aliases_resolve_to_seed_chapters(client) -> None:
    """El frontend sugiere LIMA_CENTRO; el seed canonico es CAP_LIMA_CENTRO. Ambos funcionan."""
    headers = await admin_headers(client)
    created_user = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={
            "email": "alias.votante@votochain.demo",
            "password": "ClaveAlias2026!",
            "role": "VOTANTE",
            "colegiado": {
                "full_name": "Colegiado Alias",
                "fictional_dni": "00000020",
                "cip_code": "CIP-DEMO-0020",
                "department_code": "LIMA",
                "chapter_code": "LIMA_CENTRO",
            },
        },
    )
    assert created_user.status_code == 201, created_user.text
    assert created_user.json()["colegiado"]["chapter_code"] == "CAP_LIMA_CENTRO"

    election = await _create_election(client, headers, name="Eleccion alias")
    ballot = await _create_ballot(
        client, headers, election["id"], "Capitulo alias", "CAPITULO", "LIMA_CENTRO"
    )
    assert ballot["jurisdiction_code"] == "CAP_LIMA_CENTRO"
    assert ballot["jurisdiction_chain_id"] == "0x" + keccak(text=LIMA_CENTRO_CHAPTER_ID).hex()

    mismatch = await _create_ballot(client, headers, election["id"], "Capitulo mal", "CAPITULO", "LIMA_NORTE")
    # LIMA_NORTE existe pero pertenece a LIMA; se crea correctamente (es capitulo de Lima)
    assert mismatch["jurisdiction_code"] == "CAP_LIMA_NORTE"
    bad_user = await client.post(
        f"{API}/admin/users",
        headers=headers,
        json={
            "email": "alias.malo@votochain.demo",
            "password": "ClaveAlias2026!",
            "role": "VOTANTE",
            "colegiado": {
                "full_name": "Colegiado Mal",
                "fictional_dni": "00000021",
                "cip_code": "CIP-DEMO-0021",
                "department_code": "AREQUIPA",
                "chapter_code": "LIMA_CENTRO",
            },
        },
    )
    assert bad_user.status_code == 422
    assert bad_user.json()["error"]["code"] == "JURISDICTION_LEVEL_INVALID"


@pytest.mark.asyncio
async def test_seeded_election_catalog_for_voter(client) -> None:
    headers = await login(client, "votante1@votochain.demo", "DemoVotante2026!")
    elections = await client.get(f"{API}/elections", headers=headers)
    assert elections.status_code == 200
    assert any(item["id"] == SEED_ELECTION_ID for item in elections.json())

    detail = await client.get(f"{API}/elections/{SEED_ELECTION_ID}", headers=headers)
    assert detail.status_code == 200
    body = detail.json()
    assert body["name"] == SEED_ELECTION_NAME
    assert [b["title"] for b in body["ballots"]] == [
        "Consejo Nacional",
        "Consejo Departamental - Lima",
        "Capítulo - Lima Centro",
    ]
    assert body["chain_registered"] is False
    assert all(not ballot["chain_registered"] for ballot in body["ballots"])
    assert all(not option["chain_registered"] for ballot in body["ballots"] for option in ballot["lists"])

    participation = await client.get(f"{API}/me/elections/{SEED_ELECTION_ID}/participation", headers=headers)
    assert participation.status_code == 200
    counts = [len(item["options"]) for item in participation.json()["ballots"]]
    assert counts == [3, 2, 2]
    assert all(item["eligibility_status"] == "NO_HABILITADA" for item in participation.json()["ballots"])
    assert SEED_OPTION_NACIONAL_1 == SEED_BALLOTS[0]["options"][0]["id"]
    assert bytes32_from_public_id(SEED_ELECTION_ID) == body["chain_election_id"]
