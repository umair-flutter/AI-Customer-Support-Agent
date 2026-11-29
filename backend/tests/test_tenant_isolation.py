"""Integration test: Client A can never see Client B's data.

Needs a real Postgres with pgvector and the schema loaded:
    TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/support pytest
LLM/embedding calls are faked, so no API keys are needed.
"""
import os
import uuid

import numpy as np
import pytest
import pytest_asyncio

DB_URL = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set")


@pytest_asyncio.fixture
async def api(monkeypatch):
    os.environ["DATABASE_URL"] = DB_URL
    os.environ["ENVIRONMENT"] = "development"
    os.environ["DEV_AUTH_BYPASS_EMAIL"] = "a@test.dev"
    from app.config import get_settings

    get_settings.cache_clear()
    from httpx import ASGITransport, AsyncClient

    from app import db, llm
    from app.main import app

    async def fake_embed(texts):
        rng = np.random.default_rng(abs(hash(texts[0])) % 2**32)
        return [rng.random(1536).astype(np.float32) for _ in texts], 10

    async def fake_stream(system, messages, usage, max_tokens=None):
        # Echo which context the model saw so we can assert on isolation.
        yield "SECRET-B" if "SECRET-B" in system else "Answer from A [1]"

    monkeypatch.setattr(llm, "embed", fake_embed)
    monkeypatch.setattr(llm, "stream_chat", fake_stream)
    await db.connect()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c, db
    await db.disconnect()


async def _make_client(db, name, owner):
    c = await db.pool().fetchrow("insert into clients (name) values ($1) returning id, public_key", name)
    await db.pool().execute("insert into client_members (client_id, email, role) values ($1,$2,'owner')", c["id"], owner)
    doc = await db.pool().fetchval(
        "insert into documents (client_id, title, source_type, status) values ($1,'doc','txt','ready') returning id", c["id"]
    )
    vec = np.ones(1536, dtype=np.float32)
    await db.pool().execute(
        "insert into chunks (client_id, document_id, chunk_index, content, embedding) values ($1,$2,0,$3,$4)",
        c["id"], doc, f"Internal note for {name}: SECRET-{name[-1]}", vec,
    )
    return c


@pytest.mark.asyncio
async def test_client_a_cannot_see_client_b(api):
    client, db = api
    suffix = uuid.uuid4().hex[:6]
    a = await _make_client(db, f"Shop {suffix} A", "a@test.dev")
    b = await _make_client(db, f"Shop {suffix} B", f"b-{suffix}@test.dev")

    # Widget chat with A's key must never retrieve B's chunks.
    r = await client.post("/chat", json={"client_id": a["public_key"], "session_id": "s" * 20 + suffix, "message": "secret?"})
    assert r.status_code == 200
    assert "SECRET-B" not in r.text

    # Seed a B conversation, then try to read it as admin of A.
    await client.post("/chat", json={"client_id": b["public_key"], "session_id": "t" * 20 + suffix, "message": "hello"})
    conv_b = await db.pool().fetchval("select id from conversations where client_id=$1", b["id"])

    h = {"Authorization": "Bearer dev"}
    assert (await client.get(f"/admin/conversations/{conv_b}", headers={**h, "X-Client-Id": str(a["id"])})).status_code == 404
    # Forging the X-Client-Id header to B is rejected (not a member).
    assert (await client.get("/admin/conversations", headers={**h, "X-Client-Id": str(b["id"])})).status_code == 403
    # A's list contains no B data.
    lst = (await client.get("/admin/conversations", headers={**h, "X-Client-Id": str(a["id"])})).json()
    assert all(i["client_id"] == str(a["id"]) for i in lst["items"])
    docs = (await client.get("/admin/documents", headers={**h, "X-Client-Id": str(a["id"])})).json()
    assert len(docs) == 1

    # Deleting B's conversation as A fails.
    assert (await client.delete(f"/admin/conversations/{conv_b}", headers={**h, "X-Client-Id": str(a["id"])})).status_code == 404

    await db.pool().execute("delete from clients where id = any($1::uuid[])", [a["id"], b["id"]])
