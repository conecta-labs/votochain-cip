from fastapi import APIRouter

from app.api.v1 import (
    admin_elections,
    admin_users,
    audit,
    auth,
    catalog,
    health,
    operations,
    wallet,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(catalog.router)
api_router.include_router(wallet.router)
api_router.include_router(admin_users.router)
api_router.include_router(admin_elections.router)
api_router.include_router(operations.router)
api_router.include_router(audit.router)
