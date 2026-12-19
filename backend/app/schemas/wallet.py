from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.catalog import ADDRESS_PATTERN, SIGNATURE_PATTERN


class WalletChallengeRequest(BaseModel):
    address: str = Field(pattern=ADDRESS_PATTERN)
    model_config = ConfigDict(
        json_schema_extra={"examples": [{"address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"}]}
    )


class WalletChallengeOut(BaseModel):
    challenge_id: str
    address: str
    nonce: str
    message: str
    expires_at: datetime
    ttl_seconds: int


class WalletVerifyRequest(BaseModel):
    challenge_id: str = Field(min_length=36, max_length=36)
    address: str = Field(pattern=ADDRESS_PATTERN)
    signature: str = Field(pattern=SIGNATURE_PATTERN)
    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "challenge_id": "6a6f3d0e-6a7d-4bb1-9bf7-6f5a1c2d3e4f",
                    "address": "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
                    "signature": "0x" + "ab" * 65,
                }
            ]
        }
    )

    @field_validator("challenge_id")
    @classmethod
    def _uuid_like(cls, value: str) -> str:
        import re

        if not re.match(
            r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$",
            value,
        ):
            raise ValueError("challenge_id debe ser UUID")
        return value.lower()


class WalletInfo(BaseModel):
    address: str
    linked_at: datetime
    status: Literal["ACTIVA"] = "ACTIVA"


class WalletVerifyOut(BaseModel):
    user_id: str
    wallet: WalletInfo
    replaced_address: str | None = None
    message: str = "Billetera vinculada"


class PendingChallengeOut(BaseModel):
    id: str
    expires_at: datetime


class WalletStatusOut(BaseModel):
    wallet: WalletInfo | None = None
    pending_challenge: PendingChallengeOut | None = None
    locked_for_changes: bool = False
    lock_reason: str | None = None


class WalletRevokeOut(BaseModel):
    message: str
    address: str
    revoked_at: datetime
