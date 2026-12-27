"""Integration tests for the agency features: platform admin, suspension, saved replies, quota alerts.

Same setup as test_tenant_isolation.py: needs TEST_DATABASE_URL with migrations 001 + 002 applied.
"""
import os
import uuid

import numpy as np
import pytest
import pytest_asyncio

DB_URL = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set")

ADMIN = "boss@agency.test"


@pytest_asyncio.fixture
async def api(monkeypatch):
    os.environ.update(DATABASE_URL=DB_URL, ENVIRONMENT="development", DEV_AUTH_BYPASS_EMAIL=ADMIN,
                      PLATFORM_ADMIN_EMAILS=ADMIN, SMTP_HOST="")
    from app.config import get_settings

    get_settings.cache_clear()
    from httpx import ASGITransport, AsyncClient

    from app import db, llm, reports

    async def fake_embed(texts):
        return [np.ones(1536, dtype=np.float32) for _ in texts], 1

    async def fake_stream(system, messages, usage, max_tokens=None):
        yield "Here is an answer from your documents, it covers the question in detail [1]."

    sent: list = []

    async def fake_send_email(to, subject, text, html, reply_to=None):
        sent.append({"to": to, "subject": subject})

    monkeypatch.setattr(llm, "embed", fake_embed)
    monkeypatch.setattr(llm, "stream_chat", fake_stream)
    monkeypatch.setattr(reports, "send_email", fake_send_email)
    from app.main import app

    await db.connect()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c, db, sent
    await db.disconnect()
    get_settings.cache_clear()


H = {"Authorization": "Bearer dev"}


async def test_platform_admin_manages_clients(api):
    client, db, _ = api
    name = f"Agency Client {uuid.uuid4().hex[:6]}"
    r = await client.post("/platform/clients", headers=H,
                          json={"name": name, "owner_email": "owner@example.com", "plan": "growth", "send_invite": False})
    assert r.status_code == 200, r.text
    cid = r.json()["id"]

    rows = (await client.get("/platform/clients", headers=H)).json()["items"]
    row = next(i for i in rows if i["id"] == cid)
    assert row["plan"] == "growth" and row["monthly_message_limit"] == 5000 and row["owner_email"] == "owner@example.com"

    # Platform admin can open the client's workspace without being a member.
    r = await client.get("/admin/client", headers={**H, "X-Client-Id": cid})
    assert r.status_code == 200 and r.json()["name"] == name

    # Change plan -> default limit follows; explicit limit wins.
    r = await client.patch(f"/platform/clients/{cid}", headers=H, json={"plan": "pro"})
    assert r.json()["monthly_message_limit"] == 20000
    r = await client.patch(f"/platform/clients/{cid}", headers=H, json={"monthly_message_limit": 42, "internal_notes": "pays by PayPal"})
    assert r.json()["monthly_message_limit"] == 42

    # Delete needs the exact name.
    assert (await client.delete(f"/platform/clients/{cid}", headers=H, params={"confirm": "nope"})).status_code == 400
    assert (await client.delete(f"/platform/clients/{cid}", headers=H, params={"confirm": name})).status_code == 200
    assert await db.pool().fetchval("select count(*) from clients where id=$1::uuid", cid) == 0


async def test_non_admin_cannot_use_platform_api(api, monkeypatch):
    client, _, _ = api
    monkeypatch.setenv("DEV_AUTH_BYPASS_EMAIL", "someone@else.test")
    from app.config import get_settings

    get_settings.cache_clear()
    assert (await client.get("/platform/clients", headers=H)).status_code == 403
    assert (await client.post("/platform/clients", headers=H, json={"name": "xx", "owner_email": "a@example.com"})).status_code == 403


async def test_suspended_client_widget_is_blocked(api):
    client, db, _ = api
    c = await db.pool().fetchrow("insert into clients (name) values ('Suspend me') returning id, public_key")
    assert (await client.get(f"/widget/config/{c['public_key']}")).status_code == 200
    await client.patch(f"/platform/clients/{c['id']}", headers=H, json={"status": "suspended"})
    assert (await client.get(f"/widget/config/{c['public_key']}")).status_code == 403
    r = await client.post("/chat", json={"client_id": c["public_key"], "session_id": "x" * 24, "message": "hi"})
    assert r.status_code == 403
    await db.pool().execute("delete from clients where id=$1", c["id"])


async def test_saved_replies_are_tenant_scoped(api):
    client, db, _ = api
    a = await db.pool().fetchval("insert into clients (name) values ('SR A') returning id")
    b = await db.pool().fetchval("insert into clients (name) values ('SR B') returning id")
    ha, hb = {**H, "X-Client-Id": str(a)}, {**H, "X-Client-Id": str(b)}
    r = await client.post("/admin/saved-replies", headers=ha, json={"title": "Refunds", "content": "5-7 business days."})
    assert r.status_code == 200
    rid = r.json()["id"]
    assert [x["title"] for x in (await client.get("/admin/saved-replies", headers=ha)).json()] == ["Refunds"]
    assert (await client.get("/admin/saved-replies", headers=hb)).json() == []
    # B can't edit or delete A's reply.
    assert (await client.patch(f"/admin/saved-replies/{rid}", headers=hb, json={"title": "x", "content": "y"})).status_code == 404
    assert (await client.delete(f"/admin/saved-replies/{rid}", headers=hb)).status_code == 404
    assert (await client.delete(f"/admin/saved-replies/{rid}", headers=ha)).status_code == 200
    await db.pool().execute("delete from clients where id = any($1::uuid[])", [a, b])


async def test_quota_alert_fires_once_per_level(api):
    _, db, sent = api
    from app.reports import maybe_quota_alert
    from app.usage import add_usage

    cid = await db.pool().fetchval(
        "insert into clients (name, monthly_message_limit, billing_email) values ('Quota Co', 10, 'bill@quota.test') returning id"
    )
    await add_usage(cid, messages=7)
    await maybe_quota_alert(cid)
    assert sent == []                       # 70%: nothing
    await add_usage(cid, messages=1)
    await maybe_quota_alert(cid)
    await maybe_quota_alert(cid)
    assert len(sent) == 1 and "80%" in sent[0]["subject"] and sent[0]["to"][0] == "bill@quota.test"
    await add_usage(cid, messages=2)
    await maybe_quota_alert(cid)
    assert len(sent) == 2 and "limit reached" in sent[1]["subject"]
    await db.pool().execute("delete from clients where id=$1", cid)
