"""Cliente JSON-RPC minimo (httpx) + codificacion ABI para el contrato electoral.

No firma transacciones ni guarda claves privadas: solo lee estado/recibos/logs,
codifica calldata para que la billetera autorizada (MetaMask) firme, y verifica
resultados contra el chainId/contrato configurados.
"""

from functools import lru_cache
from typing import Any

import httpx

from app.chain.abi import (
    AbiSpec,
    DecodedLog,
    decode_call_result,
    decode_logs,
    encode_call,
    function_signature,
    load_abi_file,
)
from app.chain.errors import (
    ChainConfigurationError,
    ChainError,
    ChainIdMismatchError,
    ChainNotConfiguredError,
    ChainUnavailableError,
)
from app.core.config import Settings
from app.core.errors import ErrorCode

_STATUS_BY_UINT = {0: "Preparacion", 1: "Abierta", 2: "Cerrada"}


@lru_cache(maxsize=8)
def _load_abi_cached(path: str) -> AbiSpec:
    spec = load_abi_file(path)
    # Validacion temprana de la interfaz minima del ABI final v1.0.0 (Carril 3).
    required_functions = {
        "createElection",
        "createBallot",
        "addOption",
        "registerVoter",
        "issueCredential",
        "revokeCredential",
        "openElection",
        "closeElection",
        "getElectionState",
        "getOptionVotes",
        "getBallotBlankVotes",
        "getBallotTotalVotes",
        "hasRole",
    }
    required_events = {
        "ElectionCreated",
        "BallotCreated",
        "OptionAdded",
        "VoterRegistered",
        "CredentialIssued",
        "CredentialRevoked",
        "ElectionOpened",
        "ElectionClosed",
        "VoteCast",
    }
    missing_functions = sorted(required_functions - set(spec.functions))
    missing_events = sorted(required_events - set(spec.events))
    if missing_functions or missing_events:
        raise ValueError(f"ABI incompleto. Faltan funciones={missing_functions} eventos={missing_events}")
    return spec


class ChainClient:
    def __init__(self, settings: Settings, *, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self._transport = transport
        self._chain_checked = False

    # -- configuracion / ABI ------------------------------------------------
    @property
    def configured(self) -> bool:
        return self.settings.chain_configured

    @property
    def abi(self) -> AbiSpec:
        if not self.configured:
            raise ChainNotConfiguredError()
        try:
            return _load_abi_cached(self.settings.contract_abi_path)
        except FileNotFoundError as exc:
            raise ChainConfigurationError(
                f"No se encontro el ABI en {self.settings.contract_abi_path}",
                code=ErrorCode.CHAIN_ABI_MISSING,
            ) from exc
        except ValueError as exc:
            raise ChainConfigurationError(f"ABI invalido: {exc}") from exc

    def function_signature(self, name: str) -> str:
        return function_signature(self.abi, name)

    def encode_function(self, name: str, args: list[Any]) -> str:
        return encode_call(self.abi, name, args)

    def decode_logs(self, logs: list[dict[str, Any]]) -> list[DecodedLog]:
        if not self.configured:
            raise ChainNotConfiguredError()
        return decode_logs(self.abi, logs, self.settings.contract_address)

    # -- JSON-RPC -----------------------------------------------------------
    async def _rpc(self, method: str, params: list[Any]) -> Any:
        if not self.configured:
            raise ChainNotConfiguredError()
        payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        try:
            async with httpx.AsyncClient(
                transport=self._transport,
                timeout=self.settings.chain_request_timeout_seconds,
            ) as client:
                response = await client.post(self.settings.chain_rpc_url, json=payload)
        except httpx.HTTPError as exc:
            raise ChainUnavailableError(f"No se pudo contactar el RPC: {exc}") from exc
        if response.status_code != 200:
            raise ChainUnavailableError(f"RPC HTTP {response.status_code}")
        try:
            data = response.json()
        except ValueError as exc:
            raise ChainUnavailableError("Respuesta RPC no es JSON") from exc
        if not isinstance(data, dict):
            raise ChainUnavailableError("Respuesta RPC invalida")
        if data.get("error"):
            error = data["error"]
            raise ChainUnavailableError(f"RPC error: {error.get('message', error)}")
        return data.get("result")

    async def eth_chain_id(self) -> int:
        if not self.configured:
            raise ChainNotConfiguredError()
        result = await self._rpc("eth_chainId", [])
        try:
            chain_id = int(result, 16)
        except (TypeError, ValueError) as exc:
            raise ChainUnavailableError("eth_chainId devolvio un valor invalido") from exc
        if chain_id != self.settings.chain_id:
            raise ChainIdMismatchError(
                f"chainId del RPC ({chain_id}) no coincide con CHAIN_ID ({self.settings.chain_id})"
            )
        self._chain_checked = True
        return chain_id

    async def _ensure_chain(self) -> None:
        if not self._chain_checked:
            await self.eth_chain_id()

    async def block_number(self) -> int:
        await self._ensure_chain()
        result = await self._rpc("eth_blockNumber", [])
        try:
            return int(result, 16)
        except (TypeError, ValueError) as exc:
            raise ChainUnavailableError("eth_blockNumber devolvio un valor invalido") from exc

    async def get_code(self, address: str) -> str:
        await self._ensure_chain()
        result = await self._rpc("eth_getCode", [address, "latest"])
        return result if isinstance(result, str) else "0x"

    async def get_transaction_receipt(self, tx_hash: str) -> dict[str, Any] | None:
        await self._ensure_chain()
        result = await self._rpc("eth_getTransactionReceipt", [tx_hash])
        if result is None:
            return None
        if not isinstance(result, dict):
            raise ChainUnavailableError("Recibo de transaccion invalido")
        return result

    async def get_logs(self, from_block: int, to_block: int) -> list[dict[str, Any]]:
        await self._ensure_chain()
        result = await self._rpc(
            "eth_getLogs",
            [
                {
                    "address": self.settings.contract_address,
                    "fromBlock": hex(from_block),
                    "toBlock": hex(to_block),
                }
            ],
        )
        if result is None:
            return []
        if not isinstance(result, list):
            raise ChainUnavailableError("eth_getLogs devolvio un valor invalido")
        return result

    async def call(self, function_name: str, args: list[Any]) -> Any:
        await self._ensure_chain()
        data = self.encode_function(function_name, args)
        result = await self._rpc(
            "eth_call",
            [{"to": self.settings.contract_address, "data": data}, "latest"],
        )
        try:
            return decode_call_result(self.abi, function_name, result)
        except (ValueError, KeyError) as exc:
            raise ChainUnavailableError(f"Respuesta eth_call invalida para {function_name}: {exc}") from exc

    async def get_election_status(self, election_chain_id: str) -> str:
        value = await self.call("getElectionState", [election_chain_id])
        try:
            return _STATUS_BY_UINT[int(value)]
        except (KeyError, TypeError, ValueError) as exc:
            raise ChainConfigurationError(f"Estado de eleccion on-chain desconocido: {value!r}") from exc

    async def has_role(self, role: str, account: str) -> bool:
        return bool(await self.call("hasRole", [role, account]))

    async def health(self) -> dict[str, Any]:
        if not self.configured:
            return {"configured": False, "reachable": False}
        try:
            chain_id = await self.eth_chain_id()
            block = await self.block_number()
            code = await self.get_code(self.settings.contract_address)
            return {
                "configured": True,
                "reachable": True,
                "chain_id": chain_id,
                "block_number": block,
                "contract_address": self.settings.contract_address,
                "contract_code_present": code not in ("0x", "0x0", "", None),
            }
        except ChainError as exc:
            return {
                "configured": True,
                "reachable": False,
                "error_code": exc.code,
                "error": str(exc),
            }
