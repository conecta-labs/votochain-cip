"""Modelos SQLAlchemy. Importar aqui registra todas las tablas en Base.metadata."""

from app.models.audit import AuditLog
from app.models.election import Ballot, Candidate, Election, ElectoralList
from app.models.enums import (
    BallotScope,
    ChallengeStatus,
    CredentialStatus,
    ElectionStatus,
    EligibilityStatus,
    JurisdictionLevel,
    OperationStatus,
    OperationType,
    Role,
    UserStatus,
    WalletLinkStatus,
)
from app.models.jurisdiction import Jurisdiction
from app.models.operation import ChainEvent, ChainIndexState, ChainOperation
from app.models.roll import Eligibility, RollEntry
from app.models.user import Colegiado, User
from app.models.wallet import WalletAddress, WalletChallenge, WalletLink

__all__ = [
    "AuditLog",
    "Ballot",
    "BallotScope",
    "Candidate",
    "ChainEvent",
    "ChainIndexState",
    "ChainOperation",
    "ChallengeStatus",
    "Colegiado",
    "CredentialStatus",
    "Election",
    "ElectionStatus",
    "ElectoralList",
    "Eligibility",
    "EligibilityStatus",
    "Jurisdiction",
    "JurisdictionLevel",
    "OperationStatus",
    "OperationType",
    "Role",
    "RollEntry",
    "User",
    "UserStatus",
    "WalletAddress",
    "WalletChallenge",
    "WalletLink",
    "WalletLinkStatus",
]
