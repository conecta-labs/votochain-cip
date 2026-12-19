from datetime import UTC, datetime

from sqlalchemy import DateTime
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import TypeDecorator

from app.core.time import as_utc, utcnow


class Base(DeclarativeBase):
    pass


class UTCDateTime(TypeDecorator):
    """DateTime con zona horaria que siempre devuelve datetimes aware en UTC.

    - PostgreSQL: columna TIMESTAMPTZ nativa.
    - SQLite (pruebas): guarda/recupera naive; este tipo reinyecta tzinfo UTC para que
      las respuestas y comparaciones sean consistentes entre ambos motores.
    """

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect):
        if value is None:
            return None
        return as_utc(value).astimezone(UTC)

    def process_result_value(self, value: datetime | None, dialect):
        if value is None:
            return None
        return as_utc(value).astimezone(UTC)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utcnow,
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(),
        default=utcnow,
        onupdate=utcnow,
        nullable=False,
    )
