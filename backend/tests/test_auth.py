from datetime import UTC, datetime, timedelta

import jwt
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import settings
from app.core.security import create_access_token
from app.models import User
from tests.helpers import (
    ADMIN_EMAIL,
    ADMIN_PASSWORD,
    API,
    VOTANTE1_EMAIL,
    VOTANTE_PASSWORD,
    login,
)


@pytest.mark.asyncio
async def test_login_success_and_me(client: AsyncClient) -> None:
    response = await client.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["token_type"] == "bearer"
    assert payload["expires_in"] == settings.access_token_expire_minutes * 60
    assert payload["user"]["email"] == ADMIN_EMAIL
    assert payload["user"]["role"] == "ADMIN_ELECTORAL"
    claims = jwt.decode(payload["access_token"], settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    assert claims["sub"] == payload["user"]["id"]
    assert claims["type"] == "access"
    assert claims["exp"] > claims["iat"]

    me = await client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {payload['access_token']}"})
    assert me.status_code == 200
    assert me.json()["user"]["role"] == "ADMIN_ELECTORAL"
    assert me.json()["colegiado"] is None
    assert me.json()["wallet"] is None


@pytest.mark.asyncio
async def test_login_is_case_insensitive_for_email(client: AsyncClient) -> None:
    response = await client.post(
        f"{API}/auth/login", json={"email": ADMIN_EMAIL.upper(), "password": ADMIN_PASSWORD}
    )
    assert response.status_code == 200


@pytest.mark.asyncio
async def test_login_voter_returns_colegiado_in_me(client: AsyncClient) -> None:
    headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    me = await client.get(f"{API}/auth/me", headers=headers)
    assert me.status_code == 200
    payload = me.json()
    assert payload["user"]["role"] == "VOTANTE"
    assert payload["colegiado"]["fictional_dni"] == "00000001"
    assert payload["colegiado"]["department_code"] == "LIMA"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "email,password",
    [
        (ADMIN_EMAIL, "clave-incorrecta"),
        ("noexiste@votochain.demo", "DemoAdmin2026!"),
        ("", ""),
    ],
)
async def test_login_invalid_credentials_consistent_error(
    client: AsyncClient, email: str, password: str
) -> None:
    response = await client.post(f"{API}/auth/login", json={"email": email, "password": password})
    if email == "":
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "VALIDATION_ERROR"
        return
    assert response.status_code == 401
    body = response.json()
    assert body["error"]["code"] == "AUTH_INVALID_CREDENTIALS"
    assert "access_token" not in body


@pytest.mark.asyncio
async def test_passwords_are_hashed_with_argon2(client: AsyncClient, session_factory) -> None:
    async with session_factory() as session:
        users = (await session.execute(select(User))).scalars().all()
    assert users
    for user in users:
        assert user.password_hash != ADMIN_PASSWORD
        assert user.password_hash.startswith("$argon2")


@pytest.mark.asyncio
async def test_inactive_user_cannot_login_or_use_old_token(client: AsyncClient, session_factory) -> None:
    voter_headers = await login(client, VOTANTE1_EMAIL, VOTANTE_PASSWORD)
    async with session_factory() as session:
        user = await session.scalar(select(User).where(User.email == VOTANTE1_EMAIL))
        user.status = "INACTIVO"
        await session.commit()

    login_attempt = await client.post(
        f"{API}/auth/login", json={"email": VOTANTE1_EMAIL, "password": VOTANTE_PASSWORD}
    )
    assert login_attempt.status_code == 401
    assert login_attempt.json()["error"]["code"] == "AUTH_INVALID_CREDENTIALS"

    me = await client.get(f"{API}/auth/me", headers=voter_headers)
    assert me.status_code == 401
    assert me.json()["error"]["code"] == "AUTH_USER_INACTIVE"


@pytest.mark.asyncio
async def test_missing_and_invalid_tokens(client: AsyncClient) -> None:
    missing = await client.get(f"{API}/auth/me")
    assert missing.status_code == 401
    assert missing.json()["error"]["code"] == "AUTH_NOT_AUTHENTICATED"

    garbage = await client.get(f"{API}/auth/me", headers={"Authorization": "Bearer no-es-un-jwt"})
    assert garbage.status_code == 401
    assert garbage.json()["error"]["code"] == "AUTH_INVALID_TOKEN"

    expired_token = jwt.encode(
        {
            "sub": "11111111-1111-4111-8111-111111111111",
            "role": "ADMIN_ELECTORAL",
            "type": "access",
            "iat": datetime.now(UTC) - timedelta(hours=2),
            "exp": datetime.now(UTC) - timedelta(hours=1),
        },
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )
    expired = await client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {expired_token}"})
    assert expired.status_code == 401
    assert expired.json()["error"]["code"] == "AUTH_INVALID_TOKEN"

    wrong_type = jwt.encode(
        {
            "sub": "11111111-1111-4111-8111-111111111111",
            "role": "ADMIN_ELECTORAL",
            "type": "refresh",
            "iat": datetime.now(UTC),
            "exp": datetime.now(UTC) + timedelta(hours=1),
        },
        settings.jwt_secret,
        algorithm=settings.jwt_algorithm,
    )
    wrong = await client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {wrong_type}"})
    assert wrong.status_code == 401
    assert wrong.json()["error"]["code"] == "AUTH_INVALID_TOKEN"


@pytest.mark.asyncio
async def test_unknown_user_in_valid_token_rejected(client: AsyncClient) -> None:
    token, _ = create_access_token(user_id="99999999-9999-4999-8999-999999999999", role="ADMIN_ELECTORAL")
    response = await client.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "AUTH_INVALID_TOKEN"


@pytest.mark.asyncio
async def test_login_validation_error_envelope(client: AsyncClient) -> None:
    response = await client.post(f"{API}/auth/login", json={"email": "no-es-correo", "password": ""})
    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "VALIDATION_ERROR"
    assert body["error"]["details"]["errors"]
