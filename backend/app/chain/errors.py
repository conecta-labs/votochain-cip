from app.core.errors import ApiError, ErrorCode


class ChainError(Exception):
    code: str = ErrorCode.CHAIN_UNAVAILABLE
    status_code: int = 503
    default_message: str = "La cadena no esta disponible"

    def __init__(self, message: str | None = None, *, code: str | None = None) -> None:
        super().__init__(message or self.default_message)
        if code is not None:
            self.code = code


class ChainNotConfiguredError(ChainError):
    code = ErrorCode.CHAIN_NOT_CONFIGURED
    default_message = "La integracion on-chain no esta configurada (RPC/contrato/chainId)"


class ChainUnavailableError(ChainError):
    code = ErrorCode.CHAIN_UNAVAILABLE
    default_message = "No se pudo consultar el nodo RPC de la cadena"


class ChainConfigurationError(ChainError):
    code = ErrorCode.CHAIN_CONFIGURATION_ERROR
    default_message = "Configuracion on-chain invalida"


class ChainIdMismatchError(ChainConfigurationError):
    code = ErrorCode.CHAIN_ID_MISMATCH
    default_message = "El chainId del nodo RPC no coincide con CHAIN_ID"


def chain_error_to_api(exc: ChainError) -> ApiError:
    return ApiError(exc.status_code, exc.code, str(exc))
