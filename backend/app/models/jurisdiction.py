from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ids import new_id
from app.core.time import utcnow
from app.db.base import Base, UTCDateTime
from app.models.enums import JurisdictionLevel


class Jurisdiction(Base):
    __tablename__ = "jurisdictions"
    __table_args__ = (
        CheckConstraint(
            "level IN ('NACIONAL','DEPARTAMENTAL','CAPITULO')",
            name="ck_jurisdictions_level",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    level: Mapped[str] = mapped_column(String(20), nullable=False)
    # bytes32 on-chain = keccak256(utf8(id)); mismo bytes32 en cedula y en votante
    chain_jurisdiction_id: Mapped[str] = mapped_column(String(66), unique=True, nullable=False)
    parent_code: Mapped[str | None] = mapped_column(
        String(40), ForeignKey("jurisdictions.code"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)

    def level_enum(self) -> JurisdictionLevel:
        return JurisdictionLevel(self.level)
