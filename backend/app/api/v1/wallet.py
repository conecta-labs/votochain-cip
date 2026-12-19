from fastapi import APIRouter, Response, status

from app.api.deps import AUTH_RESPONSES, ChainDep, CurrentUser, DbSession
from app.schemas.common import ErrorResponse
from app.schemas.wallet import (
    WalletChallengeOut,
    WalletChallengeRequest,
    WalletStatusOut,
    WalletVerifyOut,
    WalletVerifyRequest,
)
from app.services import wallet_service

router = APIRouter(prefix="/wallet", tags=["Vinculacion de billetera"])

_WALLET_ERRORS: dict[int | str, dict] = {
    **AUTH_RESPONSES,
    400: {"model": ErrorResponse, "description": "Firma invalida"},
    404: {"model": ErrorResponse, "description": "Desafio no encontrado"},
    409: {"model": ErrorResponse, "description": "Conflicto de vinculacion o desafio"},
    503: {"model": ErrorResponse, "description": "Cadena no disponible para verificar bloqueo"},
}


@router.post(
    "/challenge",
    response_model=WalletChallengeOut,
    status_code=status.HTTP_201_CREATED,
    summary="Crear desafio firmable (personal_sign) de un solo uso",
    description=(
        "Genera un nonce aleatorio ligado al usuario autenticado y a la direccion. "
        "El frontend firma `message` con MetaMask (`personal_sign`) y envia la firma a /wallet/verify. "
        "Si el usuario ya tiene billetera y existe una eleccion Abierta (o vinculo on-chain), "
        "el reemplazo se rechaza."
    ),
    responses=_WALLET_ERRORS,
)
async def create_wallet_challenge(
    payload: WalletChallengeRequest,
    response: Response,
    user: CurrentUser,
    session: DbSession,
    chain: ChainDep,
) -> WalletChallengeOut:
    out = await wallet_service.create_challenge(session, user=user, address=payload.address, chain=chain)
    response.headers["Cache-Control"] = "no-store"
    return out


@router.post(
    "/verify",
    response_model=WalletVerifyOut,
    summary="Verificar firma y vincular/reemplazar billetera",
    description=(
        "Valida la firma recuperando la direccion, consume el desafio una sola vez, "
        "aplica unicidad global de direccion y registra el vinculo o reemplazo."
    ),
    responses=_WALLET_ERRORS,
)
async def verify_wallet_challenge(
    payload: WalletVerifyRequest,
    user: CurrentUser,
    session: DbSession,
    chain: ChainDep,
) -> WalletVerifyOut:
    return await wallet_service.verify_challenge(
        session,
        user=user,
        challenge_id=payload.challenge_id,
        address=payload.address,
        signature=payload.signature,
        chain=chain,
    )


@router.get(
    "/status",
    response_model=WalletStatusOut,
    summary="Estado del vinculo de billetera y bloqueo de cambios",
    responses=_WALLET_ERRORS,
)
async def wallet_status(user: CurrentUser, session: DbSession, chain: ChainDep) -> WalletStatusOut:
    return await wallet_service.get_wallet_status(session, user=user, chain=chain)
