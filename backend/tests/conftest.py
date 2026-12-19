"""Configuracion de pruebas: entorno aislado + SQLite en memoria + FakeChainClient.

Las variables de entorno se fijan antes de importar la app. Las pruebas de API usan
SQLite en memoria (misma metadata SQLAlchemy que las migraciones) y un cliente de
cadena falso inyectado por dependency_overrides; el cliente RPC real se prueba aparte
con httpx.MockTransport.
"""

import os

os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = "sqlite+aiosqlite://"
os.environ["JWT_SECRET"] = "test-secret-para-pruebas-con-mas-de-32-caracteres-0123456789"
os.environ["CONTRACT_ADDRESS"] = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512"
os.environ["CHAIN_ID"] = "31337"
os.environ["CHAIN_RPC_URL"] = "http://127.0.0.1:8545"
os.environ["CONTRACT_ABI_PATH"] = "abi/VotoChainElection.json"
os.environ["CHAIN_SYNC_ENABLED"] = "false"
os.environ["RUN_INLINE_WORKER"] = "false"
os.environ["CORS_ORIGINS"] = '["http://localhost:4200"]'
os.environ["WALLET_CHALLENGE_TTL_SECONDS"] = "300"
os.environ["CHAIN_REQUIRED_CONFIRMATIONS"] = "1"
os.environ["CHAIN_MAX_ATTEMPTS"] = "3"
os.environ["CHAIN_RETRY_BASE_SECONDS"] = "2"
os.environ["CHAIN_RETRY_MAX_SECONDS"] = "10"
os.environ["SEED_ADMIN_PASSWORD"] = ""
os.environ["SEED_PERSONERO_PASSWORD"] = ""
os.environ["SEED_VOTANTE_PASSWORD"] = ""

from collections.abc import AsyncGenerator  # noqa: E402

import pytest_asyncio  # noqa: E402
from httpx import ASGITransport, AsyncClient  # noqa: E402
from sqlalchemy.ext.asyncio import (  # noqa: E402
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.api.deps import get_chain_client  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.session import get_session  # noqa: E402
from app.main import app  # noqa: E402
from app.scripts.seed_demo import seed_demo  # noqa: E402
from tests.fakes import FakeChainClient  # noqa: E402


@pytest_asyncio.fixture
async def session_factory() -> AsyncGenerator[async_sessionmaker[AsyncSession], None]:
    engine = create_async_engine(
        "sqlite+aiosqlite://",
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        await seed_demo(session)
    yield factory
    await engine.dispose()


@pytest_asyncio.fixture
async def fake_chain() -> FakeChainClient:
    return FakeChainClient(settings)


@pytest_asyncio.fixture
async def client(
    session_factory: async_sessionmaker[AsyncSession], fake_chain: FakeChainClient
) -> AsyncGenerator[AsyncClient, None]:
    async def override_get_session() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_session] = override_get_session
    app.dependency_overrides[get_chain_client] = lambda: fake_chain
    transport = ASGITransport(app=app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as test_client:
        yield test_client
    app.dependency_overrides.clear()
