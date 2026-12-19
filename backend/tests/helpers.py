"""Helpers de prueba: login real, firmas personal_sign y ciclo de operaciones."""

from typing import Any

from eth_account import Account
from eth_account.messages import encode_defunct
from eth_utils import keccak
from httpx import AsyncClient

from app.scripts.seed_demo import (
    SEED_BALLOTS,
    SEED_ELECTION_ID,
    SEED_OPTION_NACIONAL_1,
)
from tests.fakes import ADMIN_ADDR, FakeChainClient

API = "/api/v1"

ADMIN_EMAIL = "admin@votochain.demo"
ADMIN_PASSWORD = "DemoAdmin2026!"
PERSONERO_EMAIL = "personero@votochain.demo"
PERSONERO_PASSWORD = "DemoPersonero2026!"
VOTANTE1_EMAIL = "votante1@votochain.demo"
VOTANTE2_EMAIL = "votante2@votochain.demo"
VOTANTE3_EMAIL = "votante3@votochain.demo"
VOTANTE_PASSWORD = "DemoVotante2026!"

# Cuentas efimeras generadas en tiempo de ejecucion SOLO para las pruebas de firma.
# El repositorio no contiene ninguna clave privada, ni siquiera de prueba.
_ACCOUNT_1 = Account.create()
_ACCOUNT_2 = Account.create()
_ACCOUNT_3 = Account.create()
VOTANTE1_KEY = _ACCOUNT_1.key.hex()
VOTANTE2_KEY = _ACCOUNT_2.key.hex()
VOTANTE3_KEY = _ACCOUNT_3.key.hex()
VOTANTE1_ADDR = _ACCOUNT_1.address.lower()
VOTANTE2_ADDR = _ACCOUNT_2.address.lower()
VOTANTE3_ADDR = _ACCOUNT_3.address.lower()

SEED_BALLOT_IDS = [item["id"] for item in SEED_BALLOTS]
SEED_PARTICIPANT_1 = "f0000000-0000-4000-8000-000000000001"
SEED_PARTICIPANT_2 = "f0000000-0000-4000-8000-000000000002"
SEED_PARTICIPANT_3 = "f0000000-0000-4000-8000-000000000003"
SEED_NATIONAL_LIST_1 = SEED_OPTION_NACIONAL_1


async def login(client: AsyncClient, email: str, password: str) -> dict[str, str]:
    response = await client.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


async def admin_headers(client: AsyncClient) -> dict[str, str]:
    return await login(client, ADMIN_EMAIL, ADMIN_PASSWORD)


async def personero_headers(client: AsyncClient) -> dict[str, str]:
    return await login(client, PERSONERO_EMAIL, PERSONERO_PASSWORD)


async def votante_headers(client: AsyncClient, which: int = 1) -> dict[str, str]:
    emails = {1: VOTANTE1_EMAIL, 2: VOTANTE2_EMAIL, 3: VOTANTE3_EMAIL}
    return await login(client, emails[which], VOTANTE_PASSWORD)


def sign_message(private_key: str, message: str) -> str:
    signed = Account.sign_message(encode_defunct(text=message), private_key=private_key)
    return "0x" + bytes(signed.signature).hex()


async def link_wallet(client: AsyncClient, headers: dict[str, str], private_key: str) -> dict[str, Any]:
    address = Account.from_key(private_key).address
    challenge = await client.post(f"{API}/wallet/challenge", headers=headers, json={"address": address})
    assert challenge.status_code == 201, challenge.text
    data = challenge.json()
    signature = sign_message(private_key, data["message"])
    verified = await client.post(
        f"{API}/wallet/verify",
        headers=headers,
        json={
            "challenge_id": data["challenge_id"],
            "address": address,
            "signature": signature,
        },
    )
    assert verified.status_code == 200, verified.text
    return verified.json()


def tx_hash_for(label: str) -> str:
    return "0x" + keccak(text=f"test-tx:{label}").hex()


def event_args_for(
    op: dict[str, Any], *, wallet: str | None = None, token_id: int = 7, issuance_count: int = 1
) -> dict[str, Any]:
    """Deriva los argumentos del evento esperado (ABI final v1.0.0) desde el calldata real."""
    args = op["call"]["args"]
    op_type = op["operation_type"]
    if op_type == "REGISTRAR_ELECCION":
        return {"electionId": args[0], "name": args[1]}
    if op_type == "REGISTRAR_CEDULA":
        return {
            "electionId": args[0],
            "ballotId": args[1],
            "scope": args[3],
            "jurisdictionId": args[4],
            "name": args[2],
        }
    if op_type == "REGISTRAR_LISTA":
        return {
            "electionId": args[0],
            "ballotId": args[1],
            "optionId": args[2],
            "name": args[3],
        }
    if op_type == "HABILITAR_PARTICIPANTE":
        return {
            "electionId": args[0],
            "voterId": args[1],
            "departmentId": args[2],
            "chapterId": args[3],
        }
    if op_type == "EMITIR_CREDENCIAL":
        return {
            "electionId": args[0],
            "voterId": args[1],
            "wallet": args[2].lower(),
            "tokenId": token_id,
            "issuanceCount": issuance_count,
        }
    if op_type == "REVOCAR_CREDENCIAL":
        assert wallet is not None, "REVOCAR requiere wallet del evento"
        return {
            "electionId": args[0],
            "voterId": args[1],
            "wallet": wallet.lower(),
            "tokenId": token_id,
        }
    if op_type == "ABRIR_ELECCION":
        return {"electionId": args[0], "openedAt": 1_800_000_000}
    if op_type == "CERRAR_ELECCION":
        return {"electionId": args[0], "closedAt": 1_800_000_600}
    raise AssertionError(op_type)


OP_EVENT = {
    "REGISTRAR_ELECCION": "ElectionCreated",
    "REGISTRAR_CEDULA": "BallotCreated",
    "REGISTRAR_LISTA": "OptionAdded",
    "HABILITAR_PARTICIPANTE": "VoterRegistered",
    "EMITIR_CREDENCIAL": "CredentialIssued",
    "REVOCAR_CREDENCIAL": "CredentialRevoked",
    "ABRIR_ELECCION": "ElectionOpened",
    "CERRAR_ELECCION": "ElectionClosed",
}


async def prepare_operation(
    client: AsyncClient,
    headers: dict[str, str],
    op_type: str,
    key: str,
    *,
    election_id: str = SEED_ELECTION_ID,
    **target: Any,
) -> dict[str, Any]:
    response = await client.post(
        f"{API}/admin/elections/{election_id}/operations",
        headers=headers,
        json={"operation_type": op_type, "idempotency_key": key, **target},
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


async def attach_event(
    client: AsyncClient,
    headers: dict[str, str],
    fake: FakeChainClient,
    op: dict[str, Any],
    *,
    tx_label: str | None = None,
    event_name: str | None = None,
    event_args: dict[str, Any] | None = None,
    extra_logs: list[dict[str, Any]] | None = None,
    omit_event: bool = False,
    from_addr: str = ADMIN_ADDR,
    to_addr: str | None = None,
    status: int = 1,
    block_number: int | None = None,
    wallet_for_event: str | None = None,
    attach: bool = True,
) -> tuple[dict[str, Any], str]:
    tx_hash = tx_hash_for(tx_label or op["id"])
    logs: list[dict[str, Any]] = list(extra_logs or [])
    if not omit_event:
        logs.append(
            {
                "name": event_name or OP_EVENT[op["operation_type"]],
                "args": event_args if event_args is not None else event_args_for(op, wallet=wallet_for_event),
            }
        )
    fake.add_receipt(
        tx_hash,
        logs=logs,
        from_addr=from_addr,
        to_addr=to_addr,
        status=status,
        block_number=block_number,
    )
    if not attach:
        return {}, tx_hash
    response = await client.post(
        f"{API}/chain-operations/{op['id']}/tx",
        headers=headers,
        json={"tx_hash": tx_hash},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    if result["status"] == "confirmed" and op["operation_type"] == "ABRIR_ELECCION":
        fake.statuses[op["call"]["args"][0]] = "Abierta"
    if result["status"] == "confirmed" and op["operation_type"] == "CERRAR_ELECCION":
        fake.statuses[op["call"]["args"][0]] = "Cerrada"
    return result, tx_hash


async def run_operation(
    client: AsyncClient,
    headers: dict[str, str],
    fake: FakeChainClient,
    op_type: str,
    key: str,
    *,
    election_id: str = SEED_ELECTION_ID,
    wallet_for_event: str | None = None,
    **target: Any,
) -> dict[str, Any]:
    op = await prepare_operation(client, headers, op_type, key, election_id=election_id, **target)
    result, _ = await attach_event(client, headers, fake, op, wallet_for_event=wallet_for_event)
    return result
