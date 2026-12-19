from datetime import timedelta

import pytest
from eth_utils import to_checksum_address
from sqlalchemy import func, select

from app.chain.errors import ChainUnavailableError
from app.core.time import utcnow
from app.models import (
    AuditLog,
    ChallengeStatus,
    Election,
    Eligibility,
    RollEntry,
    WalletAddress,
    WalletChallenge,
    WalletLink,
    WalletLinkStatus,
)
from app.scripts.seed_demo import SEED_ELECTION_ID
from tests.fakes import FakeChainClient
from tests.helpers import (
    API,
    SEED_PARTICIPANT_1,
    VOTANTE1_ADDR,
    VOTANTE1_KEY,
    VOTANTE2_ADDR,
    VOTANTE2_KEY,
    VOTANTE_PASSWORD,
    link_wallet,
    login,
    sign_message,
    votante_headers,
)


async def _challenge(client, headers, address: str):
    response = await client.post(f"{API}/wallet/challenge", headers=headers, json={"address": address})
    return response


async def _verify(client, headers, challenge: dict, private_key: str, address: str | None = None):
    return await client.post(
        f"{API}/wallet/verify",
        headers=headers,
        json={
            "challenge_id": challenge["challenge_id"],
            "address": address or challenge["address"],
            "signature": sign_message(private_key, challenge["message"]),
        },
    )


async def _audit_count(session_factory, action: str) -> int:
    async with session_factory() as session:
        return int(
            await session.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == action))
            or 0
        )


@pytest.mark.asyncio
async def test_challenge_verify_and_status_flow(client, session_factory) -> None:
    headers = await votante_headers(client)
    before = await client.get(f"{API}/wallet/status", headers=headers)
    assert before.status_code == 200
    assert before.json()["wallet"] is None
    assert before.json()["locked_for_changes"] is False

    challenge_response = await _challenge(client, headers, VOTANTE1_ADDR)
    assert challenge_response.status_code == 201, challenge_response.text
    challenge = challenge_response.json()
    assert challenge["address"] == to_checksum_address(VOTANTE1_ADDR)
    assert len(challenge["nonce"]) == 64
    assert challenge["ttl_seconds"] == 300
    assert VOTANTE1_ADDR in challenge["message"].lower()
    assert "No es una transaccion ni un voto." in challenge["message"]

    pending = await client.get(f"{API}/wallet/status", headers=headers)
    assert pending.json()["pending_challenge"]["id"] == challenge["challenge_id"]

    # Firma de otra clave: se rechaza sin consumir el desafio
    wrong_signature = await _verify(client, headers, challenge, VOTANTE2_KEY)
    assert wrong_signature.status_code == 400
    assert wrong_signature.json()["error"]["code"] == "WALLET_SIGNATURE_INVALID"

    verified = await _verify(client, headers, challenge, VOTANTE1_KEY)
    assert verified.status_code == 200, verified.text
    body = verified.json()
    assert body["wallet"]["address"] == to_checksum_address(VOTANTE1_ADDR)
    assert body["replaced_address"] is None

    status = await client.get(f"{API}/wallet/status", headers=headers)
    assert status.json()["wallet"]["address"] == to_checksum_address(VOTANTE1_ADDR)
    assert status.json()["pending_challenge"] is None
    me = await client.get(f"{API}/auth/me", headers=headers)
    assert me.json()["wallet"]["address"] == to_checksum_address(VOTANTE1_ADDR)

    async with session_factory() as session:
        links = (await session.execute(select(WalletLink))).scalars().all()
        registry = (await session.execute(select(WalletAddress))).scalars().all()
        challenge_row = await session.get(WalletChallenge, challenge["challenge_id"])
    assert len(links) == 1
    assert links[0].status == WalletLinkStatus.ACTIVA and links[0].address == VOTANTE1_ADDR
    assert len(registry) == 1 and registry[0].first_user_id == links[0].user_id
    assert challenge_row.status == ChallengeStatus.CONSUMIDO and challenge_row.used_at is not None
    assert await _audit_count(session_factory, "WALLET_CHALLENGE_CREATED") == 1
    assert await _audit_count(session_factory, "WALLET_LINKED") == 1


@pytest.mark.asyncio
async def test_reused_challenge_is_rejected_and_audited(client, session_factory) -> None:
    headers = await votante_headers(client)
    challenge = (await _challenge(client, headers, VOTANTE1_ADDR)).json()
    payload = {
        "challenge_id": challenge["challenge_id"],
        "address": challenge["address"],
        "signature": sign_message(VOTANTE1_KEY, challenge["message"]),
    }
    first = await client.post(f"{API}/wallet/verify", headers=headers, json=payload)
    assert first.status_code == 200
    second = await client.post(f"{API}/wallet/verify", headers=headers, json=payload)
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "WALLET_CHALLENGE_ALREADY_USED"

    async with session_factory() as session:
        links = (await session.execute(select(WalletLink))).scalars().all()
    assert len(links) == 1 and links[0].status == "ACTIVA"
    assert await _audit_count(session_factory, "WALLET_CHALLENGE_REUSED_REJECTED") == 1


@pytest.mark.asyncio
async def test_expired_challenge_is_rejected_marked_expired_and_audited(client, session_factory) -> None:
    headers = await votante_headers(client)
    challenge = (await _challenge(client, headers, VOTANTE1_ADDR)).json()
    async with session_factory() as session:
        row = await session.get(WalletChallenge, challenge["challenge_id"])
        row.expires_at = utcnow() - timedelta(seconds=1)
        await session.commit()

    first = await _verify(client, headers, challenge, VOTANTE1_KEY)
    assert first.status_code == 409
    assert first.json()["error"]["code"] == "WALLET_CHALLENGE_EXPIRED"
    second = await _verify(client, headers, challenge, VOTANTE1_KEY)
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "WALLET_CHALLENGE_EXPIRED"

    async with session_factory() as session:
        row = await session.get(WalletChallenge, challenge["challenge_id"])
        links = (await session.execute(select(WalletLink))).scalars().all()
    assert row.status == ChallengeStatus.EXPIRADO
    assert links == []
    assert await _audit_count(session_factory, "WALLET_CHALLENGE_EXPIRED_REJECTED") == 2


@pytest.mark.asyncio
async def test_address_mismatch_rejected_and_new_challenge_replaces_previous(client, session_factory) -> None:
    headers = await votante_headers(client)
    first = (await _challenge(client, headers, VOTANTE1_ADDR)).json()
    # Direccion del cuerpo distinta a la del desafio
    mismatch = await client.post(
        f"{API}/wallet/verify",
        headers=headers,
        json={
            "challenge_id": first["challenge_id"],
            "address": VOTANTE2_ADDR,
            "signature": sign_message(VOTANTE2_KEY, first["message"]),
        },
    )
    assert mismatch.status_code == 409
    assert mismatch.json()["error"]["code"] == "WALLET_ADDRESS_MISMATCH"

    second = (await _challenge(client, headers, VOTANTE2_ADDR)).json()
    assert second["challenge_id"] != first["challenge_id"]
    async with session_factory() as session:
        first_row = await session.get(WalletChallenge, first["challenge_id"])
    assert first_row.status == ChallengeStatus.REEMPLAZADO

    stale = await _verify(client, headers, first, VOTANTE1_KEY)
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "WALLET_CHALLENGE_REPLACED"

    ok = await _verify(client, headers, second, VOTANTE2_KEY)
    assert ok.status_code == 200
    assert ok.json()["wallet"]["address"] == to_checksum_address(VOTANTE2_ADDR)


@pytest.mark.asyncio
async def test_address_belongs_to_single_identity_forever(client, session_factory) -> None:
    voter1 = await votante_headers(client, 1)
    voter2_headers = await login(client, "votante2@votochain.demo", VOTANTE_PASSWORD)
    admin = await login(client, "admin@votochain.demo", "DemoAdmin2026!")

    linked = await link_wallet(client, voter1, VOTANTE1_KEY)
    assert linked["wallet"]["address"] == to_checksum_address(VOTANTE1_ADDR)

    # Otro usuario no puede pedir desafio para una direccion ya asignada
    blocked = await _challenge(client, voter2_headers, VOTANTE1_ADDR)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "WALLET_ADDRESS_IN_USE"

    # Mismo usuario, misma direccion ya activa
    already = await _challenge(client, voter1, VOTANTE1_ADDR)
    assert already.status_code == 409
    assert already.json()["error"]["code"] == "WALLET_ALREADY_LINKED"

    # Admin revoca el vinculo del votante 1
    voter1_id = (await client.get(f"{API}/auth/me", headers=voter1)).json()["user"]["id"]
    revoked = await client.delete(f"{API}/admin/users/{voter1_id}/wallet?reason=prueba", headers=admin)
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["address"] == to_checksum_address(VOTANTE1_ADDR)
    assert (await client.get(f"{API}/wallet/status", headers=voter1)).json()["wallet"] is None

    # La direccion sigue perteneciendo al votante 1: otro usuario no puede usarla
    still_blocked = await _challenge(client, voter2_headers, VOTANTE1_ADDR)
    assert still_blocked.status_code == 409
    assert still_blocked.json()["error"]["code"] == "WALLET_ADDRESS_IN_USE"

    # El mismo votante 1 si puede volver a vincular su direccion
    relinked = await link_wallet(client, voter1, VOTANTE1_KEY)
    assert relinked["wallet"]["address"] == to_checksum_address(VOTANTE1_ADDR)

    # Votante 2 vincula su propia direccion
    linked2 = await link_wallet(client, voter2_headers, VOTANTE2_KEY)
    assert linked2["wallet"]["address"] == to_checksum_address(VOTANTE2_ADDR)

    async with session_factory() as session:
        links = (await session.execute(select(WalletLink).order_by(WalletLink.created_at))).scalars().all()
        registry = (await session.execute(select(WalletAddress))).scalars().all()
    assert len(registry) == 2
    assert sorted(item.status for item in links) == ["ACTIVA", "ACTIVA", "REVOCADA"]
    assert await _audit_count(session_factory, "WALLET_REVOKED") == 1


@pytest.mark.asyncio
async def test_replacement_without_open_election_replaces_active_link(client, session_factory) -> None:
    headers = await votante_headers(client)
    first = await link_wallet(client, headers, VOTANTE1_KEY)

    challenge = (await _challenge(client, headers, VOTANTE2_ADDR)).json()
    verified = await _verify(client, headers, challenge, VOTANTE2_KEY)
    assert verified.status_code == 200, verified.text
    body = verified.json()
    assert body["wallet"]["address"] == to_checksum_address(VOTANTE2_ADDR)
    assert body["replaced_address"] == to_checksum_address(VOTANTE1_ADDR)

    status = await client.get(f"{API}/wallet/status", headers=headers)
    assert status.json()["wallet"]["address"] == to_checksum_address(VOTANTE2_ADDR)

    async with session_factory() as session:
        links = (await session.execute(select(WalletLink).order_by(WalletLink.created_at))).scalars().all()
        registry = (await session.execute(select(WalletAddress))).scalars().all()
    assert len(links) == 2
    assert links[0].address == VOTANTE1_ADDR.lower() and links[0].status == "REEMPLAZADA"
    assert links[0].ended_at is not None
    assert links[1].address == VOTANTE2_ADDR.lower() and links[1].status == "ACTIVA"
    assert links[0].user_id == links[1].user_id
    assert len(registry) == 2
    assert {item.first_user_id for item in registry} == {links[0].user_id}
    assert first["wallet"]["address"] != body["wallet"]["address"]
    assert await _audit_count(session_factory, "WALLET_REPLACED") == 1


@pytest.mark.asyncio
async def test_replacement_blocked_while_election_open_live(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await votante_headers(client)
    await link_wallet(client, headers, VOTANTE1_KEY)

    # La cadena informa Abierta (aunque el cache local aun diga Cerrada): manda la cadena
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        election.chain_registered = True
        election.contract_address = fake_chain.settings.contract_address
        election.chain_status = "Cerrada"
        await session.commit()
    election_chain_id = "0x" + "00" * 32
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        fake_chain.statuses[election.chain_election_id] = "Abierta"
        election_chain_id = election.chain_election_id

    blocked = await _challenge(client, headers, VOTANTE2_ADDR)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "WALLET_CHANGE_BLOCKED_ELECTION_OPEN"

    # Tambien se bloquea al verificar un desafio emitido antes de la apertura
    fake_chain.statuses[election_chain_id] = "Preparacion"
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        election.chain_status = "Preparacion"
        await session.commit()
    pending = (await _challenge(client, headers, VOTANTE2_ADDR)).json()
    fake_chain.statuses[election_chain_id] = "Abierta"
    rejected = await _verify(client, headers, pending, VOTANTE2_KEY)
    assert rejected.status_code == 409
    assert rejected.json()["error"]["code"] == "WALLET_CHANGE_BLOCKED_ELECTION_OPEN"
    async with session_factory() as session:
        row = await session.get(WalletChallenge, pending["challenge_id"])
        links = (await session.execute(select(WalletLink))).scalars().all()
    assert row.status == ChallengeStatus.PENDIENTE  # no se consumio
    assert len([item for item in links if item.status == "ACTIVA"]) == 1

    # Estado live Abierta -> el endpoint de estado informa bloqueo
    status = await client.get(f"{API}/wallet/status", headers=headers)
    assert status.json()["locked_for_changes"] is True
    assert status.json()["lock_reason"] in ("ELECTION_OPEN", "CHAIN_BINDING")

    # La cadena cierra: el reemplazo vuelve a permitirse (con el mismo desafio aun vigente)
    fake_chain.statuses[election_chain_id] = "Cerrada"
    ok = await _verify(client, headers, pending, VOTANTE2_KEY)
    assert ok.status_code == 200, ok.text
    assert ok.json()["replaced_address"] == to_checksum_address(VOTANTE1_ADDR)


@pytest.mark.asyncio
async def test_replacement_blocked_when_identity_has_chain_binding(client, session_factory) -> None:
    headers = await votante_headers(client)
    await link_wallet(client, headers, VOTANTE1_KEY)

    async with session_factory() as session:
        roll = await session.scalar(select(RollEntry).where(RollEntry.participant_id == SEED_PARTICIPANT_1))
        eligibility = await session.scalar(
            select(Eligibility).where(Eligibility.roll_entry_id == roll.id).limit(1)
        )
        eligibility.status = "HABILITADA"
        await session.commit()

    blocked = await _challenge(client, headers, VOTANTE2_ADDR)
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "WALLET_CHANGE_BLOCKED_CHAIN_BINDING"

    status = await client.get(f"{API}/wallet/status", headers=headers)
    assert status.json()["locked_for_changes"] is True
    assert status.json()["lock_reason"] == "CHAIN_BINDING"

    voter1_id = (await client.get(f"{API}/auth/me", headers=headers)).json()["user"]["id"]
    admin = await login(client, "admin@votochain.demo", "DemoAdmin2026!")
    revoke = await client.delete(f"{API}/admin/users/{voter1_id}/wallet", headers=admin)
    assert revoke.status_code == 409
    assert revoke.json()["error"]["code"] == "WALLET_CHANGE_BLOCKED_CHAIN_BINDING"


@pytest.mark.asyncio
async def test_replacement_fails_closed_if_chain_unavailable_for_registered_election(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await votante_headers(client)
    await link_wallet(client, headers, VOTANTE1_KEY)
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        election.chain_registered = True
        election.contract_address = fake_chain.settings.contract_address
        election.chain_status = "Preparacion"
        await session.commit()
    fake_chain.fail = ChainUnavailableError("RPC caido")

    response = await _challenge(client, headers, VOTANTE2_ADDR)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "CHAIN_UNAVAILABLE"

    # Primer vinculo (sin vinculo previo) no requiere verificar ventana de reemplazo
    voter2_headers = await login(client, "votante3@votochain.demo", VOTANTE_PASSWORD)
    first_link = await _challenge(client, voter2_headers, "0x90F79bf6EB2c4f870365E785982E1f101E93b906")
    assert first_link.status_code == 201


@pytest.mark.asyncio
async def test_challenge_requires_authentication_and_valid_address(client) -> None:
    anonymous = await client.post(f"{API}/wallet/challenge", json={"address": VOTANTE1_ADDR})
    assert anonymous.status_code == 401

    headers = await votante_headers(client)
    invalid = await _challenge(client, headers, "0x1234")
    assert invalid.status_code == 422
    assert invalid.json()["error"]["code"] == "VALIDATION_ERROR"
