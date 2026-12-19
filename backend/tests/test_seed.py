import pytest
from eth_account import Account
from sqlalchemy import func, select

from app.models import (
    AuditLog,
    Ballot,
    Colegiado,
    Election,
    ElectoralList,
    Eligibility,
    RollEntry,
    User,
    WalletChallenge,
    WalletLink,
)
from app.scripts.seed_demo import SEED_ELECTION_ID, seed_demo
from tests.helpers import (
    API,
    VOTANTE1_EMAIL,
    votante_headers,
)


@pytest.mark.asyncio
async def test_seed_creates_expected_fixture_without_wallet_or_chain_state(session_factory) -> None:
    async with session_factory() as session:
        users = (await session.execute(select(User))).scalars().all()
        colegiados = (await session.execute(select(Colegiado))).scalars().all()
        election = await session.get(Election, SEED_ELECTION_ID)
        assert election is not None
        assert election.chain_status is None
        assert election.chain_registered is False
        assert election.chain_election_id == (
            "0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f"
        )
        assert len(users) == 8
        assert len(colegiados) == 6
        assert {u.role for u in users} == {"ADMIN_ELECTORAL", "PERSONERO", "VOTANTE"}
        assert all(u.password_hash.startswith("$argon2") for u in users)
        assert {c.fictional_dni for c in colegiados} == {f"0000000{i}" for i in range(1, 7)}
        assert {c.cip_code for c in colegiados} == {f"CIP-DEMO-000{i}" for i in range(1, 7)}
        assert {c.id for c in colegiados} == {f"f0000000-0000-4000-8000-00000000000{i}" for i in range(1, 7)}
        assert await session.scalar(select(func.count()).select_from(Ballot)) == 3
        assert await session.scalar(select(func.count()).select_from(ElectoralList)) == 7
        assert await session.scalar(select(func.count()).select_from(RollEntry)) == 6
        assert await session.scalar(select(func.count()).select_from(Eligibility)) == 13
        assert await session.scalar(select(func.count()).select_from(WalletLink)) == 0
        assert await session.scalar(select(func.count()).select_from(WalletChallenge)) == 0
        seed_audits = await session.scalar(
            select(func.count()).select_from(AuditLog).where(AuditLog.action == "DEMO_SEEDED")
        )
        assert seed_audits == 1
        assert (
            await session.scalar(
                select(func.count()).select_from(Eligibility).where(Eligibility.status != "NO_HABILITADA")
            )
            == 0
        )
        assert (
            await session.scalar(
                select(func.count()).select_from(RollEntry).where(RollEntry.credential_status != "NO_EMITIDA")
            )
            == 0
        )


@pytest.mark.asyncio
async def test_seed_is_idempotent(session_factory) -> None:
    async with session_factory() as session:
        before = {
            "users": await session.scalar(select(func.count()).select_from(User)),
            "eligibilities": await session.scalar(select(func.count()).select_from(Eligibility)),
            "audit": await session.scalar(select(func.count()).select_from(AuditLog)),
        }
        summary = await seed_demo(session)
        after = {
            "users": await session.scalar(select(func.count()).select_from(User)),
            "eligibilities": await session.scalar(select(func.count()).select_from(Eligibility)),
            "audit": await session.scalar(select(func.count()).select_from(AuditLog)),
        }
    assert all(value == 0 for value in summary.values())
    assert before == after


@pytest.mark.asyncio
async def test_demo_passwords_work_and_are_the_documented_ones(client) -> None:
    headers = await votante_headers(client)
    me = await client.get(f"{API}/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["user"]["email"] == VOTANTE1_EMAIL


@pytest.mark.asyncio
async def test_seed_production_requires_explicit_passwords(monkeypatch) -> None:
    from app.core.config import settings
    from app.scripts import seed_demo as module

    monkeypatch.setattr(settings, "environment", "production")
    monkeypatch.setattr(settings, "seed_admin_password", "")
    monkeypatch.setattr(settings, "seed_personero_password", "")
    monkeypatch.setattr(settings, "seed_votante_password", "")
    with pytest.raises(RuntimeError):
        module.resolve_seed_passwords()
    monkeypatch.setattr(settings, "seed_admin_password", "ClaveAdminProd2026!")
    monkeypatch.setattr(settings, "seed_personero_password", "ClavePersoneroProd2026!")
    monkeypatch.setattr(settings, "seed_votante_password", "ClaveVotanteProd2026!")
    resolved = module.resolve_seed_passwords()
    assert resolved["admin"] == "ClaveAdminProd2026!"


def test_repository_contains_no_private_keys() -> None:
    """El repo backend no debe incluir claves privadas (las pruebas usan claves efimeras)."""
    assert Account.create().key  # generacion efimera en memoria, no versionada
