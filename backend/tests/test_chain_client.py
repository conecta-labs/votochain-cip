import json

import httpx
import pytest
from eth_abi import encode as abi_encode
from eth_utils import keccak
from pydantic import ValidationError

from app.chain.abi import (
    decode_call_result,
    decode_logs,
    encode_call,
    function_signature,
    load_abi_file,
)
from app.chain.client import ChainClient
from app.chain.errors import (
    ChainConfigurationError,
    ChainIdMismatchError,
    ChainNotConfiguredError,
    ChainUnavailableError,
)
from app.core.config import DEFAULT_JWT_SECRET, Settings

ABI_PATH = "abi/VotoChainElection.json"
CONTRACT = "0xe7f1725e7734ce288f8367e1bb143e90bb3f0512"
ZERO = "0x" + "00" * 32
E1 = "0x" + "11" * 32
B1 = "0x" + "22" * 32
V1 = "0x" + "33" * 32
O1 = "0x" + "44" * 32
WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"
TX1 = "0x" + "aa" * 32


def _event_item(spec, event_name):
    return next(item for item in spec.raw if item.get("type") == "event" and item.get("name") == event_name)


def _build_raw_log(
    spec,
    event_name: str,
    args: dict,
    *,
    tx_hash: str = TX1,
    log_index: int = 0,
    block_number: int = 100,
    address: str = CONTRACT,
) -> dict:
    item = _event_item(spec, event_name)
    signature = f"{item['name']}({','.join(i['type'] for i in item['inputs'])})"
    topics = ["0x" + keccak(text=signature).hex()]
    data_types: list[str] = []
    data_values: list = []
    for inp in item["inputs"]:
        value = args[inp["name"]]
        if inp.get("indexed"):
            typ = inp["type"]
            if typ == "address":
                topics.append("0x" + "00" * 12 + value[2:].lower())
            elif typ == "bytes32":
                topics.append(value.lower())
            elif typ.startswith("uint") or typ.startswith("int"):
                topics.append("0x" + format(int(value), "064x"))
            else:
                raise AssertionError(typ)
        else:
            data_types.append(inp["type"])
            if inp["type"] == "bytes32":
                data_values.append(bytes.fromhex(value[2:]))
            elif inp["type"].startswith("uint") or inp["type"].startswith("int"):
                data_values.append(int(value))
            elif inp["type"] == "bool":
                data_values.append(bool(value))
            else:
                data_values.append(value)
    data = "0x" + (abi_encode(data_types, data_values).hex() if data_types else "")
    return {
        "address": address,
        "topics": topics,
        "data": data,
        "transactionHash": tx_hash,
        "logIndex": hex(log_index),
        "blockNumber": hex(block_number),
        "blockHash": "0x" + "ab" * 32,
        "removed": False,
    }


def _vote_log(spec):
    return _build_raw_log(
        spec,
        "VoteCast",
        {"electionId": E1, "ballotId": B1, "voterId": V1, "optionId": O1},
        log_index=4,
        block_number=1005,
    )


def test_abi_baseline_is_final_v1_0_0_with_expected_interface() -> None:
    spec = load_abi_file(ABI_PATH)
    for name in (
        "createElection",
        "createBallot",
        "addOption",
        "registerVoter",
        "setVoterEnabled",
        "setVoterJurisdiction",
        "issueCredential",
        "revokeCredential",
        "replaceWallet",
        "openElection",
        "closeElection",
        "getElectionState",
        "getOptionVotes",
        "getBallotBlankVotes",
        "getBallotTotalVotes",
        "hasRole",
        "canVote",
        "hasValidCredential",
    ):
        assert name in spec.functions, name
    for name in (
        "ElectionCreated",
        "BallotCreated",
        "OptionAdded",
        "VoterRegistered",
        "VoterEnabledChanged",
        "VoterJurisdictionUpdated",
        "CredentialIssued",
        "CredentialRevoked",
        "WalletReplaced",
        "ElectionOpened",
        "ElectionClosed",
        "VoteCast",
    ):
        assert name in spec.events, name
    assert "registrarEleccion" not in spec.functions
    assert "conteoPorLista" not in spec.functions
    assert function_signature(spec, "registerVoter") == ("registerVoter(bytes32,bytes32,bytes32,bytes32)")
    assert function_signature(spec, "createBallot") == ("createBallot(bytes32,bytes32,string,uint8,bytes32)")
    assert function_signature(spec, "getElectionState") == "getElectionState(bytes32)"


def test_encode_call_selectors_and_validation() -> None:
    spec = load_abi_file(ABI_PATH)
    data = encode_call(
        spec,
        "createBallot",
        [E1, B1, "Consejo Nacional", 0, ZERO],
    )
    selector = keccak(text="createBallot(bytes32,bytes32,string,uint8,bytes32)")[:4].hex()
    assert data.startswith("0x" + selector)
    assert len(data) > 2 + 8 + 64 * 5

    register = encode_call(spec, "registerVoter", [E1, V1, B1, O1])
    assert register.startswith("0x" + keccak(text="registerVoter(bytes32,bytes32,bytes32,bytes32)")[:4].hex())
    assert len(register) == 2 + 8 + 64 * 4  # "0x" + selector + 4 palabras ABI

    open_data = encode_call(spec, "openElection", [E1])
    assert open_data.startswith("0x" + keccak(text="openElection(bytes32)")[:4].hex())
    with pytest.raises(ValueError):
        encode_call(spec, "openElection", ["0x1234"])
    with pytest.raises(ValueError):
        encode_call(spec, "openElection", [E1, E1])
    with pytest.raises(KeyError):
        encode_call(spec, "estadoEleccion", [])

    assert decode_call_result(spec, "getElectionState", "0x" + abi_encode(["uint8"], [1]).hex()) == 1
    assert decode_call_result(spec, "getOptionVotes", "0x" + abi_encode(["uint64"], [42]).hex()) == 42
    assert decode_call_result(spec, "hasRole", "0x" + abi_encode(["bool"], [True]).hex()) is True
    with pytest.raises(ValueError):
        decode_call_result(spec, "getOptionVotes", "0x")


def test_decode_logs_real_abi_topics_and_data() -> None:
    spec = load_abi_file(ABI_PATH)
    vote_log = _vote_log(spec)
    credential_log = _build_raw_log(
        spec,
        "CredentialIssued",
        {
            "electionId": E1,
            "voterId": V1,
            "wallet": WALLET,
            "tokenId": 7,
            "issuanceCount": 1,
        },
        tx_hash="0x" + "bb" * 32,
        log_index=2,
        block_number=1006,
    )
    foreign_log = _build_raw_log(
        spec,
        "ElectionOpened",
        {"electionId": E1, "openedAt": 1_800_000_000},
        address="0x000000000000000000000000000000000000dEaD",
    )
    unknown_log = {
        "address": CONTRACT,
        "topics": ["0x" + "ff" * 32],
        "data": "0x",
        "transactionHash": TX1,
        "logIndex": "0x9",
        "blockNumber": "0x1",
    }
    decoded = decode_logs(spec, [vote_log, credential_log, foreign_log, unknown_log], CONTRACT)
    assert [item.name for item in decoded] == ["VoteCast", "CredentialIssued"]
    vote = decoded[0]
    assert vote.args["electionId"] == E1
    assert vote.args["ballotId"] == B1
    assert vote.args["voterId"] == V1
    assert vote.args["optionId"] == O1
    assert "wallet" not in vote.args
    assert vote.tx_hash == TX1 and vote.log_index == 4 and vote.block_number == 1005
    credential = decoded[1]
    assert credential.args["tokenId"] == 7
    assert credential.args["issuanceCount"] == 1
    assert credential.args["wallet"] == WALLET
    assert credential.tx_hash == "0x" + "bb" * 32


def _rpc_handler(calls: list[tuple[str, list]]):
    spec = load_abi_file(ABI_PATH)
    receipt_log = _vote_log(spec)

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode())
        method = payload["method"]
        params = payload["params"]
        calls.append((method, params))
        if method == "eth_chainId":
            result = hex(31337)
        elif method == "eth_blockNumber":
            result = hex(500)
        elif method == "eth_getCode":
            result = "0x60806040"
        elif method == "eth_call":
            data = params[0]["data"]
            if data.startswith("0x" + keccak(text="getElectionState(bytes32)")[:4].hex()):
                result = "0x" + abi_encode(["uint8"], [1]).hex()
            elif data.startswith("0x" + keccak(text="getOptionVotes(bytes32,bytes32,bytes32)")[:4].hex()):
                result = "0x" + abi_encode(["uint64"], [42]).hex()
            elif data.startswith("0x" + keccak(text="hasRole(bytes32,address)")[:4].hex()):
                result = "0x" + abi_encode(["bool"], [True]).hex()
            else:
                return httpx.Response(
                    200,
                    json={
                        "jsonrpc": "2.0",
                        "id": 1,
                        "error": {"code": 3, "message": "execution reverted"},
                    },
                )
        elif method == "eth_getTransactionReceipt":
            result = {
                "transactionHash": TX1,
                "status": "0x1",
                "blockNumber": "0x64",
                "blockHash": "0x" + "ab" * 32,
                "from": "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
                "to": CONTRACT,
                "logs": [receipt_log],
            }
        elif method == "eth_getLogs":
            result = [receipt_log]
        else:
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "error": {"code": -32601, "message": "method not found"},
                },
            )
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": result})

    return handler


@pytest.mark.asyncio
async def test_chain_client_json_rpc_reads_state_receipts_and_logs() -> None:
    test_settings = Settings(_env_file=None)
    calls: list[tuple[str, list]] = []
    client = ChainClient(test_settings, transport=httpx.MockTransport(_rpc_handler(calls)))
    assert client.configured is True
    assert client.function_signature("getBallotBlankVotes") == "getBallotBlankVotes(bytes32,bytes32)"

    assert await client.eth_chain_id() == 31337
    assert await client.get_election_status(E1) == "Abierta"
    assert await client.call("getOptionVotes", [E1, B1, O1]) == 42
    assert await client.has_role(test_settings.chain_admin_role, WALLET) is True
    assert await client.block_number() == 500

    receipt = await client.get_transaction_receipt(TX1)
    assert receipt is not None and receipt["status"] == "0x1"
    decoded = client.decode_logs(receipt["logs"])
    assert decoded[0].name == "VoteCast" and decoded[0].args["optionId"] == O1

    logs = await client.get_logs(0, 500)
    assert len(logs) == 1
    # El chainId del nodo se verifica una sola vez por instancia antes de leer
    assert len([method for method, _ in calls if method == "eth_chainId"]) == 1
    assert calls[0][0] == "eth_chainId"
    health = await client.health()
    assert health["reachable"] is True
    assert health["contract_code_present"] is True
    assert health["block_number"] == 500
    # health() consulta explicitamente el chainId otra vez para reportar el estado actual
    assert len([method for method, _ in calls if method == "eth_chainId"]) == 2
    get_logs_call = next(params for method, params in calls if method == "eth_getLogs")
    assert get_logs_call[0]["address"] == test_settings.contract_address
    assert get_logs_call[0]["fromBlock"] == "0x0" and get_logs_call[0]["toBlock"] == "0x1f4"


@pytest.mark.asyncio
async def test_chain_client_detects_chain_id_mismatch_and_not_configured() -> None:
    def wrong_chain(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": hex(1)})

    client = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(wrong_chain))
    with pytest.raises(ChainIdMismatchError) as exc_info:
        await client.eth_chain_id()
    assert exc_info.value.code == "CHAIN_ID_MISMATCH"
    with pytest.raises(ChainIdMismatchError):
        await client.call("hasRole", [ZERO, WALLET])
    health = await client.health()
    assert health["reachable"] is False and health["error_code"] == "CHAIN_ID_MISMATCH"

    unconfigured = ChainClient(Settings(contract_address="", _env_file=None))
    assert unconfigured.configured is False
    with pytest.raises(ChainNotConfiguredError):
        await unconfigured.eth_chain_id()
    with pytest.raises(ChainNotConfiguredError):
        _ = unconfigured.abi
    assert (await unconfigured.health()) == {"configured": False, "reachable": False}


def _ok_chain_then_http_error():
    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode())
        method = payload["method"]
        if method == "eth_chainId":
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": hex(31337)})
        if method == "eth_getTransactionReceipt":
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": None})
        return httpx.Response(502, text="bad gateway")

    return handler


@pytest.mark.asyncio
async def test_chain_client_maps_rpc_http_and_transport_errors() -> None:
    def rpc_error(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"jsonrpc": "2.0", "id": 1, "error": {"code": -32000, "message": "execution reverted"}},
        )

    client = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(rpc_error))
    with pytest.raises(ChainUnavailableError, match="execution reverted"):
        await client.call("hasRole", [ZERO, WALLET])
    health = await client.health()
    assert health["reachable"] is False and health["error_code"] == "CHAIN_UNAVAILABLE"

    client_http = ChainClient(
        Settings(_env_file=None, chain_id=31337),
        transport=httpx.MockTransport(_ok_chain_then_http_error()),
    )
    with pytest.raises(ChainUnavailableError, match="HTTP"):
        await client_http.block_number()

    def bad_json(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="no-json")

    client_json = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(bad_json))
    with pytest.raises(ChainUnavailableError):
        await client_json.eth_chain_id()

    def raise_connect(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    client_down = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(raise_connect))
    with pytest.raises(ChainUnavailableError):
        await client_down.eth_chain_id()


@pytest.mark.asyncio
async def test_chain_client_rejects_missing_or_invalid_abi() -> None:
    missing = ChainClient(Settings(contract_abi_path="abi/no-existe.json", _env_file=None))
    with pytest.raises(ChainConfigurationError) as exc_info:
        _ = missing.abi
    assert exc_info.value.code == "CHAIN_ABI_MISSING"

    invalid_file = Settings(contract_abi_path="pyproject.toml", _env_file=None)
    invalid = ChainClient(invalid_file)
    with pytest.raises(ChainConfigurationError, match="ABI invalido"):
        _ = invalid.abi


@pytest.mark.asyncio
async def test_chain_client_receipt_none_and_invalid_call_data() -> None:
    client = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(_ok_chain_then_http_error()))
    assert await client.get_transaction_receipt(TX1) is None

    def short_call(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode())
        if payload["method"] == "eth_chainId":
            return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": hex(31337)})
        return httpx.Response(200, json={"jsonrpc": "2.0", "id": 1, "result": "0x1234"})

    bad_call = ChainClient(Settings(_env_file=None), transport=httpx.MockTransport(short_call))
    with pytest.raises(ChainUnavailableError):
        await bad_call.call("getElectionState", [E1])


def test_settings_validation_normalization_and_production_guard() -> None:
    test_settings = Settings(_env_file=None)
    assert test_settings.chain_admin_role == "0x" + keccak(text="ADMIN_ELECTORAL").hex()
    assert test_settings.chain_credential_issuer_role == "0x" + keccak(text="CREDENTIAL_ISSUER").hex()
    assert test_settings.chain_admin_role == (
        "0x8769b49b596cc7ed580cb6e4a7f5aa9c6127fb3b0562428cb28109a1074afab4"
    )
    assert test_settings.chain_credential_issuer_role == (
        "0x5133975c38b830510f2f2cd682e844d90f1cbedf9b784fbcfeabdd6264e7a1c3"
    )
    assert test_settings.contract_abi_path == "abi/VotoChainElection.json"
    assert test_settings.contract_address == CONTRACT
    assert test_settings.chain_configured is True

    parsed = Settings(cors_origins="http://a.test, http://b.test", _env_file=None)
    assert parsed.cors_origins == ["http://a.test", "http://b.test"]
    parsed_json = Settings(cors_origins='["http://c.test"]', _env_file=None)
    assert parsed_json.cors_origins == ["http://c.test"]
    upper_addr = Settings(contract_address="0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512", _env_file=None)
    assert upper_addr.contract_address == CONTRACT.lower()

    with pytest.raises(ValidationError):
        Settings(contract_address="no-es-direccion", _env_file=None)
    with pytest.raises(ValidationError):
        Settings(chain_admin_role="0x1234", _env_file=None)
    with pytest.raises(ValidationError):
        Settings(chain_credential_issuer_role="0x1234", _env_file=None)
    with pytest.raises(ValidationError):
        Settings(wallet_challenge_ttl_seconds=5, _env_file=None)
    with pytest.raises(ValidationError):
        Settings(environment="production", jwt_secret=DEFAULT_JWT_SECRET, _env_file=None)
    with pytest.raises(ValidationError):
        Settings(environment="production", jwt_secret="corto", _env_file=None)
    production = Settings(
        environment="production",
        jwt_secret="secreto-de-produccion-aleatorio-de-48-caracteres-xyz",
        _env_file=None,
    )
    assert production.is_production is True
