from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import (
    BallotScope,
    CredentialStatus,
    ElectionStatus,
    EligibilityStatus,
    JurisdictionLevel,
)
from app.schemas.common import ORMModel

ADDRESS_PATTERN = r"^0x[0-9a-fA-F]{40}$"
SIGNATURE_PATTERN = r"^0x[0-9a-fA-F]{130}$"
TX_HASH_PATTERN = r"^0x[0-9a-fA-F]{64}$"


class JurisdictionOut(ORMModel):
    id: str
    code: str
    name: str
    level: JurisdictionLevel
    parent_code: str | None = None
    chain_jurisdiction_id: str


class CandidateOut(ORMModel):
    id: str
    full_name: str
    position: int


class ElectoralListOut(ORMModel):
    id: str
    election_id: str
    ballot_id: str
    name: str
    number: int
    jurisdiction_code: str | None = None
    jurisdiction_chain_id: str
    color: str | None = None
    chain_list_id: str
    chain_registered: bool = False
    chain_registered_tx_hash: str | None = None
    candidates: list[CandidateOut] = Field(default_factory=list)


class BallotOut(ORMModel):
    id: str
    election_id: str
    title: str
    description: str | None = None
    scope: BallotScope
    position: int
    jurisdiction_code: str | None = None
    jurisdiction_chain_id: str
    chain_ballot_id: str
    chain_registered: bool = False
    chain_registered_tx_hash: str | None = None
    lists: list[ElectoralListOut] = Field(default_factory=list)


class ElectionSummaryOut(ORMModel):
    id: str
    name: str
    description: str | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    chain_election_id: str
    chain_id: int | None = None
    contract_address: str | None = None
    chain_registered: bool = False
    chain_registered_tx_hash: str | None = None
    chain_status: ElectionStatus | None = None
    chain_status_synced_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class ElectionDetailOut(ElectionSummaryOut):
    ballots: list[BallotOut] = Field(default_factory=list)


class ElectionStatusOut(BaseModel):
    election_id: str
    chain_election_id: str
    status: ElectionStatus
    source: Literal["chain", "cache"]
    stale: bool = False
    block_number: int | None = None
    synced_at: datetime
    warning: str | None = None


# --- Panel del votante (sin seleccion de voto: solo metadatos y elegibilidad) ---


class ParticipationOptionOut(BaseModel):
    id: str
    chain_id: str
    name: str
    number: int
    jurisdiction_code: str | None = None
    color: str | None = None
    candidates: list[CandidateOut] = Field(default_factory=list)


class ParticipationBallotOut(BaseModel):
    ballot_id: str
    chain_ballot_id: str
    title: str
    description: str | None = None
    scope: BallotScope
    position: int
    eligibility_status: EligibilityStatus
    enabled_tx_hash: str | None = None
    enabled_at: datetime | None = None
    blank_vote_chain_id: str
    options: list[ParticipationOptionOut] = Field(default_factory=list)


class ParticipationOut(BaseModel):
    enrolled: bool = True
    election: ElectionSummaryOut
    participant: dict[str, Any]
    participant_chain_id: str
    wallet: dict[str, Any] | None = None
    roll_entry_id: str
    credential_status: CredentialStatus
    credential_token_id: str | None = None
    credential_tx_hash: str | None = None
    credential_wallet: str | None = None
    credential_issued_at: datetime | None = None
    credential_revoked_at: datetime | None = None
    ballots: list[ParticipationBallotOut] = Field(default_factory=list)

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "enrolled": True,
                "election": {
                    "id": "7b1e4c2a-9d3f-4e5a-8b6c-1f2a3b4c5d6e",
                    "name": "Eleccion CIP Demo 2026",
                    "chain_election_id": "0x8f2a...demo",
                    "chain_status": "Preparacion",
                },
                "participant": {"id": "44444444-4444-4444-8444-444444444441"},
                "participant_chain_id": "0x...",
                "wallet": {
                    "address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
                    "linked_at": "2026-12-19T12:00:00Z",
                },
                "roll_entry_id": "0f0e...demo",
                "credential_status": "NO_EMITIDA",
                "ballots": [],
            }
        }
    )
