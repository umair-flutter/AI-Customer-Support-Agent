"""Platform (agency) admin API: every client workspace in one place.

Only emails listed in PLATFORM_ADMIN_EMAILS can call these routes.
"""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field

from .. import db
from ..auth import User, current_user
from ..config import get_settings
from .admin import send_invite

router = APIRouter(prefix="/platform", tags=["platform"])

# Suggested plans (edit freely). A client's limit can still be set to any number.
PLANS = {
    "starter": {"label": "Starter", "monthly_message_limit": 1000},
    "growth": {"label": "Growth", "monthly_message_limit": 5000},
    "pro": {"label": "Pro", "monthly_message_limit": 20000},
    "custom": {"label": "Custom", "monthly_message_limit": None},
}


async def platform_admin(user: User = Depends(current_user)) -> User:
    if not user.is_platform_admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Platform admins only")
    return user


async def _audit(client_id: UUID | None, user: User, action: str, detail: dict | None = None) -> None:
    await db.pool().execute(
        "insert into audit_log (client_id, actor, action, detail) values ($1,$2,$3,$4)",
        client_id, user.email, action, detail or {},
    )


@router.get("/plans")
async def plans(_: User = Depends(platform_admin)):
    return PLANS


@router.get("/clients")
async def list_clients(_: User = Depends(platform_admin)):
    """All clients with this month's usage and activity — the agency's at-a-glance view."""
    rs = await db.pool().fetch(
        """select c.id, c.name, c.public_key, c.plan, c.status, c.monthly_message_limit, c.billing_email,
                  c.internal_notes, c.created_at,
                  coalesce(u.messages, 0) as messages_this_month,
                  coalesce(u.tokens_in, 0) + coalesce(u.tokens_out, 0) as tokens_this_month,
                  coalesce(u.embed_tokens, 0) as embed_tokens_this_month,
                  (select email from client_members m where m.client_id = c.id and m.role = 'owner'
                     order by created_at limit 1) as owner_email,
                  (select count(*) from client_members m where m.client_id = c.id) as members,
                  (select count(*) from documents d where d.client_id = c.id) as documents,
                  (select count(*) from conversations v where v.client_id = c.id
                     and v.created_at > now() - interval '30 days') as conversations_30d,
                  (select count(*) from conversations v where v.client_id = c.id
                     and v.status in ('handoff', 'human')) as open_handoffs,
                  (select max(last_message_at) from conversations v where v.client_id = c.id) as last_activity
           from clients c
           left join usage_monthly u on u.client_id = c.id and u.month = date_trunc('month', now())::date
           order by c.created_at desc"""
    )
    items = db.rows(rs)
    totals = {
        "clients": len(items),
        "active": sum(1 for i in items if i["status"] == "active"),
        "messages_this_month": sum(i["messages_this_month"] for i in items),
        "tokens_this_month": sum(i["tokens_this_month"] for i in items),
        "over_80pct": sum(1 for i in items if i["monthly_message_limit"]
                          and i["messages_this_month"] >= 0.8 * i["monthly_message_limit"]),
    }
    return {"items": items, "totals": totals}


class NewClientIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    owner_email: EmailStr
    plan: Literal["starter", "growth", "pro", "custom"] = "starter"
    monthly_message_limit: int | None = Field(default=None, ge=0, le=10_000_000)
    billing_email: EmailStr | None = None
    send_invite: bool = True


@router.post("/clients")
async def create_client(body: NewClientIn, user: User = Depends(platform_admin)):
    limit = body.monthly_message_limit
    if limit is None:
        limit = PLANS[body.plan]["monthly_message_limit"] or 1000
    owner = str(body.owner_email).lower()
    async with db.pool().acquire() as conn, conn.transaction():
        c = await conn.fetchrow(
            """insert into clients (name, plan, monthly_message_limit, billing_email)
               values ($1,$2,$3,$4) returning id, name, public_key""",
            body.name, body.plan, limit, str(body.billing_email) if body.billing_email else owner,
        )
        await conn.execute(
            "insert into client_members (client_id, email, role) values ($1,$2,'owner')", c["id"], owner
        )
    invited = await send_invite(owner) if body.send_invite else False
    await _audit(c["id"], user, "platform.client.create", {"owner": owner, "plan": body.plan})
    return {**dict(c), "invite_email_sent": invited}


class ClientAdminUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=100)
    plan: Literal["starter", "growth", "pro", "custom"] | None = None
    monthly_message_limit: int | None = Field(default=None, ge=0, le=10_000_000)
    status: Literal["active", "suspended"] | None = None
    billing_email: EmailStr | None = None
    internal_notes: str | None = Field(default=None, max_length=5000)


@router.patch("/clients/{client_id}")
async def update_client(client_id: UUID, body: ClientAdminUpdate, user: User = Depends(platform_admin)):
    data = body.model_dump(exclude_unset=True)
    if "billing_email" in data and data["billing_email"] is not None:
        data["billing_email"] = str(data["billing_email"])
    # Picking a plan without an explicit limit applies that plan's default limit.
    if data.get("plan") and "monthly_message_limit" not in data and PLANS[data["plan"]]["monthly_message_limit"]:
        data["monthly_message_limit"] = PLANS[data["plan"]]["monthly_message_limit"]
    if not data:
        raise HTTPException(400, "Nothing to update")
    cols = list(data)
    sets = ", ".join(f"{c} = ${i + 2}" for i, c in enumerate(cols))
    r = await db.pool().fetchrow(
        f"update clients set {sets} where id=$1 returning id, name, plan, status, monthly_message_limit, billing_email",
        client_id, *[data[c] for c in cols],
    )
    if r is None:
        raise HTTPException(404, "Client not found")
    if "monthly_message_limit" in data:  # new limit -> quota alerts may fire again
        await db.pool().execute(
            "update usage_monthly set alerted_pct = 0 where client_id=$1 and month = date_trunc('month', now())::date",
            client_id,
        )
    await _audit(client_id, user, "platform.client.update", {"fields": cols})
    return dict(r)


@router.delete("/clients/{client_id}")
async def delete_client(client_id: UUID, confirm: str, user: User = Depends(platform_admin)):
    """Permanently delete a client and ALL its data. `confirm` must equal the client's name."""
    name = await db.pool().fetchval("select name from clients where id=$1", client_id)
    if name is None:
        raise HTTPException(404, "Client not found")
    if confirm != name:
        raise HTTPException(400, "Type the client's exact name to confirm deletion")
    await db.pool().execute("delete from clients where id=$1", client_id)
    shutil.rmtree(Path(get_settings().upload_dir) / str(client_id), ignore_errors=True)  # uploaded files too
    await _audit(None, user, "platform.client.delete", {"client_id": str(client_id), "name": name})
    return {"ok": True}


@router.get("/audit")
async def audit_log(_: User = Depends(platform_admin), limit: int = 100):
    return db.rows(await db.pool().fetch(
        """select a.id, a.created_at, a.actor, a.action, a.detail, c.name as client_name
           from audit_log a left join clients c on c.id = a.client_id
           order by a.id desc limit $1""",
        min(max(limit, 1), 500),
    ))
