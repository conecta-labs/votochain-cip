import pytest

from app.db.base import Base
from app.main import app
from app.scripts.seed_demo import SEED_ELECTION_ID
from app.services.audit_service import AuditDetailError, sanitize_details
from tests.helpers import API, admin_headers

FORBIDDEN_TABLE_FRAGMENTS = ("vote", "voto", "seleccion", "selection", "sufragio", "choice", "selected")
FORBIDDEN_COLUMN_FRAGMENTS = (
    "vote",
    "voto",
    "seleccion",
    "selection",
    "sufragio",
    "choice",
    "selected",
    "candidate_id",
    "candidato_id",
)
FORBIDDEN_SCHEMA_PREFIXES = (
    "vote",
    "voto",
    "selection",
    "seleccion",
    "selected",
    "choice",
    "sufragio",
    "candidate_id",
    "candidato_id",
)


def test_database_schema_has_no_vote_or_selection_storage() -> None:
    for table_name, table in Base.metadata.tables.items():
        lowered = table_name.lower()
        for fragment in FORBIDDEN_TABLE_FRAGMENTS:
            assert fragment not in lowered, f"Tabla prohibida por nombre: {table_name}"
        for column in table.columns:
            col = column.name.lower()
            for fragment in FORBIDDEN_COLUMN_FRAGMENTS:
                assert fragment not in col, f"Columna prohibida: {table_name}.{column.name}"
    assert "chain_events" in Base.metadata.tables
    assert "candidates" in Base.metadata.tables  # metadata de candidatos, no seleccion de voto


def test_openapi_has_no_vote_casting_or_selection_schemas() -> None:
    spec = app.openapi()
    paths = spec["paths"]
    for path, methods in paths.items():
        lowered = path.lower()
        for fragment in ("vote", "voto", "sufragio", "seleccion", "selection", "escrutinio"):
            assert fragment not in lowered, f"Ruta sospechosa: {path}"
        for method in methods:
            if method in ("parameters",):
                continue
            if "/chain-operations/{operation_id}" in path or "/results" in path:
                continue
            assert method.lower() in ("get", "post", "patch", "delete", "put", "options", "head")
    schemas = spec.get("components", {}).get("schemas", {})
    for schema_name, schema in schemas.items():
        for prop in schema.get("properties") or {}:
            lowered = prop.lower()
            # Los conteos de resultados leidos del contrato usan sufijo _votes / votes
            if lowered == "votes" or lowered.endswith("_votes"):
                continue
            for prefix in FORBIDDEN_SCHEMA_PREFIXES:
                assert not lowered.startswith(prefix) and lowered != prefix, (
                    f"Propiedad sospechosa {schema_name}.{prop}"
                )
        # Los schemas de request no deben aceptar seleccion/voto
        if schema.get("properties"):
            assert not (
                {"voto", "vote", "selection", "seleccion", "candidate_id"} & set(schema["properties"])
            )


@pytest.mark.asyncio
async def test_no_vote_endpoints_exist(client) -> None:
    headers = await admin_headers(client)
    attempts = [
        ("post", f"{API}/elections/{SEED_ELECTION_ID}/votes"),
        ("post", f"{API}/elections/{SEED_ELECTION_ID}/vote"),
        ("post", f"{API}/votes"),
        ("post", f"{API}/votos"),
        ("get", f"{API}/votes"),
        ("post", f"{API}/elections/{SEED_ELECTION_ID}/ballots/a1c2e3f4-5b6d-4a7c-8e9f-0a1b2c3d4e5f/vote"),
    ]
    for method, path in attempts:
        kwargs = {"headers": headers}
        if method == "post":
            kwargs["json"] = {}
        response = await getattr(client, method)(path, **kwargs)
        assert response.status_code in (404, 405), (method, path, response.status_code)
        assert response.json()["error"]["code"] in ("NOT_FOUND", "METHOD_NOT_ALLOWED")


def test_audit_sanitizer_rejects_vote_or_secret_keys() -> None:
    forbidden_payloads = [
        {"selection": "lista-1"},
        {"vote": "lista-1"},
        {"voto": "lista-1"},
        {"seleccion": "lista-1"},
        {"selected_list": "x"},
        {"candidate_id": "x"},
        {"candidate": "x"},
        {"lista_seleccionada": "x"},
        {"opcion": "x"},
        {"password": "x"},
        {"secret": "x"},
        {"nested": {"vote_choice": "x"}},
        {"items": [{"seleccion": "x"}]},
    ]
    for payload in forbidden_payloads:
        with pytest.raises(AuditDetailError):
            sanitize_details(payload)
    assert sanitize_details({"address": "0xabc", "count": 2}) == {"address": "0xabc", "count": 2}
    assert sanitize_details(None) == {}


def test_chain_events_vote_projection_is_sanitized() -> None:
    from app.chain.client import ChainClient
    from app.core.config import settings
    from app.services.sync_service import sanitize_event_args

    sanitized = sanitize_event_args(
        "VoteCast",
        {
            "electionId": "0x" + "11" * 32,
            "ballotId": "0x" + "22" * 32,
            "voterId": "0x" + "33" * 32,
            "optionId": "0x" + "00" * 32,
        },
    )
    assert set(sanitized) == {"electionId", "ballotId", "optionId", "es_blanco"}
    assert sanitized["es_blanco"] is True
    assert "voterId" not in sanitized
    assert "wallet" not in sanitized
    assert "participantId" not in sanitized
    # El cliente real de cadena existe y esta configurado en pruebas
    assert ChainClient(settings).configured is True
