from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, TimestampMixin, UTCDateTime


class User(TimestampMixin, Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('ADMIN_ELECTORAL','VOTANTE','PERSONERO')", name="ck_users_role"),
        CheckConstraint("status IN ('ACTIVO','INACTIVO')", name="ck_users_status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ACTIVO")
    full_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    colegiado: Mapped["Colegiado | None"] = relationship(
        back_populates="user", uselist=False, lazy="selectin"
    )


class Colegiado(TimestampMixin, Base):
    """Perfil de colegiado ficticio para cuentas VOTANTE.

    `id` es el ID publico estable del participante en el padron:
    su bytes32 on-chain es keccak256(utf8(id)). Nunca se usa DNI/nombre/correo en cadena.
    """

    __tablename__ = "colegiados"
    __table_args__ = (CheckConstraint("status IN ('ACTIVO','INACTIVO')", name="ck_colegiados_status"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id"), unique=True, nullable=False, index=True
    )
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    fictional_dni: Mapped[str] = mapped_column(String(8), unique=True, nullable=False)
    cip_code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    department_code: Mapped[str] = mapped_column(String(40), ForeignKey("jurisdictions.code"), nullable=False)
    chapter_code: Mapped[str] = mapped_column(String(40), ForeignKey("jurisdictions.code"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ACTIVO")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    user: Mapped[User] = relationship(back_populates="colegiado", lazy="selectin")
