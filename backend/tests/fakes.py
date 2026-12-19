"""Cliente de cadena falso para pruebas de API.

No simula votos ni resultados "inventados": los conteos que devuelve `call` se fijan
explicitamente en cada prueba para verificar que la API los lee del contrato (fake)
sin almacenarlos. El ABI y la codificacion de calldata son los reales del backend.
"""

from typing import Any

from app.chain.abi import (
    AbiSpec,
    DecodedLog,
    encode_call,
    function_signature,
    load_abi_file,
)
from app.chain.abi import decode_logs as real_decode_logs
from app.chain.errors import ChainError, ChainIdMismatchError
from app.core.config import Settings

ADMIN_ADDR = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266"
OTHER_ADDR = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"


def _to_int(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, int):
        return value
    return int(value, 16)


class FakeChainClient:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.configured = settings.chain_configured
        self.abi_spec: AbiSpec = load_abi_file(settings.contract_abi_path)
        self.chain_id_value = settings.chain_id
        self.block_number_value = 1000
        self.receipts: dict[str, dict[str, Any]] = {}
        self.statuses: dict[str, str] = {}
        self.authorized: set[str] = {ADMIN_ADDR}
        self.counts: dict[tuple[str, tuple[str, ...]], Any] = {}
        self.event_logs: list[dict[str, Any]] = []
        self.fail: ChainError | None = None
        self.role_calls: list[tuple[str, str]] = []
        self.call_log: list[tuple[str, tuple[str, ...]]] = []

    async def _check(self) -> None:
        if self.fail is not None:
            raise self.fail

    async def health(self) -> dict[str, Any]:
        if self.fail is not None:
            return {
                "configured": self.configured,
                "reachable": False,
                "error_code": self.fail.code,
                "error": str(self.fail),
            }
        return {
            "configured": self.configured,
            "reachable": True,
            "chain_id": self.chain_id_value,
            "block_number": self.block_number_value,
            "contract_address": self.settings.contract_address,
            "contract_code_present": True,
        }

    async def eth_chain_id(self) -> int:
        await self._check()
        if self.chain_id_value != self.settings.chain_id:
            raise ChainIdMismatchError(
                f"chainId del RPC ({self.chain_id_value}) no coincide con CHAIN_ID ({self.settings.chain_id})"
            )
        return self.chain_id_value

    async def block_number(self) -> int:
        await self._check()
        return self.block_number_value

    async def get_code(self, address: str) -> str:
        await self._check()
        return "0x60806040"

    async def get_election_status(self, election_chain_id: str) -> str:
        await self._check()
        return self.statuses.get(election_chain_id, "Preparacion")

    async def has_role(self, role: str, account: str) -> bool:
        await self._check()
        self.role_calls.append((role, account))
        return account.lower() in self.authorized

    def _key(self, function_name: str, args: list[Any]) -> tuple[str, tuple[str, ...]]:
        return function_name, tuple(str(arg).lower() for arg in args)

    async def call(self, function_name: str, args: list[Any]) -> Any:
        await self._check()
        key = self._key(function_name, args)
        self.call_log.append(key)
        return self.counts.get(key, 0)

    async def get_transaction_receipt(self, tx_hash: str) -> dict[str, Any] | None:
        await self._check()
        return self.receipts.get(tx_hash.lower())

    async def get_logs(self, from_block: int, to_block: int) -> list[dict[str, Any]]:
        await self._check()
        return [log for log in self.event_logs if from_block <= int(log["blockNumber"], 16) <= to_block]

    def function_signature(self, name: str) -> str:
        return function_signature(self.abi_spec, name)

    def encode_function(self, name: str, args: list[Any]) -> str:
        return encode_call(self.abi_spec, name, args)

    def decode_logs(self, logs: list[dict[str, Any]]) -> list[DecodedLog]:
        result: list[DecodedLog] = []
        for index, log in enumerate(logs or []):
            if isinstance(log, DecodedLog):
                result.append(log)
                continue
            if "name" in log and "topics" not in log:
                result.append(
                    DecodedLog(
                        name=log["name"],
                        args=dict(log.get("args") or {}),
                        address=str(log.get("address") or self.settings.contract_address).lower(),
                        log_index=int(log.get("logIndex", index)),
                        tx_hash=str(log.get("transactionHash") or "").lower(),
                        block_number=_to_int(log.get("blockNumber")),
                        block_hash=str(log["blockHash"]).lower() if log.get("blockHash") else None,
                    )
                )
            else:
                result.extend(real_decode_logs(self.abi_spec, [log], self.settings.contract_address))
        return result

    # -- helpers de prueba ---------------------------------------------------
    def add_receipt(
        self,
        tx_hash: str,
        *,
        logs: list[dict[str, Any]] | None = None,
        from_addr: str = ADMIN_ADDR,
        to_addr: str | None = None,
        status: int = 1,
        block_number: int | None = None,
        block_hash: str | None = None,
    ) -> None:
        tx = tx_hash.lower()
        block = self.block_number_value if block_number is None else block_number
        block_hash_value = block_hash or ("0x" + "ab" * 32)
        normalized_logs: list[dict[str, Any]] = []
        for index, log in enumerate(logs or []):
            entry = dict(log)
            entry.setdefault("logIndex", index)
            entry.setdefault("transactionHash", tx)
            entry.setdefault("blockNumber", hex(block))
            entry.setdefault("blockHash", block_hash_value)
            entry.setdefault("address", self.settings.contract_address)
            normalized_logs.append(entry)
        self.receipts[tx] = {
            "transactionHash": tx,
            "status": hex(status),
            "blockNumber": hex(block),
            "blockHash": block_hash_value,
            "from": from_addr.lower(),
            "to": (to_addr or self.settings.contract_address).lower(),
            "logs": normalized_logs,
        }

    def set_count(self, function_name: str, args: list[Any], value: int) -> None:
        self.counts[self._key(function_name, args)] = value
