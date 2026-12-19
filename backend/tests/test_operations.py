from datetime import timedelta

import pytest
from eth_utils import keccak
from sqlalchemy import func, select

from app.chain.errors import ChainUnavailableError
from app.core.chain_ids import ZERO_BYTES32
from app.core.config import settings
from app.core.time import utcnow
from app.models import (
    AuditLog,
    Ballot,
    ChainEvent,
    ChainOperation,
    Election,
    ElectoralList,
    RollEntry,
)
from app.scripts.seed_demo import (
    SEED_BALLOTS,
    SEED_ELECTION_ID,
    SEED_ELECTION_NAME,
    SEED_OPTION_NACIONAL_1,
)
from app.services.sync_service import run_pending_verifications
from tests.fakes import ADMIN_ADDR, OTHER_ADDR, FakeChainClient
from tests.helpers import (
    API,
    SEED_PARTICIPANT_1,
    VOTANTE1_ADDR,
    VOTANTE1_EMAIL,
    VOTANTE1_KEY,
    VOTANTE_PASSWORD,
    admin_headers,
    attach_event,
    event_args_for,
    link_wallet,
    login,
    prepare_operation,
    run_operation,
    tx_hash_for,
)

NATIONAL = SEED_BALLOTS[0]
LIMA_JURISDICTION_ID = "a0000000-0000-4000-8000-000000000001"
LIMA_CENTRO_CHAPTER_ID = "c0000000-0000-4000-8000-000000000001"


def _chain(text: str) -> str:
    return "0x" + keccak(text=text).hex()


async def _register_election(client, headers, fake: FakeChainClient, key: str = "reg-el") -> dict:
    result = await run_operation(client, headers, fake, "REGISTRAR_ELECCION", key)
    assert result["status"] == "confirmed", result
    return result


async def _register_ballot(
    client, headers, fake: FakeChainClient, key: str = "reg-ced", ballot: dict | None = None
) -> dict:
    ballot = ballot or NATIONAL
    op = await prepare_operation(client, headers, "REGISTRAR_CEDULA", key, ballot_id=ballot["id"])
    result, _ = await attach_event(client, headers, fake, op, tx_label=f"{key}-tx")
    assert result["status"] == "confirmed", result
    return result


async def _register_option(
    client, headers, fake: FakeChainClient, key: str = "reg-opt", option_id: str = SEED_OPTION_NACIONAL_1
) -> dict:
    op = await prepare_operation(client, headers, "REGISTRAR_LISTA", key, list_id=option_id)
    result, _ = await attach_event(client, headers, fake, op, tx_label=f"{key}-tx")
    assert result["status"] == "confirmed", result
    return result


async def _register_voter(
    client, headers, fake: FakeChainClient, key: str = "reg-vot", participant_id: str = SEED_PARTICIPANT_1
) -> dict:
    op = await prepare_operation(
        client, headers, "HABILITAR_PARTICIPANTE", key, participant_id=participant_id
    )
    result, _ = await attach_event(client, headers, fake, op, tx_label=f"{key}-tx")
    assert result["status"] == "confirmed", result
    return result


async def _issue_credential(client, headers, fake: FakeChainClient, key: str = "emit") -> dict:
    op = await prepare_operation(client, headers, "EMITIR_CREDENCIAL", key, participant_id=SEED_PARTICIPANT_1)
    result, _ = await attach_event(client, headers, fake, op, tx_label=f"{key}-tx")
    assert result["status"] == "confirmed", result
    return result


async def _ready_for_open(client, headers, fake: FakeChainClient) -> dict:
    election_op = await _register_election(client, headers, fake, "reg-el")
    await _register_ballot(client, headers, fake, "reg-ced", NATIONAL)
    await _register_option(client, headers, fake, "reg-opt", SEED_OPTION_NACIONAL_1)
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    await _register_voter(client, headers, fake, "reg-vot", SEED_PARTICIPANT_1)
    await _issue_credential(client, headers, fake, "emit-cred")
    return {"voter_headers": voter_headers, "election_op": election_op}


@pytest.mark.asyncio
async def test_create_operation_is_idempotent_and_pending_until_receipt(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    url = f"{API}/admin/elections/{SEED_ELECTION_ID}/operations"

    first = await client.post(
        url,
        headers=headers,
        json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "reg-el-1"},
    )
    assert first.status_code == 201, first.text
    op = first.json()
    assert op["status"] == "pending"
    assert op["tx_hash"] is None
    assert op["idempotent_replay"] is False
    call = op["call"]
    election = (await client.get(f"{API}/elections/{SEED_ELECTION_ID}", headers=headers)).json()
    assert call["function"] == "createElection"
    assert call["signature"] == "createElection(bytes32,string)"
    assert call["args"] == [election["chain_election_id"], SEED_ELECTION_NAME]
    assert call["contract_address"] == settings.contract_address
    assert call["chain_id"] == settings.chain_id
    assert call["data"] == fake_chain.encode_function(call["function"], call["args"])
    assert call["data"].startswith("0x") and len(call["data"]) > 10
    assert election["chain_election_id"] == "0x" + keccak(text=SEED_ELECTION_ID).hex()

    replay = await client.post(
        url,
        headers=headers,
        json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "reg-el-1"},
    )
    assert replay.status_code == 200
    assert replay.json()["id"] == op["id"]
    assert replay.json()["idempotent_replay"] is True

    conflict = await client.post(
        url,
        headers=headers,
        json={
            "operation_type": "REGISTRAR_CEDULA",
            "idempotency_key": "reg-el-1",
            "ballot_id": NATIONAL["id"],
        },
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "IDEMPOTENCY_KEY_CONFLICT"

    duplicate = await client.post(
        url, headers=headers, json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "reg-el-2"}
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "OPERATION_ALREADY_EXISTS"

    listing = await client.get(f"{API}/chain-operations", headers=headers)
    assert listing.status_code == 200
    assert listing.json()["total"] == 1
    assert listing.json()["items"][0]["id"] == op["id"]

    tx_hash = tx_hash_for("sin-recibo")
    attached = await client.post(
        f"{API}/chain-operations/{op['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash},
    )
    assert attached.status_code == 200, attached.text
    pending = attached.json()
    assert pending["status"] == "pending"
    assert pending["tx_hash"] == tx_hash
    assert pending["attempts"] == 1
    assert pending["last_error_code"] == "TX_NOT_FOUND"
    assert pending["next_retry_at"] is not None
    assert pending["confirmed_at"] is None
    assert pending["failure_code"] is None

    async with session_factory() as session:
        election_row = await session.get(Election, SEED_ELECTION_ID)
        assert election_row.chain_registered is False
        assert election_row.chain_status is None
        assert await session.scalar(select(func.count()).select_from(ChainEvent)) == 0
        assert (
            await session.scalar(
                select(func.count()).select_from(AuditLog).where(AuditLog.action == "OPERATION_CONFIRMED")
            )
            == 0
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(AuditLog).where(AuditLog.action == "OPERATION_TX_ATTACHED")
            )
            == 1
        )

    bad_hash = await client.post(
        f"{API}/chain-operations/{op['id']}/tx", headers=headers, json={"tx_hash": "0x1234"}
    )
    assert bad_hash.status_code == 422
    assert bad_hash.json()["error"]["code"] == "VALIDATION_ERROR"


@pytest.mark.asyncio
async def test_confirmation_requires_receipt_event_target_and_authorized_emitter(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    op_url = f"{API}/admin/elections/{SEED_ELECTION_ID}/operations"

    not_registered = await client.post(
        op_url,
        headers=headers,
        json={
            "operation_type": "REGISTRAR_CEDULA",
            "idempotency_key": "cedula-temprana",
            "ballot_id": NATIONAL["id"],
        },
    )
    assert not_registered.status_code == 409
    assert not_registered.json()["error"]["code"] == "ELECTION_NOT_REGISTERED"

    # 1) Emisor no autorizado (rol ADMIN_ELECTORAL_ROLE requerido para createElection)
    op1 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-unauth")
    failed_unauth, _ = await attach_event(
        client, headers, fake_chain, op1, tx_label="tx-unauth", from_addr=OTHER_ADDR
    )
    assert failed_unauth["status"] == "failed"
    assert failed_unauth["failure_code"] == "EMITTER_NOT_AUTHORIZED"
    assert failed_unauth["tx_from"] == OTHER_ADDR
    assert failed_unauth["block_number"] == 1000
    assert fake_chain.role_calls[-1] == (settings.chain_admin_role, OTHER_ADDR)

    retried = await client.post(f"{API}/chain-operations/{op1['id']}/retry", headers=headers)
    assert retried.status_code == 200
    assert retried.json()["status"] == "failed"
    assert retried.json()["failure_code"] == "EMITTER_NOT_AUTHORIZED"

    # 2) Recibo exitoso sin evento esperado
    op2 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-no-event")
    failed_event, _ = await attach_event(
        client, headers, fake_chain, op2, tx_label="tx-no-event", omit_event=True
    )
    assert failed_event["status"] == "failed"
    assert failed_event["failure_code"] == "EVENT_NOT_FOUND"

    # 3) Contrato destino incorrecto
    op3 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-wrong-to")
    failed_target, _ = await attach_event(
        client, headers, fake_chain, op3, tx_label="tx-wrong-to", to_addr=OTHER_ADDR
    )
    assert failed_target["status"] == "failed"
    assert failed_target["failure_code"] == "TX_TARGET_MISMATCH"

    # 4) Transaccion revertida
    op4 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-reverted")
    failed_reverted, _ = await attach_event(
        client, headers, fake_chain, op4, tx_label="tx-reverted", status=0
    )
    assert failed_reverted["status"] == "failed"
    assert failed_reverted["failure_code"] == "TX_REVERTED"

    # 5) Evento con identificador distinto (spoof)
    op5 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-spoof")
    failed_spoof, _ = await attach_event(
        client,
        headers,
        fake_chain,
        op5,
        tx_label="tx-spoof",
        event_args={"electionId": "0x" + "99" * 32, "name": SEED_ELECTION_NAME},
    )
    assert failed_spoof["status"] == "failed"
    assert failed_spoof["failure_code"] == "EVENT_NOT_FOUND"

    # 5b) Recibo que no corresponde al txHash solicitado
    op5b = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-tx-mismatch")
    tx_mismatch = tx_hash_for("tx-mismatch")
    fake_chain.add_receipt(
        tx_mismatch,
        logs=[
            {
                "name": "ElectionCreated",
                "args": {"electionId": op5b["call"]["args"][0], "name": SEED_ELECTION_NAME},
            }
        ],
    )
    fake_chain.receipts[tx_mismatch]["transactionHash"] = "0x" + "ee" * 32
    mismatch_response = await client.post(
        f"{API}/chain-operations/{op5b['id']}/tx", headers=headers, json={"tx_hash": tx_mismatch}
    )
    assert mismatch_response.status_code == 200
    assert mismatch_response.json()["status"] == "failed"
    assert mismatch_response.json()["failure_code"] == "TX_HASH_MISMATCH"

    async with session_factory() as session:
        election_row = await session.get(Election, SEED_ELECTION_ID)
        assert election_row.chain_registered is False
        assert election_row.chain_status is None
        assert await session.scalar(select(func.count()).select_from(ChainEvent)) == 0

    # 6) Confirmacion valida: recibo + evento + chainId + contrato + emisor autorizado
    op6 = await prepare_operation(client, headers, "REGISTRAR_ELECCION", "el-ok")
    confirmed, tx_ok = await attach_event(client, headers, fake_chain, op6, tx_label="tx-ok")
    assert confirmed["status"] == "confirmed", confirmed
    assert confirmed["failure_code"] is None
    assert confirmed["last_error_code"] is None
    assert confirmed["event_name"] == "ElectionCreated"
    assert confirmed["tx_from"] == ADMIN_ADDR
    assert confirmed["block_number"] == 1000
    assert confirmed["log_index"] == 0
    assert confirmed["confirmed_at"] is not None
    assert confirmed["attempts"] == 1
    assert fake_chain.role_calls[-1] == (settings.chain_admin_role, ADMIN_ADDR)

    async with session_factory() as session:
        election_row = await session.get(Election, SEED_ELECTION_ID)
        assert election_row.chain_registered is True
        assert election_row.chain_registered_tx_hash == tx_ok
        assert election_row.chain_status == "Preparacion"
        events = (await session.execute(select(ChainEvent))).scalars().all()
        assert len(events) == 1
        assert events[0].event_name == "ElectionCreated"
        assert events[0].tx_hash == tx_ok and events[0].log_index == 0
        assert events[0].block_number == 1000
        assert events[0].election_chain_id == op6["call"]["args"][0]
        confirmed_audits = await session.scalar(
            select(func.count()).select_from(AuditLog).where(AuditLog.action == "OPERATION_CONFIRMED")
        )
        assert confirmed_audits == 1

    again = await client.post(f"{API}/chain-operations/{op6['id']}/verify", headers=headers)
    assert again.status_code == 200
    assert again.json()["status"] == "confirmed"
    assert again.json()["confirmed_at"] == confirmed["confirmed_at"]
    assert again.json()["attempts"] == confirmed["attempts"]
    async with session_factory() as session:
        assert await session.scalar(select(func.count()).select_from(ChainEvent)) == 1
        assert (
            await session.scalar(
                select(func.count()).select_from(AuditLog).where(AuditLog.action == "OPERATION_CONFIRMED")
            )
            == 1
        )

    other_tx = await client.post(
        f"{API}/chain-operations/{op6['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash_for("otro-tx")},
    )
    assert other_tx.status_code == 409
    assert other_tx.json()["error"]["code"] == "OPERATION_ALREADY_FINAL"
    same_tx = await client.post(
        f"{API}/chain-operations/{op6['id']}/tx", headers=headers, json={"tx_hash": tx_ok}
    )
    assert same_tx.status_code == 200
    assert same_tx.json()["status"] == "confirmed"

    # Operacion nueva: createBallot incluye jurisdictionId (bytes32(0) para Nacional)
    ballot_op = await prepare_operation(
        client, headers, "REGISTRAR_CEDULA", "cedula-1", ballot_id=NATIONAL["id"]
    )
    assert ballot_op["call"]["function"] == "createBallot"
    assert ballot_op["call"]["args"] == [
        op6["call"]["args"][0],
        _chain(NATIONAL["id"]),
        "Consejo Nacional",
        0,
        ZERO_BYTES32,
    ]
    reuse = await client.post(
        f"{API}/chain-operations/{ballot_op['id']}/tx", headers=headers, json={"tx_hash": tx_ok}
    )
    assert reuse.status_code == 409
    assert reuse.json()["error"]["code"] == "OPERATION_TX_ALREADY_USED"
    verify_no_tx = await client.post(f"{API}/chain-operations/{ballot_op['id']}/verify", headers=headers)
    assert verify_no_tx.status_code == 409
    assert verify_no_tx.json()["error"]["code"] == "OPERATION_WITHOUT_TX"


@pytest.mark.asyncio
async def test_register_voter_pending_worker_and_confirmations(
    client, session_factory, fake_chain: FakeChainClient, monkeypatch
) -> None:
    headers = await admin_headers(client)
    await _register_election(client, headers, fake_chain)

    ballot_op = await prepare_operation(
        client, headers, "REGISTRAR_CEDULA", "ced-nacional", ballot_id=NATIONAL["id"]
    )
    assert ballot_op["call"]["args"][3] == 0 and ballot_op["call"]["args"][4] == ZERO_BYTES32
    async with session_factory() as session:
        assert (await session.get(Ballot, NATIONAL["id"])).chain_registered is False
    ballot_done, _ = await attach_event(client, headers, fake_chain, ballot_op, tx_label="ced-tx")
    assert ballot_done["status"] == "confirmed"
    async with session_factory() as session:
        ballot = await session.get(Ballot, NATIONAL["id"])
        assert ballot.chain_registered is True

    # addOption: sin numero ni jurisdiccion; la jurisdiccion vive en la cedula
    list_op = await prepare_operation(
        client, headers, "REGISTRAR_LISTA", "opt-nacional-1", list_id=SEED_OPTION_NACIONAL_1
    )
    assert list_op["call"]["function"] == "addOption"
    assert list_op["call"]["args"] == [
        list_op["call"]["args"][0],
        _chain(NATIONAL["id"]),
        _chain(SEED_OPTION_NACIONAL_1),
        "Lista 1 - Ingeniería Digital",
    ]
    list_done, _ = await attach_event(client, headers, fake_chain, list_op, tx_label="opt-tx")
    assert list_done["status"] == "confirmed"
    async with session_factory() as session:
        stored_list = await session.get(ElectoralList, SEED_OPTION_NACIONAL_1)
        assert stored_list.chain_registered is True

    # registerVoter: no requiere billetera ni ballot_id; usa departmentId/chapterId del colegiado
    op = await prepare_operation(
        client,
        headers,
        "HABILITAR_PARTICIPANTE",
        "hab-1",
        participant_id=SEED_PARTICIPANT_1,
    )
    assert op["status"] == "pending"
    assert op["call"]["function"] == "registerVoter"
    assert op["call"]["args"] == [
        list_op["call"]["args"][0],
        _chain(SEED_PARTICIPANT_1),
        _chain(LIMA_JURISDICTION_ID),
        _chain(LIMA_CENTRO_CHAPTER_ID),
    ]
    roll = (await client.get(f"{API}/admin/elections/{SEED_ELECTION_ID}/roll", headers=headers)).json()
    roll_item = roll["items"][0]
    assert roll_item["participant_id"] == SEED_PARTICIPANT_1
    assert roll_item["chain_registered"] is False
    assert all(item["status"] == "PENDIENTE" for item in roll_item["eligibilities"])

    attached = await client.post(
        f"{API}/chain-operations/{op['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash_for(op["id"])},
    )
    assert attached.status_code == 200
    assert attached.json()["status"] == "pending"
    assert attached.json()["last_error_code"] == "TX_NOT_FOUND"
    async with session_factory() as session:
        roll_row = await session.get(RollEntry, roll_item["id"])
        assert roll_row.chain_registered is False
        assert all(item.status == "PENDIENTE" for item in roll_row.eligibilities)

    # El recibo aparece despues: el worker procesa el reintento vencido y confirma
    await attach_event(client, headers, fake_chain, op, tx_label=op["id"], attach=False)
    async with session_factory() as session:
        processed = await run_pending_verifications(session, fake_chain, now=utcnow() + timedelta(seconds=60))
    assert processed == 1
    async with session_factory() as session:
        stored = await session.get(ChainOperation, op["id"])
        roll_row = await session.get(RollEntry, roll_item["id"])
    assert stored.status == "confirmed"
    assert stored.event_name == "VoterRegistered"
    assert roll_row.chain_registered is True
    assert roll_row.chain_registered_tx_hash == stored.tx_hash
    assert roll_row.chain_registered_at is not None
    assert all(item.status == "HABILITADA" for item in roll_row.eligibilities)

    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    participation = await client.get(
        f"{API}/me/elections/{SEED_ELECTION_ID}/participation", headers=voter_headers
    )
    assert participation.status_code == 200
    first_ballot = participation.json()["ballots"][0]
    assert first_ballot["eligibility_status"] == "HABILITADA"
    assert first_ballot["enabled_tx_hash"] == stored.tx_hash

    duplicate = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "HABILITAR_PARTICIPANTE",
            "idempotency_key": "hab-2",
            "participant_id": SEED_PARTICIPANT_1,
        },
    )
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "ELIGIBILITY_ALREADY_ENABLED"

    # issueCredential usa CREDENTIAL_ISSUER_ROLE y exige billetera activa
    no_wallet = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "EMITIR_CREDENCIAL",
            "idempotency_key": "emit-sin-wallet",
            "participant_id": SEED_PARTICIPANT_1,
        },
    )
    assert no_wallet.status_code == 409
    assert no_wallet.json()["error"]["code"] == "WALLET_REQUIRED"
    await link_wallet(client, voter_headers, VOTANTE1_KEY)

    # Confirmaciones requeridas: con 3 no confirma con 1
    monkeypatch.setattr(settings, "chain_required_confirmations", 3)
    emit_op = await prepare_operation(
        client, headers, "EMITIR_CREDENCIAL", "emitir-c3", participant_id=SEED_PARTICIPANT_1
    )
    assert emit_op["required_confirmations"] == 3
    assert emit_op["call"]["function"] == "issueCredential"
    assert emit_op["call"]["args"] == [
        op["call"]["args"][0],
        _chain(SEED_PARTICIPANT_1),
        VOTANTE1_ADDR,
    ]
    first_try, _ = await attach_event(client, headers, fake_chain, emit_op, tx_label="emit-c3-tx")
    assert first_try["status"] == "pending"
    assert first_try["confirmations"] == 1
    assert first_try["last_error_code"] == "AWAITING_CONFIRMATIONS"
    async with session_factory() as session:
        assert (await session.get(RollEntry, roll_item["id"])).credential_status == "PENDIENTE"

    fake_chain.block_number_value = 1001
    second_try = await client.post(f"{API}/chain-operations/{emit_op['id']}/verify", headers=headers)
    assert second_try.status_code == 200
    assert second_try.json()["status"] == "pending"
    assert second_try.json()["confirmations"] == 2

    fake_chain.block_number_value = 1002
    third_try = await client.post(f"{API}/chain-operations/{emit_op['id']}/verify", headers=headers)
    assert third_try.status_code == 200
    assert third_try.json()["status"] == "confirmed"
    assert third_try.json()["confirmations"] == 3
    # issueCredential se verifica contra CREDENTIAL_ISSUER_ROLE (no contra el rol admin)
    assert fake_chain.role_calls[-1] == (settings.chain_credential_issuer_role, ADMIN_ADDR)
    async with session_factory() as session:
        roll_row = await session.get(RollEntry, roll_item["id"])
        assert roll_row.credential_status == "EMITIDA"
        assert roll_row.credential_token_id == "7"
        assert roll_row.credential_wallet == VOTANTE1_ADDR


@pytest.mark.asyncio
async def test_credential_issue_revoke_and_reissue(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    await _register_election(client, headers, fake_chain)
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    await _register_voter(client, headers, fake_chain, "reg-vot", SEED_PARTICIPANT_1)
    roll = (await client.get(f"{API}/admin/elections/{SEED_ELECTION_ID}/roll", headers=headers)).json()[
        "items"
    ][0]

    # Emision revertida on-chain -> failed, proyeccion vuelve a NO_EMITIDA
    emit1 = await prepare_operation(
        client, headers, "EMITIR_CREDENCIAL", "emit-rev", participant_id=SEED_PARTICIPANT_1
    )
    failed, _ = await attach_event(client, headers, fake_chain, emit1, tx_label="emit-rev-tx", status=0)
    assert failed["status"] == "failed"
    assert failed["failure_code"] == "TX_REVERTED"
    async with session_factory() as session:
        assert (await session.get(RollEntry, roll["id"])).credential_status == "NO_EMITIDA"

    emit2 = await prepare_operation(
        client, headers, "EMITIR_CREDENCIAL", "emit-ok", participant_id=SEED_PARTICIPANT_1
    )
    confirmed, emit_tx = await attach_event(client, headers, fake_chain, emit2, tx_label="emit-ok-tx")
    assert confirmed["status"] == "confirmed"
    assert confirmed["event_name"] == "CredentialIssued"
    async with session_factory() as session:
        row = await session.get(RollEntry, roll["id"])
        assert row.credential_status == "EMITIDA"
        assert row.credential_token_id == "7"
        assert row.credential_wallet == VOTANTE1_ADDR
        assert row.credential_tx_hash == emit_tx
        assert row.credential_issued_at is not None

    again = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "EMITIR_CREDENCIAL",
            "idempotency_key": "emit-again",
            "participant_id": SEED_PARTICIPANT_1,
        },
    )
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "CREDENTIAL_ALREADY_ISSUED"

    # Revocacion: queda REVOCACION_PENDIENTE hasta el recibo
    revoke1 = await prepare_operation(
        client,
        headers,
        "REVOCAR_CREDENCIAL",
        "revoke-fail",
        participant_id=SEED_PARTICIPANT_1,
        reason="Demo",
    )
    assert revoke1["call"]["function"] == "revokeCredential"
    assert revoke1["call"]["args"] == [emit2["call"]["args"][0], _chain(SEED_PARTICIPANT_1)]
    async with session_factory() as session:
        assert (await session.get(RollEntry, roll["id"])).credential_status == "REVOCACION_PENDIENTE"

    revoke_failed, _ = await attach_event(
        client, headers, fake_chain, revoke1, tx_label="revoke-fail-tx", omit_event=True
    )
    assert revoke_failed["status"] == "failed"
    assert revoke_failed["failure_code"] == "EVENT_NOT_FOUND"
    async with session_factory() as session:
        assert (await session.get(RollEntry, roll["id"])).credential_status == "EMITIDA"

    revoke2 = await prepare_operation(
        client,
        headers,
        "REVOCAR_CREDENCIAL",
        "revoke-ok",
        participant_id=SEED_PARTICIPANT_1,
        reason="Demo",
    )
    revoked, revoke_tx = await attach_event(
        client, headers, fake_chain, revoke2, tx_label="revoke-ok-tx", wallet_for_event=VOTANTE1_ADDR
    )
    assert revoked["status"] == "confirmed", revoked
    assert revoked["event_name"] == "CredentialRevoked"
    assert fake_chain.role_calls[-1] == (settings.chain_credential_issuer_role, ADMIN_ADDR)
    async with session_factory() as session:
        row = await session.get(RollEntry, roll["id"])
        assert row.credential_status == "REVOCADA"
        assert row.credential_revoked_tx_hash == revoke_tx
        assert row.credential_revoked_at is not None

    participation = await client.get(
        f"{API}/me/elections/{SEED_ELECTION_ID}/participation", headers=voter_headers
    )
    assert participation.json()["credential_status"] == "REVOCADA"

    # El contrato permite reemitir en Preparacion tras revocar (issuanceCount incrementa)
    reissue = await prepare_operation(
        client, headers, "EMITIR_CREDENCIAL", "emit-after-revoke", participant_id=SEED_PARTICIPANT_1
    )
    reissued, _ = await attach_event(
        client,
        headers,
        fake_chain,
        reissue,
        tx_label="emit-after-revoke-tx",
        event_args=event_args_for(reissue, token_id=8, issuance_count=2),
    )
    assert reissued["status"] == "confirmed"
    async with session_factory() as session:
        row = await session.get(RollEntry, roll["id"])
        assert row.credential_status == "EMITIDA"
        assert row.credential_token_id == "8"
        assert row.credential_revoked_tx_hash is None
        assert row.credential_revoked_at is None

    # Revocar de nuevo y luego fallar por no estar emitida
    revoke3 = await prepare_operation(
        client, headers, "REVOCAR_CREDENCIAL", "revoke-2", participant_id=SEED_PARTICIPANT_1
    )
    revoked2, _ = await attach_event(
        client, headers, fake_chain, revoke3, tx_label="revoke-2-tx", wallet_for_event=VOTANTE1_ADDR
    )
    assert revoked2["status"] == "confirmed"
    revoke4 = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "REVOCAR_CREDENCIAL",
            "idempotency_key": "revoke-again",
            "participant_id": SEED_PARTICIPANT_1,
        },
    )
    assert revoke4.status_code == 409
    assert revoke4.json()["error"]["code"] == "CREDENTIAL_NOT_ISSUED"


@pytest.mark.asyncio
async def test_open_and_close_state_machine_blocks_setup_while_open(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)

    # openElection exige al menos un votante registrado en cadena (proyeccion)
    await _register_election(client, headers, fake_chain)
    not_ready = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "ABRIR_ELECCION", "idempotency_key": "abrir-temprano"},
    )
    assert not_ready.status_code == 409
    assert not_ready.json()["error"]["code"] == "ELECTION_NOT_READY"
    assert not_ready.json()["error"]["details"]["registered_voters"] == 0

    await _register_ballot(client, headers, fake_chain, "reg-ced", NATIONAL)
    await _register_option(client, headers, fake_chain, "reg-opt", SEED_OPTION_NACIONAL_1)
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    await _register_voter(client, headers, fake_chain, "reg-vot", SEED_PARTICIPANT_1)
    await _issue_credential(client, headers, fake_chain, "emit-cred")

    close_early = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "CERRAR_ELECCION", "idempotency_key": "cerrar-temprano"},
    )
    assert close_early.status_code == 409
    assert close_early.json()["error"]["code"] == "ELECTION_NOT_OPEN"

    open_op = await prepare_operation(client, headers, "ABRIR_ELECCION", "abrir-1")
    assert open_op["status"] == "pending"
    assert open_op["call"]["function"] == "openElection"
    async with session_factory() as session:
        assert (await session.get(Election, SEED_ELECTION_ID)).chain_status == "Preparacion"

    second_open = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "ABRIR_ELECCION", "idempotency_key": "abrir-2"},
    )
    assert second_open.status_code == 409
    assert second_open.json()["error"]["code"] == "PENDING_OPERATIONS_EXIST"

    opened, _ = await attach_event(client, headers, fake_chain, open_op, tx_label="abrir-tx")
    assert opened["status"] == "confirmed"
    assert opened["event_name"] == "ElectionOpened"
    async with session_factory() as session:
        row = await session.get(Election, SEED_ELECTION_ID)
        assert row.chain_status == "Abierta"
        assert row.chain_status_synced_at is not None
    fake_chain.statuses[open_op["call"]["args"][0]] = "Abierta"

    status = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/status", headers=headers)
    assert status.status_code == 200
    assert status.json()["status"] == "Abierta"
    assert status.json()["source"] == "chain"
    assert status.json()["block_number"] == fake_chain.block_number_value

    # Abierta: no se admiten cambios de padron/credenciales nuevos ni reabrir
    for key, payload in [
        ("hab-open", {"operation_type": "HABILITAR_PARTICIPANTE", "participant_id": SEED_PARTICIPANT_1}),
        ("ced-open", {"operation_type": "REGISTRAR_CEDULA", "ballot_id": NATIONAL["id"]}),
        ("emit-open", {"operation_type": "EMITIR_CREDENCIAL", "participant_id": SEED_PARTICIPANT_1}),
    ]:
        blocked = await client.post(
            f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
            headers=headers,
            json={"idempotency_key": key, **payload},
        )
        assert blocked.status_code == 409, (key, blocked.text)
        assert blocked.json()["error"]["code"] == "ELECTION_LOCKED"
        assert blocked.json()["error"]["details"]["chain_status"] == "Abierta"

    reopen = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "ABRIR_ELECCION", "idempotency_key": "reabrir"},
    )
    assert reopen.status_code == 409
    assert reopen.json()["error"]["code"] == "ELECTION_ALREADY_OPEN"

    # revokeCredential SI se permite en Abierta (contrato); queda pendiente hasta el recibo
    revoke_open = await prepare_operation(
        client, headers, "REVOCAR_CREDENCIAL", "revoke-open-ok", participant_id=SEED_PARTICIPANT_1
    )
    revoked_open, _ = await attach_event(
        client,
        headers,
        fake_chain,
        revoke_open,
        tx_label="revoke-open-tx",
        wallet_for_event=VOTANTE1_ADDR,
    )
    assert revoked_open["status"] == "confirmed"

    close_op = await prepare_operation(client, headers, "CERRAR_ELECCION", "cerrar-1")
    closed, _ = await attach_event(client, headers, fake_chain, close_op, tx_label="cerrar-tx")
    assert closed["status"] == "confirmed"
    assert closed["event_name"] == "ElectionClosed"
    async with session_factory() as session:
        assert (await session.get(Election, SEED_ELECTION_ID)).chain_status == "Cerrada"
    fake_chain.statuses[close_op["call"]["args"][0]] = "Cerrada"

    # Cerrada: nada de setup/revocacion, no se cierra de nuevo ni se reabre
    for key, payload in [
        (
            "hab-after-close",
            {"operation_type": "HABILITAR_PARTICIPANTE", "participant_id": SEED_PARTICIPANT_1},
        ),
        (
            "revoke-after-close",
            {"operation_type": "REVOCAR_CREDENCIAL", "participant_id": SEED_PARTICIPANT_1},
        ),
    ]:
        after_close = await client.post(
            f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
            headers=headers,
            json={"idempotency_key": key, **payload},
        )
        assert after_close.status_code == 409, (key, after_close.text)
        assert after_close.json()["error"]["code"] == "ELECTION_LOCKED"
    close_again = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "CERRAR_ELECCION", "idempotency_key": "cerrar-otra-vez"},
    )
    assert close_again.status_code == 409
    assert close_again.json()["error"]["code"] == "ELECTION_ALREADY_CLOSED"
    reopen_closed = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "ABRIR_ELECCION", "idempotency_key": "reabrir-cerrada"},
    )
    assert reopen_closed.status_code == 409
    assert reopen_closed.json()["error"]["code"] == "ELECTION_LOCKED"


@pytest.mark.asyncio
async def test_chain_errors_retry_until_failed_then_retry_endpoint(
    client, session_factory, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)

    fake_chain.chain_id_value = 1
    mismatch = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "bad-chain"},
    )
    assert mismatch.status_code == 503
    assert mismatch.json()["error"]["code"] == "CHAIN_ID_MISMATCH"
    fake_chain.chain_id_value = settings.chain_id

    await _register_election(client, headers, fake_chain)

    op = await prepare_operation(
        client,
        headers,
        "HABILITAR_PARTICIPANTE",
        "hab-rpc",
        participant_id=SEED_PARTICIPANT_1,
    )
    fake_chain.fail = ChainUnavailableError("RPC caido")
    attached = await client.post(
        f"{API}/chain-operations/{op['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash_for("hab-rpc-tx")},
    )
    assert attached.status_code == 200, attached.text
    assert attached.json()["status"] == "pending"
    assert attached.json()["attempts"] == 1
    assert attached.json()["last_error_code"] == "CHAIN_UNAVAILABLE"
    roll = (await client.get(f"{API}/admin/elections/{SEED_ELECTION_ID}/roll", headers=headers)).json()[
        "items"
    ][0]

    second = await client.post(f"{API}/chain-operations/{op['id']}/verify", headers=headers)
    assert second.json()["status"] == "pending" and second.json()["attempts"] == 2
    third = await client.post(f"{API}/chain-operations/{op['id']}/verify", headers=headers)
    assert third.status_code == 200
    assert third.json()["status"] == "failed"
    assert third.json()["failure_code"] == "CHAIN_UNAVAILABLE"
    async with session_factory() as session:
        roll_row = await session.get(RollEntry, roll["id"])
        assert roll_row.chain_registered is False
        assert all(item.status == "NO_HABILITADA" for item in roll_row.eligibilities)

    fake_chain.fail = None
    await attach_event(client, headers, fake_chain, op, tx_label="hab-rpc-tx", attach=False)
    retried = await client.post(f"{API}/chain-operations/{op['id']}/retry", headers=headers)
    assert retried.status_code == 200, retried.text
    assert retried.json()["status"] == "confirmed"
    async with session_factory() as session:
        roll_row = await session.get(RollEntry, roll["id"])
        assert roll_row.chain_registered is True
        assert all(item.status == "HABILITADA" for item in roll_row.eligibilities)

    not_failed = await client.post(f"{API}/chain-operations/{op['id']}/retry", headers=headers)
    assert not_failed.status_code == 409
    assert not_failed.json()["error"]["code"] == "OPERATION_NOT_RETRIABLE"


@pytest.mark.asyncio
async def test_add_option_accepts_optional_matching_ballot_id_from_frontend(
    client, fake_chain: FakeChainClient
) -> None:
    """El frontend envia {ballot_id, list_id} para REGISTRAR_LISTA; se acepta ballot_id
    solo si coincide con la cedula real de la lista (compatibilidad de integracion)."""
    headers = await admin_headers(client)
    await _register_election(client, headers, fake_chain)
    body = {
        "operation_type": "REGISTRAR_LISTA",
        "idempotency_key": "opt-con-ballot",
        "ballot_id": NATIONAL["id"],
        "list_id": SEED_OPTION_NACIONAL_1,
    }
    created = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations", headers=headers, json=body
    )
    assert created.status_code == 201, created.text
    assert created.json()["call"]["function"] == "addOption"
    assert created.json()["call"]["args"][2] == _chain(SEED_OPTION_NACIONAL_1)
    replay = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations", headers=headers, json=body
    )
    assert replay.status_code == 200
    assert replay.json()["idempotent_replay"] is True

    mismatched = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={
            "operation_type": "REGISTRAR_LISTA",
            "idempotency_key": "opt-ballot-distinto",
            "ballot_id": SEED_BALLOTS[1]["id"],
            "list_id": SEED_OPTION_NACIONAL_1,
        },
    )
    assert mismatched.status_code == 422
    assert mismatched.json()["error"]["code"] == "OPERATION_TARGET_INVALID"


@pytest.mark.asyncio
async def test_operation_endpoints_404_and_chain_not_configured(
    client, fake_chain: FakeChainClient, monkeypatch
) -> None:
    headers = await admin_headers(client)
    unknown = "00000000-0000-4000-8000-000000000000"
    for method, path in [
        ("get", f"{API}/chain-operations/{unknown}"),
        ("post", f"{API}/chain-operations/{unknown}/verify"),
        ("post", f"{API}/chain-operations/{unknown}/retry"),
    ]:
        response = await getattr(client, method)(path, headers=headers)
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "OPERATION_NOT_FOUND"
    tx = await client.post(
        f"{API}/chain-operations/{unknown}/tx",
        headers=headers,
        json={"tx_hash": tx_hash_for("x")},
    )
    assert tx.status_code == 404

    missing_election = await client.post(
        f"{API}/admin/elections/{unknown}/operations",
        headers=headers,
        json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "no-existe"},
    )
    assert missing_election.status_code == 404
    assert missing_election.json()["error"]["code"] == "ELECTION_NOT_FOUND"

    monkeypatch.setattr(settings, "contract_address", "")
    not_configured = await client.post(
        f"{API}/admin/elections/{SEED_ELECTION_ID}/operations",
        headers=headers,
        json={"operation_type": "REGISTRAR_ELECCION", "idempotency_key": "sin-contrato"},
    )
    assert not_configured.status_code == 503
    assert not_configured.json()["error"]["code"] == "CHAIN_NOT_CONFIGURED"
