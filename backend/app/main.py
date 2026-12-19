"""Aplicacion FastAPI de VotoChain CIP.

El backend gestiona autenticacion, identidad/colegiados ficticios, metadata electoral,
padron (intencion), vinculacion de billetera y verificacion de operaciones on-chain.
NO implementa emision, recepcion ni almacenamiento de votos.
"""

import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.v1.router import api_router
from app.chain.client import ChainClient
from app.core.config import settings
from app.core.errors import ApiError, ErrorCode
from app.db.session import SessionLocal
from app.workers.chain_sync import chain_sync_loop

logger = logging.getLogger("votochain.api")


def error_body(code: str, message: str, details: dict | None = None) -> dict:
    return {"error": {"code": code, "message": message, "details": details}}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task: asyncio.Task | None = None
    if settings.chain_sync_enabled and settings.run_inline_worker:
        task = asyncio.create_task(chain_sync_loop(SessionLocal, ChainClient(settings)))
        logger.info("Worker de sincronizacion on-chain embebido iniciado")
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body(exc.code, exc.message, exc.details),
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_request: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {
                "loc": list(error.get("loc", [])),
                "msg": error.get("msg", "Valor invalido"),
                "type": error.get("type", "value_error"),
            }
            for error in exc.errors()
        ]
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content=error_body(
                ErrorCode.VALIDATION_ERROR, "La peticion contiene datos invalidos", {"errors": errors}
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        mapping = {
            401: (ErrorCode.AUTH_NOT_AUTHENTICATED, "No autenticado"),
            403: (ErrorCode.AUTH_FORBIDDEN, "Acceso denegado"),
            404: (ErrorCode.NOT_FOUND, "Recurso no encontrado"),
            405: (ErrorCode.METHOD_NOT_ALLOWED, "Metodo no permitido"),
        }
        code, default_message = mapping.get(exc.status_code, (ErrorCode.HTTP_ERROR, "Error en la peticion"))
        message = exc.detail if isinstance(exc.detail, str) and exc.detail else default_message
        return JSONResponse(
            status_code=exc.status_code,
            content=error_body(code, message),
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _unhandled_error(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Error interno no controlado: %s", type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=error_body(ErrorCode.INTERNAL_ERROR, "Error interno del servidor; intente nuevamente"),
        )


def create_app() -> FastAPI:
    docs_enabled = settings.docs_enabled
    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "Backend de VotoChain CIP (Carril 2). Autenticacion JWT, colegiados ficticios, "
            "metadata electoral, vinculacion segura de billetera y verificacion de operaciones "
            "on-chain. NO recibe ni almacena votos: el voto se emite desde la billetera del "
            "votante directamente al Smart Contract y los resultados se leen del contrato."
        ),
        docs_url="/docs" if docs_enabled else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs_enabled else None,
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(application)
    application.include_router(api_router, prefix=settings.api_v1_prefix)

    def custom_openapi() -> dict:
        """OpenAPI con el sobre de error real tambien en los 422 de validacion."""
        if application.openapi_schema:
            return application.openapi_schema
        schema = get_openapi(
            title=application.title,
            version=application.version,
            description=application.description,
            routes=application.routes,
        )
        error_ref = "#/components/schemas/ErrorResponse"
        for path_item in schema.get("paths", {}).values():
            for operation in path_item.values():
                if not isinstance(operation, dict):
                    continue
                responses = operation.get("responses") or {}
                response_422 = responses.get("422")
                if not isinstance(response_422, dict):
                    continue
                content = response_422.get("content") or {}
                json_schema = (content.get("application/json") or {}).get("schema") or {}
                if "HTTPValidationError" in str(json_schema.get("$ref", "")):
                    responses["422"] = {
                        "description": "Datos invalidos (VALIDATION_ERROR)",
                        "content": {"application/json": {"schema": {"$ref": error_ref}}},
                    }
        application.openapi_schema = schema
        return schema

    application.openapi = custom_openapi  # type: ignore[method-assign]

    @application.get("/", include_in_schema=False)
    async def root() -> dict:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "api": settings.api_v1_prefix,
            "docs": "/docs" if docs_enabled else None,
        }

    return application


app = create_app()
