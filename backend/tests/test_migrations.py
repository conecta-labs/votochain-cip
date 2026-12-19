import os
import sqlite3
import subprocess
import sys
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateTable

from app.core.config import settings
from app.db.base import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]


def test_jurisdictions_ddl_has_unique_code_for_postgres_foreign_key() -> None:
    """PostgreSQL exige que jurisdictions.code sea unico ANTES de crear la FK parent_code.

    En SQLite el fallo no se veia; el E2E contra PostgreSQL destapo
    'no unique constraint matching given keys for referenced table jurisdictions'.
    """
    table = Base.metadata.tables["jurisdictions"]
    ddl = str(CreateTable(table).compile(dialect=postgresql.dialect()))
    assert "UNIQUE (code)" in ddl
    assert "UNIQUE (chain_jurisdiction_id)" in ddl
    assert "FOREIGN KEY(parent_code) REFERENCES jurisdictions (code)" in ddl

    migration = (BACKEND_DIR / "migrations" / "versions" / "0001_initial_initial_schema.py").read_text(
        encoding="utf-8"
    )
    block = migration[
        migration.index("op.create_table('jurisdictions'") : migration.index("op.create_table('users'")
    ]
    assert "sa.UniqueConstraint('code')" in block
    assert "sa.UniqueConstraint('chain_jurisdiction_id')" in block
    assert "ix_jurisdictions_code" not in migration


def test_alembic_upgrade_downgrade_and_tables_match_models(tmp_path: Path) -> None:
    db_path = tmp_path / "migration_test.db"
    original_url = settings.database_url
    settings.database_url = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    try:
        cfg = Config(str(BACKEND_DIR / "alembic.ini"))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
        cfg.set_main_option("sqlalchemy.url", settings.database_url)

        command.upgrade(cfg, "head")
        with sqlite3.connect(db_path) as conn:
            tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            indexes = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='index'")}
            version = conn.execute("SELECT version_num FROM alembic_version").fetchone()[0]
        assert version == "0001_initial"
        assert set(Base.metadata.tables).issubset(tables)
        assert "alembic_version" in tables
        assert "uq_wallet_links_active_user" in indexes
        assert "uq_wallet_links_active_address" in indexes
        with sqlite3.connect(db_path) as conn:
            unique_found = False
            for row in conn.execute("PRAGMA index_list('chain_events')"):
                if row[2] == 1:
                    cols = [info[2] for info in conn.execute(f"PRAGMA index_info('{row[1]}')")]
                    if cols == ["chain_id", "tx_hash", "log_index"]:
                        unique_found = True
            assert unique_found
        for forbidden in ("votes", "votos", "vote_choices"):
            assert forbidden not in tables

        # No existen columnas de seleccion/voto en el esquema migrado
        with sqlite3.connect(db_path) as conn:
            for table in Base.metadata.tables:
                columns = [row[1].lower() for row in conn.execute(f"PRAGMA table_info({table})")]
                for column in columns:
                    assert "vote" not in column and "voto" not in column, (table, column)
                    assert "selection" not in column and "seleccion" not in column

        # Downgrade completo y re-upgrade
        command.downgrade(cfg, "base")
        with sqlite3.connect(db_path) as conn:
            remaining = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert remaining <= {"alembic_version"}
        command.upgrade(cfg, "head")

        # El script de seed funciona contra la base migrada y es idempotente
        env = os.environ.copy()
        env["DATABASE_URL"] = settings.database_url
        env["ENVIRONMENT"] = "test"
        env["JWT_SECRET"] = "test-secret-para-migraciones-con-mas-de-32-caracteres-000"
        first = subprocess.run(
            [sys.executable, "-m", "app.scripts.seed_demo"],
            cwd=BACKEND_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        assert first.returncode == 0, first.stderr
        assert '"seed": "ok"' in first.stdout
        second = subprocess.run(
            [sys.executable, "-m", "app.scripts.seed_demo"],
            cwd=BACKEND_DIR,
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        assert second.returncode == 0, second.stderr
        with sqlite3.connect(db_path) as conn:
            assert conn.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 8
            assert conn.execute("SELECT COUNT(*) FROM colegiados").fetchone()[0] == 6
            assert conn.execute("SELECT COUNT(*) FROM jurisdictions").fetchone()[0] == 6
            assert conn.execute("SELECT COUNT(*) FROM ballots").fetchone()[0] == 3
            assert conn.execute("SELECT COUNT(*) FROM lists").fetchone()[0] == 7
            assert conn.execute("SELECT COUNT(*) FROM roll_entries").fetchone()[0] == 6
            assert conn.execute("SELECT COUNT(*) FROM eligibilities").fetchone()[0] == 13
            assert conn.execute("SELECT COUNT(*) FROM wallet_links").fetchone()[0] == 0
            assert conn.execute("SELECT COUNT(*) FROM chain_operations").fetchone()[0] == 0
            # Alineacion con contracts/exports/demo-seed.json
            row = conn.execute(
                "SELECT chain_election_id, name FROM elections WHERE id = ?",
                ("e1000000-0000-4000-8000-000000000001",),
            ).fetchone()
            assert row == (
                "0x8583f4982775fe4f6e6f37da08b1d6d402381f6d160e42e16ba5419ea8dced6f",
                "Elecciones Generales CIP 2026 (Demo)",
            )
    finally:
        settings.database_url = original_url
