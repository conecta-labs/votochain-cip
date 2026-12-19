from datetime import datetime

from sqlalchemy import (
    BigInteger,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import JSON

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, UTCDateTime


class ChainOperation(Base):
    """Intencion/registro de una operacion administrativa on-chain.

    Estados: pending -> confirmed | failed.
    Solo se marca `confirmed` tras verificar recibo, evento esperado, chainId,
    contrato destino y rol autorizado del emisor. `failed` revierte la proyeccion
    local y es terminal (puede reintentarse via endpoint /retry con el mismo tx).
    """

    __tablename__ = "chain_operations"
    __table_args__ = (
        UniqueConstraint("election_id", "idempotency_key", name="uq_chain_operations_idem"),
        Index("ix_chain_operations_status_retry", "status", "next_retry_at"),
        Index("ix_chain_operations_election_status", "election_id", "status"),
        UniqueConstraint("tx_hash", name="uq_chain_operations_tx_hash"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), nullable=False, index=True
    )
    operation_type: Mapped[str] = mapped_column(String(40), nullable=False)
    target_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(66), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(120), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)

    status: Mapped[str] = mapped_column(String(20), nullable=False, default="pending")
    tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    call_function: Mapped[str | None] = mapped_column(String(64), nullable=True)
    call_args: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    call_data: Mapped[str | None] = mapped_column(Text, nullable=True)

    tx_from: Mapped[str | None] = mapped_column(String(42), nullable=True)
    block_number: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    block_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    log_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    event_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    confirmations: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    required_confirmations: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    next_retry_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    failure_code: Mapped[str | None] = mapped_column(String(64), nullable=True)

    created_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )
    submitted_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    failed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class ChainEvent(Base):
    """Proyeccion local NO autoritativa de eventos on-chain (auditoria).

    Clave natural: (chain_id, tx_hash, log_index). Sin FKs a usuarios/colegiados.
    Para VoteCast solo se guardan IDs publicos de cadena (eleccion, cedula, opcion);
    nunca se vincula el evento a identidad, nombre, correo, DNI ni sesion.
    Los resultados oficiales SIEMPRE se leen del contrato.
    """

    __tablename__ = "chain_events"
    __table_args__ = (
        UniqueConstraint("chain_id", "tx_hash", "log_index", name="uq_chain_events_log"),
        Index("ix_chain_events_election_block", "election_chain_id", "block_number"),
        Index("ix_chain_events_name", "event_name"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    chain_id: Mapped[int] = mapped_column(Integer, nullable=False)
    contract_address: Mapped[str] = mapped_column(String(42), nullable=False)
    tx_hash: Mapped[str] = mapped_column(String(66), nullable=False, index=True)
    log_index: Mapped[int] = mapped_column(Integer, nullable=False)
    block_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    block_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    event_name: Mapped[str] = mapped_column(String(80), nullable=False)
    election_chain_id: Mapped[str | None] = mapped_column(String(66), nullable=True)
    ballot_chain_id: Mapped[str | None] = mapped_column(String(66), nullable=True)
    list_chain_id: Mapped[str | None] = mapped_column(String(66), nullable=True)
    args: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class ChainIndexState(Base):
    __tablename__ = "chain_index_state"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), unique=True, nullable=False
    )
    last_indexed_block: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )
