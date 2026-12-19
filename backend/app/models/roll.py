from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, TimestampMixin, UTCDateTime


class RollEntry(TimestampMixin, Base):
    """Participante incluido en el padron de una eleccion (identidad estable = colegiado.id)."""

    __tablename__ = "roll_entries"
    __table_args__ = (UniqueConstraint("election_id", "participant_id", name="uq_roll_election_participant"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), nullable=False, index=True
    )
    participant_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("colegiados.id"), nullable=False, index=True
    )
    chain_registered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    chain_registered_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    chain_registered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    credential_status: Mapped[str] = mapped_column(String(32), nullable=False, default="NO_EMITIDA")
    credential_token_id: Mapped[str | None] = mapped_column(String(78), nullable=True)
    credential_wallet: Mapped[str | None] = mapped_column(String(42), nullable=True)
    credential_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    credential_issued_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    credential_revoked_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    credential_revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    colegiado: Mapped["Colegiado"] = relationship(lazy="selectin")  # type: ignore[name-defined]  # noqa: F821
    eligibilities: Mapped[list["Eligibility"]] = relationship(
        back_populates="roll_entry", lazy="selectin", order_by="Eligibility.created_at"
    )


class Eligibility(TimestampMixin, Base):
    """Elegibilidad de un participante para una cedula APLICABLE a su jurisdiccion.

    Se crea solo si la cedula aplica al colegiado (Nacional siempre; Departamental si
    coincide su departamento; Capitulo si coincide su capitulo). `jurisdiction_chain_id`
    es el bytes32 de la jurisdiccion de la cedula (bytes32(0) para Nacional).
    `status` es proyeccion del estado on-chain; solo pasa a HABILITADA cuando la operacion
    HABILITAR_PARTICIPANTE (registerVoter) se confirma con recibo + evento verificados.
    """

    __tablename__ = "eligibilities"
    __table_args__ = (UniqueConstraint("roll_entry_id", "ballot_id", name="uq_eligibility_entry_ballot"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    roll_entry_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("roll_entries.id"), nullable=False, index=True
    )
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), nullable=False, index=True
    )
    ballot_id: Mapped[str] = mapped_column(String(36), ForeignKey("ballots.id"), nullable=False, index=True)
    jurisdiction_chain_id: Mapped[str] = mapped_column(String(66), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="NO_HABILITADA")
    enabled_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    enabled_wallet: Mapped[str | None] = mapped_column(String(42), nullable=True)
    enabled_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    roll_entry: Mapped[RollEntry] = relationship(back_populates="eligibilities", lazy="selectin")
    ballot: Mapped["Ballot"] = relationship(lazy="selectin")  # type: ignore[name-defined]  # noqa: F821
