"""Configuracion por entorno (Pydantic Settings).

Convenciones tomadas de `conectt-pay-api`: Settings unico, sin secretos reales en el repo,
`.env` local ignorado por git y `.env.example` documentado.
"""

import json
import re
from typing import Any, Literal

from eth_utils import keccak
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET = "local-dev-only-change-me-32-bytes-minimum-secret"
_ADDRESS_RE = re.compile(r"^0x[0-9a-fA-F]{40}$")
_BYTES32_RE = re.compile(r"^0x[0-9a-fA-F]{64}$")


def keccak_hex(text: str) -> str:
    return "0x" + keccak(text=text).hex()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "VotoChain CIP API"
    app_version: str = "0.1.0"
    environment: Literal["local", "test", "production"] = "local"
    api_v1_prefix: str = "/api/v1"
    docs_enabled: bool = True

    database_url: str = "postgresql+asyncpg://votochain:votochain@localhost:5433/votochain"
    db_echo: bool = False

    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:4200", "http://127.0.0.1:4200"]
    )

    # Auth
    jwt_secret: str = DEFAULT_JWT_SECRET
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60

    # Vinculacion de billetera
    wallet_challenge_ttl_seconds: int = 300

    # Blockchain / contrato (configuracion externa; sin claves privadas)
    chain_rpc_url: str = "http://127.0.0.1:8545"
    chain_id: int = 31337
    contract_address: str = ""
    contract_abi_path: str = "abi/VotoChainElection.json"
    chain_admin_role: str = ""
    chain_credential_issuer_role: str = ""
    chain_required_confirmations: int = 1
    chain_request_timeout_seconds: float = 10.0

    # Sincronizacion / worker
    chain_sync_enabled: bool = True
    chain_sync_interval_seconds: float = 5.0
    chain_max_attempts: int = 20
    chain_retry_base_seconds: int = 2
    chain_retry_max_seconds: int = 60
    chain_event_scan_enabled: bool = True
    run_inline_worker: bool = True
    chain_explorer_base_url: str = ""

    # Seed demo (solo se usan al ejecutar app.scripts.seed_demo)
    seed_admin_password: str = ""
    seed_personero_password: str = ""
    seed_votante_password: str = ""

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _parse_cors(cls, value: Any) -> Any:
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                parsed = json.loads(raw)
                if not isinstance(parsed, list):
                    raise ValueError("CORS_ORIGINS debe ser una lista JSON de origenes")
                return [str(item).strip() for item in parsed if str(item).strip()]
            return [item.strip() for item in raw.split(",") if item.strip()]
        return value

    @field_validator("contract_address")
    @classmethod
    def _normalize_contract(cls, value: str) -> str:
        raw = (value or "").strip()
        if not raw:
            return ""
        if not _ADDRESS_RE.match(raw):
            raise ValueError("CONTRACT_ADDRESS debe ser una direccion EVM 0x + 40 hex")
        return raw.lower()

    @field_validator("chain_admin_role", "chain_credential_issuer_role")
    @classmethod
    def _normalize_roles(cls, value: str, info) -> str:
        raw = (value or "").strip()
        if not raw:
            role_name = "ADMIN_ELECTORAL" if info.field_name == "chain_admin_role" else "CREDENTIAL_ISSUER"
            return keccak_hex(role_name)
        if not _BYTES32_RE.match(raw):
            raise ValueError(f"{info.field_name.upper()} debe ser bytes32 (0x + 64 hex)")
        return raw.lower()

    @field_validator("chain_rpc_url")
    @classmethod
    def _normalize_rpc(cls, value: str) -> str:
        return (value or "").strip()

    @model_validator(mode="after")
    def _validate(self) -> "Settings":
        if self.environment == "production":
            if self.jwt_secret == DEFAULT_JWT_SECRET or len(self.jwt_secret) < 32:
                raise ValueError(
                    "JWT_SECRET debe ser un valor aleatorio propio de al menos 32 caracteres en produccion"
                )
        if self.wallet_challenge_ttl_seconds < 15 or self.wallet_challenge_ttl_seconds > 900:
            raise ValueError("WALLET_CHALLENGE_TTL_SECONDS debe estar entre 15 y 900 segundos")
        if self.chain_required_confirmations < 1:
            raise ValueError("CHAIN_REQUIRED_CONFIRMATIONS debe ser >= 1")
        if self.chain_max_attempts < 1:
            raise ValueError("CHAIN_MAX_ATTEMPTS debe ser >= 1")
        if self.chain_request_timeout_seconds <= 0:
            raise ValueError("CHAIN_REQUEST_TIMEOUT_SECONDS debe ser > 0")
        return self

    @property
    def chain_configured(self) -> bool:
        """Hay RPC + contrato configurados. El ABI se valida al usarlo."""
        return bool(self.chain_rpc_url and self.contract_address and self.chain_id)

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


settings = Settings()
