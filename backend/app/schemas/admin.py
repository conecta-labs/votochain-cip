from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator

from app.models.enums import (
    BallotScope,
    CredentialStatus,
    EligibilityStatus,
    JurisdictionLevel,
    Role,
    UserStatus,
)
from app.schemas.auth import ColegiadoOut
from app.schemas.wallet import WalletInfo


class JurisdictionCreate(BaseModel):
    code: str = Field(pattern=r"^[A-Z0-9_]{2,40}$")
    name: str = Field(min_length=2, max_length=120)
    level: JurisdictionLevel
    parent_code: str | None = Field(default=None, pattern=r"^[A-Z0-9_]{2,40}$")


class ColegiadoCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    fictional_dni: str = Field(pattern=r"^\d{8}$")
    cip_code: str = Field(pattern=r"^[A-Z0-9-]{4,32}$")
    department_code: str = Field(min_length=2, max_length=40)
    chapter_code: str = Field(min_length=2, max_length=40)


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    role: Role
    full_name: str | None = Field(default=None, max_length=160)
    colegiado: ColegiadoCreate | None = None

    @model_validator(mode="after")
    def _voter_requires_colegiado(self) -> "UserCreate":
        if self.role == Role.VOTANTE and self.colegiado is None:
            raise ValueError("Un usuario VOTANTE requiere datos de colegiado ficticio")
        if self.role != Role.VOTANTE and self.colegiado is not None:
            raise ValueError("Solo los usuarios VOTANTE llevan perfil de colegiado")
        return self

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "email": "votante.nuevo@votochain.demo",
                    "password": "ClaveDemo2026!",
                    "role": "VOTANTE",
                    "colegiado": {
                        "full_name": "Colegiado Ficticio Cuatro",
                        "fictional_dni": "00000004",
                        "cip_code": "CIP-DEMO-0004",
                        "department_code": "LIMA",
                        "chapter_code": "CAP_LIMA",
                    },
                }
            ]
        }
    )


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=160)
    status: UserStatus | None = None
    password: str | None = Field(default=None, min_length=8, max_length=128)
    department_code: str | None = None
    chapter_code: str | None = None


class UserAdminOut(BaseModel):
    id: str
    email: str
    role: Role
    status: UserStatus
    full_name: str | None = None
    last_login_at: datetime | None = None
    created_at: datetime
    colegiado: ColegiadoOut | None = None
    wallet: WalletInfo | None = None


class ElectionCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    start_at: datetime | None = None
    end_at: datetime | None = None

    @model_validator(mode="after")
    def _dates(self) -> "ElectionCreate":
        if self.start_at and self.end_at and self.end_at <= self.start_at:
            raise ValueError("end_at debe ser posterior a start_at")
        return self

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "name": "Eleccion CIP Demo 2026",
                    "description": "Datos ficticios con fines academicos",
                    "start_at": "2026-12-20T15:00:00Z",
                    "end_at": "2026-12-20T22:00:00Z",
                }
            ]
        }
    )


class ElectionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    start_at: datetime | None = None
    end_at: datetime | None = None


class BallotCreate(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=1000)
    scope: BallotScope
    jurisdiction_code: str | None = Field(default=None, min_length=2, max_length=40)
    position: int | None = Field(default=None, ge=0, le=1000)

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "title": "Consejo Nacional",
                    "scope": "NACIONAL",
                    "jurisdiction_code": None,
                    "position": 1,
                },
                {
                    "title": "Consejo Departamental - Lima",
                    "scope": "DEPARTAMENTAL",
                    "jurisdiction_code": "LIMA",
                    "position": 2,
                },
            ]
        }
    )


class BallotUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=1000)


class CandidateCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    position: int = Field(default=0, ge=0, le=100)


class ListCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    number: int = Field(ge=1, le=9999)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    candidates: list[CandidateCreate] = Field(default_factory=list, max_length=50)

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "name": "Lista 1 - Ingeniería Digital",
                    "number": 1,
                    "color": "#1D4ED8",
                    "candidates": [
                        {"full_name": "Candidato Ficticio A", "position": 1},
                        {"full_name": "Candidato Ficticio B", "position": 2},
                    ],
                }
            ]
        }
    )


class ListUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")


class RollEntryCreate(BaseModel):
    participant_id: str = Field(min_length=36, max_length=36)


class EligibilityAdminOut(BaseModel):
    id: str
    ballot_id: str
    ballot_title: str
    status: EligibilityStatus
    jurisdiction_chain_id: str
    enabled_tx_hash: str | None = None
    enabled_wallet: str | None = None
    enabled_at: datetime | None = None


class RollEntryOut(BaseModel):
    id: str
    election_id: str
    participant_id: str
    participant_chain_id: str
    chain_registered: bool = False
    chain_registered_tx_hash: str | None = None
    chain_registered_at: datetime | None = None
    credential_status: CredentialStatus
    credential_token_id: str | None = None
    credential_wallet: str | None = None
    credential_tx_hash: str | None = None
    credential_issued_at: datetime | None = None
    credential_revoked_tx_hash: str | None = None
    credential_revoked_at: datetime | None = None
    created_at: datetime
    colegiado: ColegiadoOut
    wallet: WalletInfo | None = None
    eligibilities: list[EligibilityAdminOut] = Field(default_factory=list)


class RollListView(BaseModel):
    items: list[RollEntryOut]
    total: int
