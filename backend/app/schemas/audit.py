from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.models.enums import ElectionStatus
from app.schemas.common import ORMModel


class AuditLogOut(ORMModel):
    id: str
    actor_user_id: str | None = None
    actor_role: str | None = None
    action: str
    entity_type: str
    entity_id: str | None = None
    election_id: str | None = None
    details: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class AuditLogPage(BaseModel):
    items: list[AuditLogOut]
    total: int
    limit: int
    offset: int


class ChainEventOut(ORMModel):
    id: str
    chain_id: int
    contract_address: str
    tx_hash: str
    log_index: int
    block_number: int
    block_hash: str | None = None
    event_name: str
    election_chain_id: str | None = None
    ballot_chain_id: str | None = None
    list_chain_id: str | None = None
    args: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class ChainEventPage(BaseModel):
    authoritative: Literal[False] = False
    source: str = "proyeccion_local_de_eventos_onchain"
    note: str = (
        "Proyeccion no autoritativa con txHash + logIndex + blockNumber. "
        "Los resultados oficiales se leen siempre del contrato."
    )
    items: list[ChainEventOut]
    total: int
    limit: int
    offset: int


class ListResultOut(BaseModel):
    list_id: str
    chain_list_id: str
    name: str
    number: int
    jurisdiction_code: str | None = None
    votes: int


class BallotResultOut(BaseModel):
    ballot_id: str
    chain_ballot_id: str
    title: str
    scope: str
    blank_votes: int
    total_votes: int
    lists: list[ListResultOut] = Field(default_factory=list)


class ElectionResultsOut(BaseModel):
    election_id: str
    chain_election_id: str
    chain_id: int
    contract_address: str
    status: ElectionStatus
    authoritative: Literal[True] = True
    source: Literal["smart_contract"] = "smart_contract"
    block_number: int
    read_at: datetime
    ballots: list[BallotResultOut] = Field(default_factory=list)
    note: str = (
        "Conteo leido en vivo del contrato configurado. No se calcula ni almacena en PostgreSQL. "
        "En un MVP EVM convencional los votos y la direccion del votante pueden correlacionarse en cadena."
    )
