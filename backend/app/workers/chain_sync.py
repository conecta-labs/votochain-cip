"""Worker de sincronizacion on-chain.

Ejecuta en cada ciclo:
1. Verificacion de operaciones `pending` con txHash y reintento vencido.
2. Refresco del estado cacheado de elecciones registradas (fuente: contrato).
3. Escaneo incremental de logs del contrato hacia `chain_events` (proyeccion NO autoritativa).

Se ejecuta embebido en la API si RUN_INLINE_WORKER=true, o como proceso aparte:
    python -m app.workers.chain_sync
"""

import asyncio
import logging
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.chain.client import ChainClient
from app.chain.errors import ChainError
from app.core.config import settings
from app.db.session import SessionLocal
from app.models import Election
from app.services.sync_service import (
    run_pending_verifications,
    scan_election_events,
    sync_registered_election_statuses,
)

logger = logging.getLogger("votochain.chain_sync")


async def run_sync_cycle(
    session_factory: async_sessionmaker[AsyncSession], chain: ChainClient
) -> dict[str, Any]:
    stats: dict[str, Any] = {
        "operations_processed": 0,
        "statuses_changed": 0,
        "events_indexed": 0,
    }
    async with session_factory() as session:
        try:
            stats["operations_processed"] = await run_pending_verifications(session, chain)
        except Exception:  # noqa: BLE001
            await session.rollback()
            logger.exception("Fallo la verificacion de operaciones pendientes")
            raise

    if not chain.configured:
        return stats

    async with session_factory() as session:
        try:
            stats["statuses_changed"] = await sync_registered_election_statuses(session, chain)
        except ChainError as exc:
            await session.rollback()
            logger.warning("No se pudieron refrescar estados on-chain: %s", exc)
            return stats

    if settings.chain_event_scan_enabled:
        async with session_factory() as session:
            election_ids = list(
                (await session.execute(select(Election.id).where(Election.chain_registered.is_(True))))
                .scalars()
                .all()
            )
        for election_id in election_ids:
            async with session_factory() as session:
                election = await session.get(Election, election_id)
                if election is None or not election.chain_registered:
                    continue
                try:
                    stats["events_indexed"] += await scan_election_events(session, election, chain)
                    await session.commit()
                except ChainError as exc:
                    await session.rollback()
                    logger.warning("Escaneo de eventos omitido para %s: %s", election_id, exc)
                    break
    return stats


async def chain_sync_loop(session_factory: async_sessionmaker[AsyncSession], chain: ChainClient) -> None:
    while True:
        try:
            await run_sync_cycle(session_factory, chain)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("Ciclo de sincronizacion on-chain fallido; se reintentara")
        await asyncio.sleep(settings.chain_sync_interval_seconds)


async def _main() -> None:
    logging.basicConfig(level=logging.INFO)
    chain = ChainClient(settings)
    logger.info(
        "Worker on-chain iniciado (intervalo=%ss, chain_sync_enabled=%s)",
        settings.chain_sync_interval_seconds,
        settings.chain_sync_enabled,
    )
    await chain_sync_loop(SessionLocal, chain)


if __name__ == "__main__":
    asyncio.run(_main())
