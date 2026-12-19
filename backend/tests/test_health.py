import pytest
from httpx import AsyncClient

from app.chain.errors import ChainUnavailableError

API = "/api/v1"


@pytest.mark.asyncio
async def test_health_ok(client: AsyncClient) -> None:
    response = await client.get(f"{API}/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "VotoChain CIP API"
    assert payload["database"] == "ok"
    assert payload["environment"] == "test"
    assert payload["chain"]["reachable"] is True
    assert payload["chain"]["chain_id"] == 31337
    assert payload["timestamp"]


@pytest.mark.asyncio
async def test_health_reports_unreachable_chain_without_failing(client: AsyncClient, fake_chain) -> None:
    fake_chain.fail = ChainUnavailableError("RPC caido")
    response = await client.get(f"{API}/health")
    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["chain"]["reachable"] is False
    assert payload["chain"]["error_code"] == "CHAIN_UNAVAILABLE"


@pytest.mark.asyncio
async def test_root_info(client: AsyncClient) -> None:
    response = await client.get("/")
    assert response.status_code == 200
    assert response.json()["api"] == "/api/v1"
