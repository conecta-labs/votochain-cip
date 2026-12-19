"""Codificacion/decodificacion ABI pura (sin I/O) para llamadas, calldata y logs."""

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from eth_abi import decode as abi_decode
from eth_abi import encode as abi_encode
from eth_abi.exceptions import DecodingError
from eth_utils import keccak, to_checksum_address

_BYTES32_RE = re.compile(r"^0x[0-9a-fA-F]{64}$")


@dataclass(frozen=True)
class AbiSpec:
    functions: dict[str, list[dict[str, Any]]]
    outputs: dict[str, list[dict[str, Any]]]
    events: dict[str, list[dict[str, Any]]]
    event_by_topic: dict[str, str]
    raw: list[dict[str, Any]]


@dataclass
class DecodedLog:
    name: str
    args: dict[str, Any]
    address: str
    log_index: int
    tx_hash: str
    block_number: int | None = None
    block_hash: str | None = None
    raw: dict[str, Any] = field(default_factory=dict)


def _types(inputs: list[dict[str, Any]]) -> list[str]:
    return [item["type"] for item in inputs]


def _signature(item: dict[str, Any]) -> str:
    return f"{item['name']}({','.join(_types(item.get('inputs', [])))})"


def build_abi_spec(abi: list[dict[str, Any]]) -> AbiSpec:
    functions: dict[str, list[dict[str, Any]]] = {}
    outputs: dict[str, list[dict[str, Any]]] = {}
    events: dict[str, list[dict[str, Any]]] = {}
    event_by_topic: dict[str, str] = {}
    for item in abi:
        kind = item.get("type")
        name = item.get("name")
        if not name:
            continue
        if kind == "function":
            functions[name] = list(item.get("inputs", []))
            outputs[name] = list(item.get("outputs", []))
        elif kind == "event":
            events[name] = list(item.get("inputs", []))
            topic = "0x" + keccak(text=_signature(item)).hex()
            event_by_topic[topic.lower()] = name
    return AbiSpec(
        functions=functions,
        outputs=outputs,
        events=events,
        event_by_topic=event_by_topic,
        raw=abi,
    )


def load_abi_file(path: str | Path) -> AbiSpec:
    file_path = Path(path)
    if not file_path.is_file():
        raise FileNotFoundError(f"No existe el ABI en {file_path}")
    try:
        data = json.loads(file_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"ABI ilegible en {file_path}: {exc}") from exc
    abi = data.get("abi") if isinstance(data, dict) else data
    if not isinstance(abi, list) or not abi:
        raise ValueError("El archivo ABI no contiene una lista 'abi' valida")
    spec = build_abi_spec(abi)
    if not spec.functions or not spec.events:
        raise ValueError("El ABI debe declarar funciones y eventos")
    return spec


def _normalize_value(type_: str, value: Any) -> Any:
    if type_.endswith("[]"):
        return [_normalize_value(type_[:-2], item) for item in value]
    if type_ == "address":
        return to_checksum_address(str(value))
    if type_ == "bytes32":
        text = str(value)
        if not _BYTES32_RE.match(text):
            raise ValueError(f"bytes32 invalido: {text!r}")
        return bytes.fromhex(text[2:])
    if type_.startswith("uint") or type_.startswith("int"):
        return int(value)
    if type_ == "bool":
        return bool(value)
    if type_ == "string":
        return str(value)
    if type_.startswith("bytes"):
        text = str(value)
        return bytes.fromhex(text[2:] if text.startswith("0x") else text)
    raise ValueError(f"Tipo ABI no soportado: {type_}")


def function_signature(spec: AbiSpec, name: str) -> str:
    if name not in spec.functions:
        raise KeyError(f"El ABI no declara la funcion {name}")
    inputs = spec.functions[name]
    return f"{name}({','.join(_types(inputs))})"


def encode_call(spec: AbiSpec, name: str, args: list[Any]) -> str:
    if name not in spec.functions:
        raise KeyError(f"El ABI no declara la funcion {name}")
    inputs = spec.functions[name]
    types = _types(inputs)
    if len(args) != len(types):
        raise ValueError(f"{name}: se esperaban {len(types)} argumentos y llegaron {len(args)}")
    selector = keccak(text=function_signature(spec, name))[:4]
    values = [_normalize_value(t, v) for t, v in zip(types, args, strict=True)]
    encoded = abi_encode(types, values)
    return "0x" + (selector + encoded).hex()


def decode_call_result(spec: AbiSpec, name: str, data: str | None) -> Any:
    if name not in spec.outputs:
        raise KeyError(f"El ABI no declara la salida de {name}")
    outputs = spec.outputs[name]
    if not outputs:
        return None
    if not data or data == "0x":
        raise ValueError(f"Respuesta vacia para {name}")
    types = _types(outputs)
    try:
        decoded = abi_decode(types, bytes.fromhex(data[2:]))
    except (DecodingError, ValueError) as exc:
        raise ValueError(f"Respuesta ABI invalida para {name}: {exc}") from exc
    if len(decoded) == 1:
        return decoded[0]
    return dict(zip(types, decoded, strict=True))


def _hex_to_int(value: Any) -> int | None:
    if value is None:
        return None
    if isinstance(value, int):
        return value
    return int(value, 16)


def _decode_topic(type_: str, topic: str) -> Any:
    raw = topic[2:] if topic.startswith("0x") else topic
    if type_ == "address":
        return "0x" + raw[-40:].lower()
    if type_ in ("bytes32", "bytes"):
        return "0x" + raw.rjust(64, "0")[:64].lower()
    if type_.startswith("uint") or type_.startswith("int"):
        return int(raw, 16)
    if type_ == "bool":
        return bool(int(raw, 16))
    return "0x" + raw.lower()


def decode_logs(spec: AbiSpec, logs: list[dict[str, Any]], contract_address: str) -> list[DecodedLog]:
    decoded: list[DecodedLog] = []
    wanted = contract_address.lower()
    for log in logs or []:
        if log.get("removed"):
            continue
        address = str(log.get("address") or "").lower()
        if address != wanted:
            continue
        topics = [str(topic).lower() for topic in log.get("topics") or []]
        if not topics:
            continue
        event_name = spec.event_by_topic.get(topics[0])
        if event_name is None:
            continue
        inputs = spec.events[event_name]
        args: dict[str, Any] = {}
        non_indexed_types: list[str] = []
        non_indexed_names: list[str] = []
        topic_cursor = 1
        for item in inputs:
            if item.get("indexed"):
                if topic_cursor >= len(topics):
                    break
                args[item["name"]] = _decode_topic(item["type"], topics[topic_cursor])
                topic_cursor += 1
            else:
                non_indexed_types.append(item["type"])
                non_indexed_names.append(item["name"])
        data_hex = log.get("data") or "0x"
        if non_indexed_types:
            raw_data = bytes.fromhex(data_hex[2:]) if data_hex not in ("0x", "") else b""
            if raw_data:
                values = abi_decode(non_indexed_types, raw_data)
                for arg_name, value in zip(non_indexed_names, values, strict=True):
                    if isinstance(value, bytes):
                        args[arg_name] = "0x" + value.hex()
                    else:
                        args[arg_name] = value
        tx_hash = str(log.get("transactionHash") or "").lower() or None
        if tx_hash is None:
            continue
        decoded.append(
            DecodedLog(
                name=event_name,
                args=args,
                address=address,
                log_index=int(_hex_to_int(log.get("logIndex")) or 0),
                tx_hash=tx_hash,
                block_number=_hex_to_int(log.get("blockNumber")),
                block_hash=str(log["blockHash"]).lower() if log.get("blockHash") else None,
                raw=log,
            )
        )
    return decoded
