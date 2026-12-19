"""Autenticacion local: contrasena Argon2id + JWT con expiracion."""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import verify_password
from app.core.time import utcnow
from app.models import User, UserStatus


async def authenticate_user(session: AsyncSession, email: str, password: str) -> User | None:
    """Devuelve el usuario activo si las credenciales son correctas; si no, None.

    No distingue entre correo inexistente, contrasena incorrecta o cuenta inactiva
    para no filtrar informacion.
    """
    normalized = (email or "").strip().lower()
    user = await session.scalar(select(User).where(func.lower(User.email) == normalized))
    if user is None:
        return None
    if not verify_password(password, user.password_hash):
        return None
    if user.status != UserStatus.ACTIVO:
        return None
    user.last_login_at = utcnow()
    return user
