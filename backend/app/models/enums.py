from enum import StrEnum


class Role(StrEnum):
    ADMIN_ELECTORAL = "ADMIN_ELECTORAL"
    VOTANTE = "VOTANTE"
    PERSONERO = "PERSONERO"


class UserStatus(StrEnum):
    ACTIVO = "ACTIVO"
    INACTIVO = "INACTIVO"


class JurisdictionLevel(StrEnum):
    NACIONAL = "NACIONAL"
    DEPARTAMENTAL = "DEPARTAMENTAL"
    CAPITULO = "CAPITULO"


class ElectionStatus(StrEnum):
    """Estados de eleccion. En la cadena es la fuente de verdad; aqui es cache/proyeccion."""

    PREPARACION = "Preparacion"
    ABIERTA = "Abierta"
    CERRADA = "Cerrada"


class BallotScope(StrEnum):
    NACIONAL = "NACIONAL"
    DEPARTAMENTAL = "DEPARTAMENTAL"
    CAPITULO = "CAPITULO"


class EligibilityStatus(StrEnum):
    NO_HABILITADA = "NO_HABILITADA"
    PENDIENTE = "PENDIENTE"
    HABILITADA = "HABILITADA"


class CredentialStatus(StrEnum):
    NO_EMITIDA = "NO_EMITIDA"
    PENDIENTE = "PENDIENTE"
    EMITIDA = "EMITIDA"
    REVOCACION_PENDIENTE = "REVOCACION_PENDIENTE"
    REVOCADA = "REVOCADA"


class WalletLinkStatus(StrEnum):
    ACTIVA = "ACTIVA"
    REEMPLAZADA = "REEMPLAZADA"
    REVOCADA = "REVOCADA"


class ChallengeStatus(StrEnum):
    PENDIENTE = "PENDIENTE"
    CONSUMIDO = "CONSUMIDO"
    EXPIRADO = "EXPIRADO"
    REEMPLAZADO = "REEMPLAZADO"


class OperationType(StrEnum):
    REGISTRAR_ELECCION = "REGISTRAR_ELECCION"
    REGISTRAR_CEDULA = "REGISTRAR_CEDULA"
    REGISTRAR_LISTA = "REGISTRAR_LISTA"
    HABILITAR_PARTICIPANTE = "HABILITAR_PARTICIPANTE"
    EMITIR_CREDENCIAL = "EMITIR_CREDENCIAL"
    REVOCAR_CREDENCIAL = "REVOCAR_CREDENCIAL"
    ABRIR_ELECCION = "ABRIR_ELECCION"
    CERRAR_ELECCION = "CERRAR_ELECCION"


class OperationStatus(StrEnum):
    PENDING = "pending"
    CONFIRMED = "confirmed"
    FAILED = "failed"
