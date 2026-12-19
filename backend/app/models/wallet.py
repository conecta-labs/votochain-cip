from datetime import datetime

from sqlalchemy import ForeignKey, Index, String, Text, text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, UTCDateTime


class WalletAddress(Base):
    """Registro global direccion -> primera identidad.

    Una direccion no puede asignarse a identidades distintas, ni siquiera tras
    revocarse o reemplazarse el vinculo. La PK en `address` lo garantiza en BD.
    """

    __tablename__ = "wallet_addresses"

    address: Mapped[str] = mapped_column(String(42), primary_key=True)
    first_user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class WalletLink(Base):
    __tablename__ = "wallet_links"
    __table_args__ = (
        Index(
            "uq_wallet_links_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'ACTIVA'"),
            sqlite_where=text("status = 'ACTIVA'"),
        ),
        Index(
            "uq_wallet_links_active_address",
            "address",
            unique=True,
            postgresql_where=text("status = 'ACTIVA'"),
            sqlite_where=text("status = 'ACTIVA'"),
        ),
        Index("ix_wallet_links_user_status", "user_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    address: Mapped[str] = mapped_column(String(42), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ACTIVA")
    linked_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    ended_reason: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class WalletChallenge(Base):
    __tablename__ = "wallet_challenges"
    __table_args__ = (Index("ix_wallet_challenges_user_status", "user_id", "status"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    address: Mapped[str] = mapped_column(String(42), nullable=False)
    nonce: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="PENDIENTE")
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
