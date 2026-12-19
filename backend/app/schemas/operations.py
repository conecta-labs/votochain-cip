from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import OperationStatus, OperationType
from app.schemas.catalog import TX_HASH_PATTERN
from app.schemas.common import ORMModel


class OperationCreateRequest(BaseModel):
    operation_type: OperationType
    idempotency_key: str = Field(min_length=4, max_length=120, pattern=r"^[A-Za-z0-9_.:-]+$")
    ballot_id: str | None = None
    list_id: str | None = None
    participant_id: str | None = None
    reason: str | None = Field(default=None, max_length=300)

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "operation_type": "HABILITAR_PARTICIPANTE",
                    "idempotency_key": "habilitar-eleccion-demo-votante1-nacional",
                    "ballot_id": "a1c2e3f4-5b6d-4a7c-8e9f-0a1b2c3d4e5f",
                    "participant_id": "44444444-4444-4444-8444-444444444441",
                }
            ]
        }
    )


class CallDescriptorOut(BaseModel):
    chain_id: int
    contract_address: str
    function: str
    signature: str
    args: list[Any]
    data: str


class OperationOut(ORMModel):
    id: str
    election_id: str
    operation_type: OperationType
    status: OperationStatus
    idempotency_key: str
    target_type: str | None = None
    target_id: str | None = None
    chain_id: int
    contract_address: str
    call_function: str | None = None
    call_args: list[Any] = Field(default_factory=list)
    call_data: str | None = None
    call: CallDescriptorOut | None = None
    tx_hash: str | None = None
    tx_from: str | None = None
    block_number: int | None = None
    block_hash: str | None = None
    log_index: int | None = None
    event_name: str | None = None
    confirmations: int = 0
    required_confirmations: int = 1
    attempts: int = 0
    max_attempts: int = 20
    next_retry_at: datetime | None = None
    last_error_code: str | None = None
    last_error: str | None = None
    failure_code: str | None = None
    created_by: str | None = None
    created_at: datetime
    updated_at: datetime
    submitted_at: datetime | None = None
    verified_at: datetime | None = None
    confirmed_at: datetime | None = None
    failed_at: datetime | None = None
    idempotent_replay: bool = False


class OperationTxRequest(BaseModel):
    tx_hash: str = Field(pattern=TX_HASH_PATTERN)

    model_config = ConfigDict(json_schema_extra={"examples": [{"tx_hash": "0x" + "11" * 32}]})


class OperationPage(BaseModel):
    items: list[OperationOut]
    total: int
    limit: int
    offset: int


class OperationVerifyOut(BaseModel):
    operation: OperationOut
    verified_now: bool = True
