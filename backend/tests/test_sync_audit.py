from datetime import timedelta

import pytest
from eth_utils import keccak
from sqlalchemy import func, select

from app.core.time import utcnow
from app.models import AuditLog, ChainEvent, ChainIndexState, ChainOperation, Election
from app.scripts.seed_demo import SEED_BALLOTS, SEED_ELECTION_ID, SEED_OPTION_NACIONAL_1
from app.services.audit_service import FORBIDDEN_KEY_FRAGMENTS
from app.workers.chain_sync import run_sync_cycle
from tests.fakes import FakeChainClient
from tests.helpers import (
    API,
    SEED_PARTICIPANT_1,
    VOTANTE1_ADDR,
    VOTANTE1_EMAIL,
    VOTANTE1_KEY,
    VOTANTE_PASSWORD,
    admin_headers,
    attach_event,
    link_wallet,
    login,
    personero_headers,
    prepare_operation,
    run_operation,
    tx_hash_for,
    votante_headers,
)

NATIONAL = SEED_BALLOTS[0]


def _assert_no_forbidden_keys(value) -> None:
    if isinstance(value, dict):
        for key, item in value.items():
            for fragment in FORBIDDEN_KEY_FRAGMENTS:
                assert fragment not in str(key).lower(), f"Clave prohibida en auditoria: {key}"
            _assert_no_forbidden_keys(item)
    elif isinstance(value, list):
        for item in value:
            _assert_no_forbidden_keys(item)


@pytest.mark.asyncio
async def test_worker_cycle_verifies_due_pending_operation_and_syncs_status(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    await run_operation(client, headers, fake_chain, "REGISTRAR_ELECCION", "reg-el")
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)

    op = await prepare_operation(
        client,
        headers,
        "HABILITAR_PARTICIPANTE",
        "hab-worker",
        participant_id=SEED_PARTICIPANT_1,
    )
    # Adjuntar tx sin recibo: queda pendiente con reintento
    pending = await client.post(
        f"{API}/chain-operations/{op['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash_for("hab-worker-tx")},
    )
    assert pending.status_code == 200
    assert pending.json()["status"] == "pending"

    # El recibo aparece; forzamos que el reintento este vencido y ejecutamos un ciclo del worker
    await attach_event(client, headers, fake_chain, op, tx_label="hab-worker-tx", attach=False)
    async with session_factory() as session:
        stored = await session.get(ChainOperation, op["id"])
        stored.next_retry_at = utcnow() - timedelta(seconds=5)
        await session.commit()

    # Retraso tambien el estado cacheado para comprobar que el worker lo refresca desde la cadena
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        election.chain_status = "Preparacion"
        await session.commit()
    fake_chain.statuses[op["call"]["args"][0]] = "Abierta"

    stats = await run_sync_cycle(session_factory, fake_chain)
    assert stats["operations_processed"] == 1
    assert stats["statuses_changed"] == 1

    async with session_factory() as session:
        stored = await session.get(ChainOperation, op["id"])
        election = await session.get(Election, SEED_ELECTION_ID)
        events = (await session.execute(select(ChainEvent))).scalars().all()
    assert stored.status == "confirmed"
    assert stored.event_name == "VoterRegistered"
    assert election.chain_status == "Abierta"
    assert election.chain_status_synced_at is not None
    assert {event.event_name for event in events} >= {"ElectionCreated", "VoterRegistered"}

    # Segundo ciclo sin cambios: no reprocesa ni duplica
    stats2 = await run_sync_cycle(session_factory, fake_chain)
    assert stats2["operations_processed"] == 0
    async with session_factory() as session:
        assert await session.scalar(select(func.count()).select_from(ChainEvent)) == len(events)


@pytest.mark.asyncio
async def test_event_scan_is_incremental_idempotent_and_vote_projection_is_anonymous_metadata(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    await run_operation(client, headers, fake_chain, "REGISTRAR_ELECCION", "reg-el")
    election_chain_id = "0x" + keccak(text=SEED_ELECTION_ID).hex()
    ballot_chain_id = "0x" + keccak(text=NATIONAL["id"]).hex()
    list_chain_id = "0x" + keccak(text=SEED_OPTION_NACIONAL_1).hex()
    participant1_chain = "0x" + keccak(text=SEED_PARTICIPANT_1).hex()
    participant2_chain = "0x" + keccak(text="44444444-4444-4444-8444-444444444442").hex()
    zero = "0x" + "00" * 32
    fake_chain.block_number_value = 1010
    tx_vote1 = tx_hash_for("voto-1")
    tx_vote2 = tx_hash_for("voto-2")
    tx_open = tx_hash_for("apertura-extra")
    tx_other_election = tx_hash_for("otra-eleccion")

    vote1 = {
        "name": "VoteCast",
        "args": {
            "electionId": election_chain_id,
            "ballotId": ballot_chain_id,
            "voterId": participant1_chain,
            "optionId": list_chain_id,
        },
        "transactionHash": tx_vote1,
        "logIndex": 4,
        "blockNumber": hex(1005),
        "blockHash": "0x" + "cd" * 32,
    }
    fake_chain.event_logs = [
        vote1,
        dict(vote1),  # mismo (txHash, logIndex): no debe duplicarse
        {
            "name": "VoteCast",
            "args": {
                "electionId": election_chain_id,
                "ballotId": ballot_chain_id,
                "voterId": participant2_chain,
                "optionId": zero,
            },
            "transactionHash": tx_vote2,
            "logIndex": 0,
            "blockNumber": hex(1006),
            "blockHash": "0x" + "ef" * 32,
        },
        {
            "name": "VoteCast",
            "args": {
                "electionId": "0x" + "77" * 32,
                "ballotId": ballot_chain_id,
                "voterId": participant2_chain,
                "optionId": zero,
            },
            "transactionHash": tx_other_election,
            "logIndex": 0,
            "blockNumber": hex(1007),
            "blockHash": "0x" + "12" * 32,
        },
        {
            "name": "ElectionOpened",
            "args": {"electionId": election_chain_id, "openedAt": 1_800_000_000},
            "transactionHash": tx_open,
            "logIndex": 7,
            "blockNumber": hex(1008),
            "blockHash": "0x" + "34" * 32,
        },
    ]

    stats = await run_sync_cycle(session_factory, fake_chain)
    assert stats["events_indexed"] == 3  # vote1 + voto en blanco + ElectionOpened

    async with session_factory() as session:
        events = (await session.execute(select(ChainEvent))).scalars().all()
        state = await session.scalar(select(ChainIndexState))
        votes = [item for item in events if item.event_name == "VoteCast"]
        assert state.last_indexed_block == 1010
    assert len(votes) == 2
    assert state.election_id == SEED_ELECTION_ID
    assert tx_other_election not in {event.tx_hash for event in events}
    assert all(event.event_name in {"ElectionCreated", "VoteCast", "ElectionOpened"} for event in events)

    by_tx = {vote.tx_hash: vote for vote in votes}
    v1 = by_tx[tx_vote1]
    v2 = by_tx[tx_vote2]
    assert (v1.log_index, v1.block_number) == (4, 1005)
    assert (v2.log_index, v2.block_number) == (0, 1006)
    assert v1.election_chain_id == election_chain_id
    assert v1.ballot_chain_id == ballot_chain_id
    assert v1.list_chain_id == list_chain_id
    assert v2.list_chain_id == zero
    assert set(v1.args) == {"electionId", "ballotId", "optionId", "es_blanco"}
    assert v1.args["es_blanco"] is False
    assert v2.args["es_blanco"] is True
    # La proyeccion de VoteCast no guarda voterId, wallet ni datos personales
    dumped = str(v1.args) + str(v2.args)
    assert participant1_chain not in dumped and participant2_chain not in dumped
    assert VOTANTE1_ADDR not in dumped
    assert "00000001" not in dumped
    assert "voterId" not in v1.args and "wallet" not in v1.args

    # Re-ejecutar el ciclo no re-escanea ni duplica eventos
    stats2 = await run_sync_cycle(session_factory, fake_chain)
    assert stats2["events_indexed"] == 0
    async with session_factory() as session:
        total_events = await session.scalar(select(func.count()).select_from(ChainEvent))
    assert total_events == len(events)

    # Endpoint de auditoria: solo ADMIN/PERSONERO, proyeccion NO autoritativa
    personero = await personero_headers(client)
    for role_headers in (headers, personero):
        response = await client.get(
            f"{API}/elections/{SEED_ELECTION_ID}/audit/events?event_name=VoteCast",
            headers=role_headers,
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["authoritative"] is False
        assert body["source"] == "proyeccion_local_de_eventos_onchain"
        assert body["total"] == 2
        assert [item["tx_hash"] for item in body["items"]] == [tx_vote2, tx_vote1]
        assert body["items"][0]["args"]["es_blanco"] is True
        assert body["items"][1]["log_index"] == 4
        assert body["items"][1]["block_number"] == 1005
        assert all(
            set(item["args"]) == {"electionId", "ballotId", "optionId", "es_blanco"} for item in body["items"]
        )
        text = response.text.lower()
        for forbidden in ("voterid", "participantid", "wallet", "00000001", "votante1@", "dni"):
            assert forbidden not in text

    all_events = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/audit/events", headers=headers)
    assert all_events.status_code == 200
    assert all_events.json()["total"] == len(events)

    # VOTANTE no puede consultar la proyeccion de auditoria
    voter = await votante_headers(client)
    forbidden = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/audit/events", headers=voter)
    assert forbidden.status_code == 403

    # Solo eventos de la eleccion consultada
    other = await client.get(
        f"{API}/elections/{SEED_ELECTION_ID}/audit/events?event_name=ElectionOpened",
        headers=headers,
    )
    assert other.status_code == 200
    assert other.json()["total"] == 1
    assert other.json()["items"][0]["tx_hash"] == tx_open


@pytest.mark.asyncio
async def test_audit_log_endpoint_lists_sanitized_events_and_filters(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    admin = await admin_headers(client)
    personero = await personero_headers(client)
    voter = await votante_headers(client)
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    await run_operation(client, admin, fake_chain, "REGISTRAR_ELECCION", "reg-el")

    forbidden = await client.get(f"{API}/audit/log", headers=voter)
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["code"] == "AUTH_FORBIDDEN"

    for role_headers in (admin, personero):
        response = await client.get(f"{API}/audit/log?limit=200", headers=role_headers)
        assert response.status_code == 200, response.text
        body = response.json()
        actions = {item["action"] for item in body["items"]}
        assert {
            "AUTH_LOGIN",
            "WALLET_CHALLENGE_CREATED",
            "WALLET_LINKED",
            "OPERATION_CREATED",
            "OPERATION_CONFIRMED",
        } <= actions
        assert body["total"] >= len(body["items"])
        for item in body["items"]:
            _assert_no_forbidden_keys(item["details"])
            assert "password_hash" not in item
        dumped = response.text
        for secret_like in ("DemoAdmin2026!", "DemoVotante2026!", "signature", "DemoPersonero2026!"):
            assert secret_like not in dumped

    confirmed = await client.get(
        f"{API}/audit/log?action=OPERATION_CONFIRMED&limit=10&offset=0", headers=admin
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["total"] == 1
    assert confirmed.json()["items"][0]["details"]["event_name"] == "ElectionCreated"
    assert confirmed.json()["items"][0]["actor_role"] == "SYSTEM"

    page = await client.get(f"{API}/audit/log?limit=2&offset=1", headers=admin)
    assert page.status_code == 200
    assert len(page.json()["items"]) == 2
    assert page.json()["limit"] == 2 and page.json()["offset"] == 1

    async with session_factory() as session:
        stored = (await session.execute(select(AuditLog))).scalars().all()
    assert stored
    for item in stored:
        _assert_no_forbidden_keys(item.details)
