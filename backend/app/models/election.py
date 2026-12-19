from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, TimestampMixin, UTCDateTime


class Election(TimestampMixin, Base):
    """Metadata de eleccion + cache del estado on-chain.

    La cadena es la fuente de verdad de `chain_status`; PostgreSQL guarda identidad,
    metadatos e indices de consulta. `chain_election_id` = keccak256(utf8(id)).
    """

    __tablename__ = "elections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    chain_election_id: Mapped[str] = mapped_column(String(66), unique=True, nullable=False)
    chain_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    contract_address: Mapped[str | None] = mapped_column(String(42), nullable=True)
    chain_registered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    chain_registered_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    chain_registered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    chain_status: Mapped[str | None] = mapped_column(String(20), nullable=True)
    chain_status_synced_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    ballots: Mapped[list["Ballot"]] = relationship(
        back_populates="election", lazy="selectin", order_by="Ballot.position"
    )


class Ballot(TimestampMixin, Base):
    """Cedula electoral (Consejo Nacional, Consejo Departamental, Capitulo)."""

    __tablename__ = "ballots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    scope: Mapped[str] = mapped_column(String(20), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Jurisdiccion de la cedula (NULL para Nacional). El bytes32 es keccak256(utf8(jurisdiccion.id))
    jurisdiction_code: Mapped[str | None] = mapped_column(
        String(40), ForeignKey("jurisdictions.code"), nullable=True
    )
    jurisdiction_chain_id: Mapped[str] = mapped_column(String(66), nullable=False)
    chain_ballot_id: Mapped[str] = mapped_column(String(66), unique=True, nullable=False)
    chain_registered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    chain_registered_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    chain_registered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    election: Mapped[Election] = relationship(back_populates="ballots", lazy="selectin")
    lists: Mapped[list["ElectoralList"]] = relationship(
        back_populates="ballot",
        lazy="selectin",
        order_by="ElectoralList.number, ElectoralList.name",
    )


class ElectoralList(TimestampMixin, Base):
    """Lista/opcion de una cedula. El voto en blanco NO es una lista: es bytes32(0)."""

    __tablename__ = "lists"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id"), nullable=False, index=True
    )
    ballot_id: Mapped[str] = mapped_column(String(36), ForeignKey("ballots.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    number: Mapped[int] = mapped_column(Integer, nullable=False)
    jurisdiction_code: Mapped[str | None] = mapped_column(
        String(40), ForeignKey("jurisdictions.code"), nullable=True
    )
    jurisdiction_chain_id: Mapped[str] = mapped_column(String(66), nullable=False)
    color: Mapped[str | None] = mapped_column(String(20), nullable=True)
    chain_list_id: Mapped[str] = mapped_column(String(66), unique=True, nullable=False)
    chain_registered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    chain_registered_tx_hash: Mapped[str | None] = mapped_column(String(66), nullable=True)
    chain_registered_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    ballot: Mapped[Ballot] = relationship(back_populates="lists", lazy="selectin")
    candidates: Mapped[list["Candidate"]] = relationship(
        back_populates="electoral_list", lazy="selectin", order_by="Candidate.position"
    )


class Candidate(Base):
    """Candidato de una lista (metadato administrativo, no relacionado a votos)."""

    __tablename__ = "candidates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    list_id: Mapped[str] = mapped_column(String(36), ForeignKey("lists.id"), nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)

    electoral_list: Mapped[ElectoralList] = relationship(back_populates="candidates", lazy="selectin")
