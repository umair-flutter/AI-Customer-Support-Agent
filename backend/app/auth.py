"""Supabase JWT verification + tenant (client) resolution for dashboard routes."""
from __future__ import annotations

import time
from dataclasses import dataclass
from uuid import UUID

import httpx
import jwt
from fastapi import Depends, Header, HTTPException, status

from . import db
from .config import get_settings

_jwks_cache: dict = {"keys": None, "at": 0.0}


@dataclass
class User:
    id: str | None
    email: str

    @property
    def is_platform_admin(self) -> bool:
        return self.email.lower() in get_settings().platform_admins


@dataclass
class AdminCtx:
    user: User
    client_id: UUID
    role: str  # owner | admin | agent

    def require(self, *roles: str) -> None:
        if self.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Requires role: {', '.join(roles)}")


async def _jwks() -> dict:
    s = get_settings()
    if _jwks_cache["keys"] and time.time() - _jwks_cache["at"] < 3600:
        return _jwks_cache["keys"]
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get(f"{s.supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json")
        r.raise_for_status()
        _jwks_cache.update(keys=r.json(), at=time.time())
        return _jwks_cache["keys"]


async def verify_token(token: str) -> User:
    s = get_settings()
    if s.dev_auth_bypass_email and s.environment == "development" and token == "dev":
        return User(id=None, email=s.dev_auth_bypass_email.lower())
    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg", "HS256")
        if alg == "HS256":
            if not s.supabase_jwt_secret:
                raise HTTPException(500, "SUPABASE_JWT_SECRET not configured")
            claims = jwt.decode(token, s.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        else:
            jwks = await _jwks()
            key = next((k for k in jwks.get("keys", []) if k.get("kid") == header.get("kid")), None)
            if key is None:
                raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown signing key")
            public_key = jwt.PyJWK(key).key
            claims = jwt.decode(token, public_key, algorithms=[alg], audience="authenticated")
    except jwt.PyJWTError as e:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, f"Invalid token: {e}") from e
    email = (claims.get("email") or "").lower()
    if not email:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Token has no email")
    return User(id=claims.get("sub"), email=email)


async def current_user(authorization: str = Header(default="")) -> User:
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token")
    return await verify_token(authorization.split(" ", 1)[1].strip())


async def admin_ctx(
    user: User = Depends(current_user),
    x_client_id: str | None = Header(default=None),
) -> AdminCtx:
    """Resolve which tenant this request acts on and verify membership.

    The client id comes from the X-Client-Id header but is ONLY trusted after
    checking the user is a member of that client — this is the core of
    tenant isolation for the dashboard API.
    """
    params: list = [user.id, user.email]
    q = """select client_id, role, user_id from client_members
           where (user_id::text = $1 or lower(email) = $2)"""
    if x_client_id:
        try:
            UUID(x_client_id)
        except ValueError as e:
            raise HTTPException(400, "Invalid X-Client-Id") from e
        q += " and client_id = $3::uuid"
        params.append(x_client_id)
    q += " order by created_at limit 1"
    m = await db.pool().fetchrow(q, *params)
    if m is None and user.is_platform_admin and x_client_id:
        # Agency mode: platform admins manage every client workspace with owner rights.
        if await db.pool().fetchval("select 1 from clients where id=$1::uuid", x_client_id):
            return AdminCtx(user=user, client_id=UUID(x_client_id), role="owner")
    if m is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You are not a member of this workspace")
    if user.id and m["user_id"] is None:
        await db.pool().execute(
            "update client_members set user_id = $1::uuid where client_id = $2 and lower(email) = $3",
            user.id, m["client_id"], user.email,
        )
    return AdminCtx(user=user, client_id=m["client_id"], role=m["role"])
