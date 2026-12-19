import pytest
from eth_utils import keccak

from app.chain.errors import ChainUnavailableError
from app.core.config import settings
from app.models import Election
from app.scripts.seed_demo import (
    SEED_BALLOTS,
    SEED_ELECTION_ID,
    SEED_OPTION_NACIONAL_1,
)
from tests.fakes import OTHER_ADDR, FakeChainClient
from tests.helpers import (
    API,
    SEED_PARTICIPANT_1,
    VOTANTE1_EMAIL,
    VOTANTE1_KEY,
    VOTANTE_PASSWORD,
    admin_headers,
    link_wallet,
    login,
    run_operation,
)

NATIONAL_BALLOT = SEED_BALLOTS[0]


async def _prepare_open_election(client, headers, fake: FakeChainClient) -> dict[str, str]:
    election_chain_id = (await client.get(f"{API}/elections/{SEED_ELECTION_ID}", headers=headers)).json()[
        "chain_election_id"
    ]
    await run_operation(client, headers, fake, "REGISTRAR_ELECCION", "reg-el")
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    await link_wallet(client, voter_headers, VOTANTE1_KEY)
    await run_operation(
        client,
        headers,
        fake,
        "HABILITAR_PARTICIPANTE",
        "hab-nacional",
        participant_id=SEED_PARTICIPANT_1,
    )
    await run_operation(
        client,
        headers,
        fake,
        "EMITIR_CREDENCIAL",
        "emitir-cred",
        participant_id=SEED_PARTICIPANT_1,
    )
    opened = await run_operation(client, headers, fake, "ABRIR_ELECCION", "abrir")
    assert opened["status"] == "confirmed"
    return {"election_chain_id": election_chain_id, "voter_headers": voter_headers}


def _set_counts(fake: FakeChainClient, election_chain_id: str) -> None:
    national_chain = "0x" + keccak(text=NATIONAL_BALLOT["id"]).hex()
    list_chain = "0x" + keccak(text=SEED_OPTION_NACIONAL_1).hex()
    fake.set_count("getBallotBlankVotes", [election_chain_id, national_chain], 2)
    fake.set_count("getBallotTotalVotes", [election_chain_id, national_chain], 10)
    fake.set_count("getOptionVotes", [election_chain_id, national_chain, list_chain], 5)


@pytest.mark.asyncio
async def test_results_are_read_live_from_contract_not_from_database(
    client, fake_chain: FakeChainClient
) -> None:
    headers = await admin_headers(client)
    personero = await login(client, "personero@votochain.demo", "DemoPersonero2026!")
    context = await _prepare_open_election(client, headers, fake_chain)
    _set_counts(fake_chain, context["election_chain_id"])
    fake_chain.block_number_value = 4242
    fake_chain.call_log.clear()

    response = await client.get(
        f"{API}/elections/{SEED_ELECTION_ID}/results", headers=context["voter_headers"]
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["authoritative"] is True
    assert body["source"] == "smart_contract"
    assert body["status"] == "Abierta"
    assert body["chain_id"] == settings.chain_id
    assert body["contract_address"] == settings.contract_address
    assert body["block_number"] == 4242
    assert body["election_id"] == SEED_ELECTION_ID
    assert body["chain_election_id"] == context["election_chain_id"]
    assert len(body["ballots"]) == 3

    national = body["ballots"][0]
    assert national["title"] == "Consejo Nacional"
    assert national["blank_votes"] == 2
    assert national["total_votes"] == 10
    first_list = next(item for item in national["lists"] if item["list_id"] == SEED_OPTION_NACIONAL_1)
    assert first_list["votes"] == 5
    assert first_list["chain_list_id"] == "0x" + keccak(text=SEED_OPTION_NACIONAL_1).hex()
    # Las demas listas existen como metadatos pero su conteo se leyo del contrato (0)
    assert len(national["lists"]) == 3
    assert sum(item["votes"] for item in national["lists"]) == 5
    assert all(item["total_votes"] == 0 and item["blank_votes"] == 0 for item in body["ballots"][1:])

    called_functions = [name for name, _ in fake_chain.call_log]
    assert called_functions.count("getOptionVotes") == 7
    assert called_functions.count("getBallotBlankVotes") == 3
    assert called_functions.count("getBallotTotalVotes") == 3

    # Tambien disponible para personero y admin
    for other in (personero, headers):
        res = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=other)
        assert res.status_code == 200
        assert res.json()["ballots"][0]["total_votes"] == 10


@pytest.mark.asyncio
async def test_results_fail_closed_without_chain_and_status_falls_back_to_cache(
    client, fake_chain: FakeChainClient, monkeypatch
) -> None:
    headers = await admin_headers(client)
    await _prepare_open_election(client, headers, fake_chain)

    fake_chain.fail = ChainUnavailableError("RPC caido")
    results = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=headers)
    assert results.status_code == 503
    assert results.json()["error"]["code"] == "CHAIN_UNAVAILABLE"
    assert "ballots" not in results.json()

    status = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/status", headers=headers)
    assert status.status_code == 200
    assert status.json()["source"] == "cache"
    assert status.json()["stale"] is True
    assert status.json()["status"] == "Abierta"
    assert "CHAIN_UNAVAILABLE" in status.json()["warning"]

    fake_chain.fail = None
    live = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/status", headers=headers)
    assert live.status_code == 200
    assert live.json()["source"] == "chain"
    assert live.json()["stale"] is False
    assert live.json()["status"] == "Abierta"
    assert live.json()["block_number"] == fake_chain.block_number_value

    # Sin contrato configurado -> 503 CHAIN_NOT_CONFIGURED, nunca datos locales
    monkeypatch.setattr(settings, "contract_address", "")
    not_configured = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=headers)
    assert not_configured.status_code == 503
    assert not_configured.json()["error"]["code"] == "CHAIN_NOT_CONFIGURED"


@pytest.mark.asyncio
async def test_results_and_status_for_unregistered_or_mismatched_election(
    client, fake_chain: FakeChainClient, session_factory
) -> None:
    headers = await admin_headers(client)
    results = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=headers)
    assert results.status_code == 409
    assert results.json()["error"]["code"] == "ELECTION_NOT_REGISTERED"
    status = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/status", headers=headers)
    assert status.status_code == 409
    assert status.json()["error"]["code"] == "ELECTION_NOT_REGISTERED"

    await _prepare_open_election(client, headers, fake_chain)
    async with session_factory() as session:
        election = await session.get(Election, SEED_ELECTION_ID)
        election.contract_address = OTHER_ADDR
        await session.commit()
    mismatch = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/results", headers=headers)
    assert mismatch.status_code == 503
    assert mismatch.json()["error"]["code"] == "CHAIN_CONFIGURATION_ERROR"
    # Con cache disponible, el estado se informa como cache no autoritativo
    cached = await client.get(f"{API}/elections/{SEED_ELECTION_ID}/status", headers=headers)
    assert cached.status_code == 200
    assert cached.json()["source"] == "cache"
