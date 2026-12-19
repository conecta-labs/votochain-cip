import pytest
from httpx import AsyncClient

from app.core.security import create_access_token
from app.scripts.seed_demo import SEED_ELECTION_ID
from tests.helpers import (
    API,
    SEED_NATIONAL_LIST_1,
    admin_headers,
    personero_headers,
    votante_headers,
)

VOTER1_USER_ID = "33333333-3333-4333-8333-333333333331"


@pytest.mark.asyncio
async def test_protected_endpoints_require_token(client: AsyncClient) -> None:
    for method, path in [
        ("get", f"{API}/auth/me"),
        ("get", f"{API}/admin/users"),
        ("post", f"{API}/admin/elections"),
        ("get", f"{API}/wallet/status"),
        ("get", f"{API}/chain-operations"),
        ("get", f"{API}/audit/log"),
        ("get", f"{API}/elections"),
        ("get", f"{API}/elections/{SEED_ELECTION_ID}/results"),
    ]:
        response = await getattr(client, method)(path)
        assert response.status_code == 401, (method, path, response.text)
        assert response.json()["error"]["code"] == "AUTH_NOT_AUTHENTICATED"


@pytest.mark.asyncio
async def test_votante_cannot_access_admin_or_audit_endpoints(client: AsyncClient) -> None:
    headers = await votante_headers(client)
    forbidden = [
        ("get", f"{API}/admin/users"),
        ("post", f"{API}/admin/users"),
        ("get", f"{API}/admin/jurisdictions"),
        ("post", f"{API}/admin/elections"),
        ("patch", f"{API}/admin/elections/{SEED_ELECTION_ID}"),
        ("post", f"{API}/admin/elections/{SEED_ELECTION_ID}/ballots"),
        ("post", f"{API}/admin/elections/{SEED_ELECTION_ID}/roll"),
        ("get", f"{API}/admin/elections/{SEED_ELECTION_ID}/roll"),
        ("post", f"{API}/admin/elections/{SEED_ELECTION_ID}/operations"),
        ("post", f"{API}/chain-operations/00000000-0000-4000-8000-000000000000/tx"),
        ("get", f"{API}/chain-operations"),
        ("get", f"{API}/audit/log"),
        ("get", f"{API}/elections/{SEED_ELECTION_ID}/audit/events"),
    ]
    for method, path in forbidden:
        response = await getattr(client, method)(path, headers=headers)
        assert response.status_code == 403, (method, path, response.text)
        assert response.json()["error"]["code"] == "AUTH_FORBIDDEN"


@pytest.mark.asyncio
async def test_votante_can_read_catalog_and_participation(client: AsyncClient) -> None:
    headers = await votante_headers(client)
    assert (await client.get(f"{API}/elections", headers=headers)).status_code == 200
    detail = await client.get(f"{API}/elections/{SEED_ELECTION_ID}", headers=headers)
    assert detail.status_code == 200
    assert len(detail.json()["ballots"]) == 3
    participation = await client.get(f"{API}/me/elections/{SEED_ELECTION_ID}/participation", headers=headers)
    assert participation.status_code == 200, participation.text
    body = participation.json()
    assert body["enrolled"] is True
    assert body["credential_status"] == "NO_EMITIDA"
    assert len(body["ballots"]) == 3
    assert all(ballot["eligibility_status"] == "NO_HABILITADA" for ballot in body["ballots"])


@pytest.mark.asyncio
async def test_personero_can_read_audit_and_operations_but_not_mutate(
    client: AsyncClient,
) -> None:
    headers = await personero_headers(client)
    assert (await client.get(f"{API}/chain-operations", headers=headers)).status_code == 200
    assert (await client.get(f"{API}/audit/log", headers=headers)).status_code == 200
    assert (await client.get(f"{API}/elections/{SEED_ELECTION_ID}", headers=headers)).status_code == 200
    # La eleccion demo aun no esta registrada en cadena: resultados -> 409 explicito
    not_registered = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=headers)
    assert not_registered.status_code == 409
    assert not_registered.json()["error"]["code"] == "ELECTION_NOT_REGISTERED"

    must_forbid = [
        ("post", f"{API}/admin/elections"),
        ("post", f"{API}/admin/users"),
        ("post", f"{API}/admin/jurisdictions"),
        ("patch", f"{API}/admin/elections/{SEED_ELECTION_ID}"),
        ("post", f"{API}/admin/elections/{SEED_ELECTION_ID}/roll"),
        ("post", f"{API}/admin/elections/{SEED_ELECTION_ID}/operations"),
        ("post", f"{API}/chain-operations/00000000-0000-4000-8000-000000000000/tx"),
        ("post", f"{API}/chain-operations/00000000-0000-4000-8000-000000000000/verify"),
        ("post", f"{API}/chain-operations/00000000-0000-4000-8000-000000000000/retry"),
        ("get", f"{API}/me/elections/{SEED_ELECTION_ID}/participation"),
    ]
    for method, path in must_forbid:
        response = await getattr(client, method)(path, headers=headers)
        assert response.status_code == 403, (method, path, response.text)
        assert response.json()["error"]["code"] == "AUTH_FORBIDDEN"


@pytest.mark.asyncio
async def test_admin_can_read_and_create_metadata(client: AsyncClient) -> None:
    headers = await admin_headers(client)
    assert (await client.get(f"{API}/admin/users", headers=headers)).status_code == 200
    assert (await client.get(f"{API}/admin/jurisdictions", headers=headers)).status_code == 200
    assert (
        await client.get(f"{API}/admin/elections/{SEED_ELECTION_ID}/roll", headers=headers)
    ).status_code == 200
    assert (await client.get(f"{API}/chain-operations", headers=headers)).status_code == 200
    assert (await client.get(f"{API}/audit/log", headers=headers)).status_code == 200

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


@pytest.mark.asyncio
async def test_forged_jwt_role_claim_is_ignored_for_authorization(client: AsyncClient) -> None:
    # Token valido del votante pero con claim de rol falsificado ADMIN_ELECTORAL
    forged, _ = create_access_token(user_id=VOTER1_USER_ID, role="ADMIN_ELECTORAL")
    response = await client.get(f"{API}/admin/users", headers={"Authorization": f"Bearer {forged}"})
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "AUTH_FORBIDDEN"


@pytest.mark.asyncio
async def test_admin_can_manage_operations_requires_valid_target(client: AsyncClient) -> None:
    headers = await admin_headers(client)
    response = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "EMITIR_CREDENCIAL",
            "idempotency_key": "falta-participant-id",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "OPERATION_TARGET_INVALID"

    bad_list = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "REGISTRAR_LISTA",
            "idempotency_key": "llave-con-ballot-de-mas",
            "list_id": SEED_NATIONAL_LIST_1,
            "ballot_id": "a1c2e3f4-5b6d-4a7c-8e9f-0a1b2c3d4e5f",
        },
    )
    assert bad_list.status_code == 422
    assert bad_list.json()["error"]["code"] == "OPERATION_TARGET_INVALID"
