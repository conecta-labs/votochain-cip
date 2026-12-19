from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.models.enums import Role, UserStatus
from app.schemas.common import ORMModel


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {"email": "admin@votochain.demo", "password": "DemoAdmin2026!"},
            ]
        }
    )


class ColegiadoOut(ORMModel):
    id: str
    full_name: str
    fictional_dni: str
    cip_code: str
    department_code: str
    chapter_code: str
    status: str


class UserOut(ORMModel):
    id: str
    email: str
    role: Role
    status: UserStatus
    full_name: str | None = None
    last_login_at: datetime | None = None


class WalletBrief(BaseModel):
    address: str
    linked_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserOut


class MeResponse(BaseModel):
    user: UserOut
    colegiado: ColegiadoOut | None = None
    wallet: WalletBrief | None = None
