"""Lectura de estado y resultados oficiales directamente del contrato.

- `get_live_status`: getElectionState on-chain; si el RPC falla se devuelve el ultimo
  estado cacheado marcado `stale=true` (nunca se inventa estado).
- `get_results`: conteos on-chain con vistas planas del ABI final v1.0.0
  (`getOptionVotes` / `getBallotBlankVotes` / `getBallotTotalVotes`). Si la cadena no responde se
  devuelve 503; NO hay fallback a totales locales porque PostgreSQL no almacena votos ni conteos.
"""

import asyncio
from datetime import datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.chain.client import ChainClient
from app.chain.errors import (
    ChainConfigurationError,
    ChainError,
    ChainNotConfiguredError,
    chain_error_to_api,
)
from app.core.config import settings
from app.core.errors import ErrorCode, conflict
from app.core.time import utcnow
from app.models import Election, ElectionStatus
from app.schemas.audit import BallotResultOut, ElectionResultsOut, ListResultOut
from app.schemas.catalog import ElectionStatusOut


def _ensure_contract(election: Election, chain: ChainClient) -> None:
    if not chain.configured:
        raise ChainNotConfiguredError()
    if not election.contract_address or not settings.chain_configured:
        raise ChainNotConfiguredError("La eleccion no tiene contrato configurado (CONTRACT_ADDRESS)")
    if election.contract_address.lower() != settings.contract_address.lower():
        raise ChainConfigurationError(
            "La eleccion fue creada para otro contrato distinto al configurado actualmente"
        )
    if election.chain_id is not None and election.chain_id != settings.chain_id:
        raise ChainConfigurationError(
            "La eleccion fue creada para otro chainId distinto al configurado actualmente"
        )


async def get_live_status(session: AsyncSession, election: Election, chain: ChainClient) -> ElectionStatusOut:
    if not election.chain_registered:
        if election.chain_status is not None:
            return ElectionStatusOut(
                election_id=election.id,
                chain_election_id=election.chain_election_id,
                status=ElectionStatus(election.chain_status),
                source="cache",
                stale=False,
                synced_at=election.chain_status_synced_at or election.created_at,
                warning="La eleccion aun no ha sido registrada en cadena",
            )
        raise conflict(ErrorCode.ELECTION_NOT_REGISTERED, "La eleccion aun no ha sido registrada en cadena")
    try:
        _ensure_contract(election, chain)
        await chain.eth_chain_id()
        status = await chain.get_election_status(election.chain_election_id)
        block_number = await chain.block_number()
    except ChainError as exc:
        if election.chain_status is not None:
            return ElectionStatusOut(
                election_id=election.id,
                chain_election_id=election.chain_election_id,
                status=ElectionStatus(election.chain_status),
                source="cache",
                stale=True,
                synced_at=election.chain_status_synced_at or election.created_at,
                warning=f"No se pudo consultar la cadena ({exc.code}); se muestra el ultimo estado conocido",
            )
        raise chain_error_to_api(exc) from exc
    now = utcnow()
    election.chain_status = status
    election.chain_status_synced_at = now
    await session.commit()
    return ElectionStatusOut(
        election_id=election.id,
        chain_election_id=election.chain_election_id,
        status=ElectionStatus(status),
        source="chain",
        stale=False,
        block_number=block_number,
        synced_at=now,
    )


async def get_results(session: AsyncSession, election: Election, chain: ChainClient) -> ElectionResultsOut:
    try:
        _ensure_contract(election, chain)
    except ChainError as exc:
        raise chain_error_to_api(exc) from exc
    if not election.chain_registered:
        raise conflict(ErrorCode.ELECTION_NOT_REGISTERED, "La eleccion aun no ha sido registrada en cadena")
    ballots = sorted(election.ballots, key=lambda item: (item.position, item.created_at))
    calls: list[tuple[str, str, str | None, str, list[str]]] = []
    for ballot in ballots:
        calls.append(
            (
                "blank",
                ballot.id,
                None,
                "getBallotBlankVotes",
                [election.chain_election_id, ballot.chain_ballot_id],
            )
        )
        calls.append(
            (
                "total",
                ballot.id,
                None,
                "getBallotTotalVotes",
                [election.chain_election_id, ballot.chain_ballot_id],
            )
        )
        for electoral_list in ballot.lists:
            calls.append(
                (
                    "list",
                    ballot.id,
                    electoral_list.id,
                    "getOptionVotes",
                    [
                        election.chain_election_id,
                        ballot.chain_ballot_id,
                        electoral_list.chain_list_id,
                    ],
                )
            )
    try:
        await chain.eth_chain_id()
        live_status = await chain.get_election_status(election.chain_election_id)
        values = await asyncio.gather(*(chain.call(name, args) for _, _, _, name, args in calls))
        read_block = await chain.block_number()
    except ChainError as exc:
        raise chain_error_to_api(exc) from exc
    now: datetime = utcnow()
    results: dict[str, dict[str, int]] = {ballot.id: {"blank": 0, "total": 0} for ballot in ballots}
    list_votes: dict[str, int] = {}
    for (kind, ballot_id, list_id, _, _), value in zip(calls, values, strict=True):
        count = int(value)
        if kind == "blank":
            results[ballot_id]["blank"] = count
        elif kind == "total":
            results[ballot_id]["total"] = count
        elif list_id is not None:
            list_votes[list_id] = count

    election.chain_status = live_status
    election.chain_status_synced_at = now
    await session.commit()

    ballot_results: list[BallotResultOut] = []
    for ballot in ballots:
        lists_out = [
            ListResultOut(
                list_id=item.id,
                chain_list_id=item.chain_list_id,
                name=item.name,
                number=item.number,
                jurisdiction_code=item.jurisdiction_code,
                votes=list_votes.get(item.id, 0),
            )
            for item in sorted(ballot.lists, key=lambda value: (value.number, value.name))
        ]
        ballot_results.append(
            BallotResultOut(
                ballot_id=ballot.id,
                chain_ballot_id=ballot.chain_ballot_id,
                title=ballot.title,
                scope=ballot.scope,
                blank_votes=results[ballot.id]["blank"],
                total_votes=results[ballot.id]["total"],
                lists=lists_out,
            )
        )
    return ElectionResultsOut(
        election_id=election.id,
        chain_election_id=election.chain_election_id,
        chain_id=settings.chain_id,
        contract_address=settings.contract_address,
        status=ElectionStatus(live_status),
        block_number=read_block,
        read_at=now,
        ballots=ballot_results,
    )
