"""Dashboard API. Every route resolves the tenant via `admin_ctx` and filters by ctx.client_id."""
from __future__ import annotations

import csv
import io
import re
import uuid
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, EmailStr, Field, HttpUrl

from .. import db
from ..auth import AdminCtx, User, admin_ctx, current_user
from ..config import get_settings
from ..ingest.extract import SUPPORTED
from ..ingest.pipeline import process_document
from ..notify import send_email
from ..security import assert_public_url

router = APIRouter(prefix="/admin", tags=["admin"])

SECRET_FIELDS = {"shopify_access_token"}


async def audit(ctx: AdminCtx, action: str, detail: dict | None = None) -> None:
    await db.pool().execute(
        "insert into audit_log (client_id, actor, action, detail) values ($1,$2,$3,$4)",
        ctx.client_id, ctx.user.email, action, detail or {},
    )


def _mask(c: dict) -> dict:
    out = dict(c)
    for f in SECRET_FIELDS:
        out[f] = ("••••" + c[f][-4:]) if c.get(f) else None
    return out


# ───────────────────────── Account / workspaces ─────────────────────────


@router.get("/me")
async def me(user: User = Depends(current_user)):
    if user.is_platform_admin:  # agency: platform admins can open every client workspace
        ms = db.rows(await db.pool().fetch(
            """select c.id, c.name, c.public_key, coalesce(m.role, 'owner') as role
               from clients c left join client_members m on m.client_id = c.id
                 and (m.user_id::text = $1 or lower(m.email) = $2)
               order by c.created_at""",
            user.id, user.email,
        ))
        return {"email": user.email, "is_platform_admin": True, "workspaces": ms}
    ms = db.rows(await db.pool().fetch(
        """select c.id, c.name, c.public_key, m.role from client_members m join clients c on c.id = m.client_id
           where m.user_id::text = $1 or lower(m.email) = $2 order by m.created_at""",
        user.id, user.email,
    ))
    return {"email": user.email, "is_platform_admin": user.is_platform_admin, "workspaces": ms}


class NewClient(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)


@router.post("/clients")
async def create_client(body: NewClient, user: User = Depends(current_user)):
    s = get_settings()
    owned = await db.pool().fetchval(
        "select count(*) from client_members where (user_id::text=$1 or lower(email)=$2) and role='owner'", user.id, user.email
    )
    if not user.is_platform_admin and (not s.allow_self_signup or owned >= 1):
        raise HTTPException(403, "Creating more workspaces requires a platform admin")
    async with db.pool().acquire() as conn, conn.transaction():
        c = await conn.fetchrow("insert into clients (name) values ($1) returning id, name, public_key", body.name)
        await conn.execute(
            "insert into client_members (client_id, user_id, email, role) values ($1,$2::uuid,$3,'owner')",
            c["id"], user.id, user.email,
        )
    return dict(c)


@router.get("/client")
async def get_client(ctx: AdminCtx = Depends(admin_ctx)):
    c = db.row(await db.pool().fetchrow("select * from clients where id=$1", ctx.client_id))
    if not ctx.user.is_platform_admin:
        c.pop("internal_notes", None)
    return {**_mask(c), "my_role": ctx.role}


class ClientUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=100)
    bot_name: str | None = Field(default=None, max_length=60)
    brand_color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    logo_url: str | None = None
    welcome_message: str | None = Field(default=None, max_length=500)
    suggested_questions: list[str] | None = None
    widget_position: Literal["left", "right"] | None = None
    show_branding: bool | None = None
    tone: str | None = Field(default=None, max_length=200)
    default_language: str | None = Field(default=None, max_length=40)
    confidence_threshold: float | None = Field(default=None, ge=0, le=1)
    custom_instructions: str | None = Field(default=None, max_length=2000)
    lead_capture_mode: Literal["off", "before_chat", "on_handoff"] | None = None
    slack_webhook_url: str | None = None
    handoff_emails: list[EmailStr] | None = None
    generic_webhook_url: str | None = None
    business_hours: dict | None = None
    allowed_domains: list[str] | None = None
    shopify_domain: str | None = None
    shopify_access_token: str | None = None
    redact_pii: bool | None = None
    retention_days: int | None = Field(default=None, ge=7, le=3650)
    privacy_policy_url: HttpUrl | None = None
    weekly_report: bool | None = None
    billing_email: EmailStr | None = None


@router.patch("/client")
async def update_client(body: ClientUpdate, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    data = body.model_dump(exclude_unset=True)
    if data.get("slack_webhook_url") and not data["slack_webhook_url"].startswith("https://hooks.slack.com/"):
        raise HTTPException(400, "Slack webhook must start with https://hooks.slack.com/")
    if data.get("generic_webhook_url"):
        await assert_public_url(data["generic_webhook_url"])
    if "shopify_access_token" in data and (data["shopify_access_token"] or "").startswith("••••"):
        data.pop("shopify_access_token")  # masked value sent back unchanged
    if "handoff_emails" in data:
        data["handoff_emails"] = [str(e) for e in data["handoff_emails"] or []]
    if "suggested_questions" in data:
        data["suggested_questions"] = [q.strip()[:120] for q in data["suggested_questions"] or [] if q.strip()][:6]
    for k in ("privacy_policy_url", "billing_email"):
        if data.get(k) is not None:
            data[k] = str(data[k])
    if "allowed_domains" in data:
        data["allowed_domains"] = [d.strip().lower() for d in data["allowed_domains"] or [] if d.strip()]
    if not data:
        return await get_client(ctx)
    cols = list(data)
    sets = ", ".join(f"{c} = ${i + 2}" for i, c in enumerate(cols))
    await db.pool().execute(f"update clients set {sets} where id=$1", ctx.client_id, *[data[c] for c in cols])
    await audit(ctx, "settings.update", {"fields": [c for c in cols if c not in SECRET_FIELDS]})
    return await get_client(ctx)


@router.post("/client/rotate-key")
async def rotate_key(ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner")
    key = await db.pool().fetchval(
        "update clients set public_key = 'pk_' || encode(gen_random_bytes(12), 'hex') where id=$1 returning public_key",
        ctx.client_id,
    )
    await audit(ctx, "client.rotate_key")
    return {"public_key": key}


@router.post("/client/test-alert")
async def test_alert(ctx: AdminCtx = Depends(admin_ctx)):
    """Send a sample handoff alert to every configured channel so admins can verify setup."""
    from ..notify import send_handoff_alert

    c = db.row(await db.pool().fetchrow("select * from clients where id=$1", ctx.client_id))
    conv = {"id": "test", "handoff_reason": "TEST alert from dashboard", "customer_name": "Test Customer", "customer_email": None}
    await send_handoff_alert(c, conv, [{"role": "user", "content": "This is a test of your handoff alerts ✅"}])
    return {"ok": True}


# ───────────────────────── Team ─────────────────────────


@router.get("/members")
async def list_members(ctx: AdminCtx = Depends(admin_ctx)):
    return db.rows(await db.pool().fetch(
        "select id, email, role, user_id is not null as joined, created_at from client_members where client_id=$1 order by created_at",
        ctx.client_id,
    ))


class MemberIn(BaseModel):
    email: EmailStr
    role: Literal["admin", "agent"] = "agent"


async def send_invite(email: str) -> bool:
    """Send a Supabase invite email (needs SUPABASE_SERVICE_ROLE_KEY). Returns True if sent."""
    s = get_settings()
    if not (s.supabase_url and s.supabase_service_role_key):
        return False
    try:
        async with httpx.AsyncClient(timeout=10) as c:
            r = await c.post(
                f"{s.supabase_url.rstrip('/')}/auth/v1/invite",
                headers={"apikey": s.supabase_service_role_key, "Authorization": f"Bearer {s.supabase_service_role_key}"},
                json={"email": email, "redirect_to": f"{s.dashboard_url}/login"},
            )
            return r.status_code < 300
    except httpx.HTTPError:
        return False


@router.post("/members")
async def add_member(body: MemberIn, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    email = str(body.email).lower()
    await db.pool().execute(
        "insert into client_members (client_id, email, role) values ($1,$2,$3) on conflict (client_id, email) do update set role=excluded.role",
        ctx.client_id, email, body.role,
    )
    invited = await send_invite(email)
    await audit(ctx, "member.add", {"email": email, "role": body.role})
    return {"ok": True, "invite_email_sent": invited}


@router.delete("/members/{member_id}")
async def remove_member(member_id: UUID, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    m = await db.pool().fetchrow("select email, role from client_members where id=$1 and client_id=$2", member_id, ctx.client_id)
    if m is None:
        raise HTTPException(404, "Member not found")
    if m["role"] == "owner":
        raise HTTPException(400, "The owner cannot be removed")
    await db.pool().execute("delete from client_members where id=$1 and client_id=$2", member_id, ctx.client_id)
    await audit(ctx, "member.remove", {"email": m["email"]})
    return {"ok": True}


# ───────────────────────── Documents / ingestion ─────────────────────────


def _safe_name(name: str) -> str:
    return re.sub(r"[^\w.\- ]", "_", Path(name).name)[:120] or "file"


@router.get("/documents")
async def list_documents(ctx: AdminCtx = Depends(admin_ctx)):
    return db.rows(await db.pool().fetch(
        """select id, title, source_type, source_url, status, error, chunk_count, token_count, is_public,
                  crawl_depth, last_synced_at, created_at
           from documents where client_id=$1 order by created_at desc""",
        ctx.client_id,
    ))


@router.post("/documents/upload")
async def upload_documents(
    bg: BackgroundTasks,
    files: list[UploadFile] = File(...),
    is_public: bool = Form(True),
    ctx: AdminCtx = Depends(admin_ctx),
):
    ctx.require("owner", "admin")
    s = get_settings()
    folder = Path(s.upload_dir) / str(ctx.client_id)
    folder.mkdir(parents=True, exist_ok=True)
    created = []
    for f in files:
        name = _safe_name(f.filename or "file")
        ext = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if ext not in SUPPORTED:
            raise HTTPException(400, f"{name}: unsupported type. Use PDF, DOCX, TXT, MD or HTML.")
        data = await f.read()
        if len(data) > s.max_upload_mb * 1024 * 1024:
            raise HTTPException(413, f"{name} is larger than {s.max_upload_mb} MB")
        path = folder / f"{uuid.uuid4().hex}__{name}"
        path.write_bytes(data)
        doc_id = await db.pool().fetchval(
            "insert into documents (client_id, title, source_type, file_path, is_public) values ($1,$2,$3,$4,$5) returning id",
            ctx.client_id, name.rsplit(".", 1)[0], SUPPORTED[ext], str(path), is_public,
        )
        bg.add_task(process_document, doc_id)
        created.append({"id": doc_id, "title": name})
    await audit(ctx, "documents.upload", {"files": [c["title"] for c in created]})
    return created


class UrlIn(BaseModel):
    url: HttpUrl
    crawl_depth: int = Field(default=0, ge=0, le=3)
    title: str | None = None


@router.post("/documents/url")
async def add_url(body: UrlIn, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    url = await assert_public_url(str(body.url))
    exists = await db.pool().fetchval("select id from documents where client_id=$1 and source_url=$2", ctx.client_id, url)
    if exists:
        bg.add_task(process_document, exists)
        return {"id": exists, "resynced": True}
    doc_id = await db.pool().fetchval(
        "insert into documents (client_id, title, source_type, source_url, crawl_depth) values ($1,$2,'url',$3,$4) returning id",
        ctx.client_id, body.title or url, url, body.crawl_depth,
    )
    bg.add_task(process_document, doc_id)
    await audit(ctx, "documents.add_url", {"url": url, "crawl_depth": body.crawl_depth})
    return {"id": doc_id}


class QaIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=500)
    answer: str = Field(..., min_length=1, max_length=5000)
    source_url: str | None = None


async def create_qa_doc(client_id: UUID, question: str, answer: str, source_url: str | None = None) -> UUID:
    folder = Path(get_settings().upload_dir) / str(client_id) / "qa"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{uuid.uuid4().hex}.txt"
    path.write_text(f"Q: {question.strip()}\nA: {answer.strip()}\n", encoding="utf-8")
    return await db.pool().fetchval(
        "insert into documents (client_id, title, source_type, file_path, source_url) values ($1,$2,'qa',$3,$4) returning id",
        client_id, f"FAQ: {question.strip()[:100]}", str(path), source_url,
    )


@router.post("/documents/qa")
async def add_qa(body: QaIn, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    doc_id = await create_qa_doc(ctx.client_id, body.question, body.answer, body.source_url)
    bg.add_task(process_document, doc_id)
    return {"id": doc_id}


class DocPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    source_url: str | None = None
    is_public: bool | None = None


@router.patch("/documents/{doc_id}")
async def update_document(doc_id: UUID, body: DocPatch, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    data = body.model_dump(exclude_unset=True)
    if not data:
        return {"ok": True}
    cols = list(data)
    sets = ", ".join(f"{c} = ${i + 3}" for i, c in enumerate(cols))
    r = await db.pool().execute(
        f"update documents set {sets} where id=$1 and client_id=$2", doc_id, ctx.client_id, *[data[c] for c in cols]
    )
    if r.endswith(" 0"):
        raise HTTPException(404, "Document not found")
    if "source_url" in data or "is_public" in data:  # citation links live on chunks → rebuild
        bg.add_task(process_document, doc_id, True)
    return {"ok": True}


@router.post("/documents/{doc_id}/resync")
async def resync_document(doc_id: UUID, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    ok = await db.pool().fetchval("select 1 from documents where id=$1 and client_id=$2", doc_id, ctx.client_id)
    if not ok:
        raise HTTPException(404, "Document not found")
    bg.add_task(process_document, doc_id, True)
    return {"ok": True}


@router.delete("/documents/{doc_id}")
async def delete_document(doc_id: UUID, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    d = await db.pool().fetchrow(
        "delete from documents where id=$1 and client_id=$2 returning title, file_path", doc_id, ctx.client_id
    )
    if d is None:
        raise HTTPException(404, "Document not found")
    if d["file_path"]:
        Path(d["file_path"]).unlink(missing_ok=True)
    await audit(ctx, "documents.delete", {"title": d["title"]})
    return {"ok": True}


@router.get("/documents/search")
async def search_kb(q: str, ctx: AdminCtx = Depends(admin_ctx)):
    """Debug tool: see exactly which chunks the bot would retrieve for a question."""
    from .. import llm, rag

    vec, _ = await llm.embed_one(q)
    res = await rag.retrieve(ctx.client_id, vec, q, 8)
    return [{"title": r.title, "similarity": round(r.similarity, 3), "page": r.page, "url": r.source_url,
             "content": r.content[:600]} for r in res]


# ───────────────────────── Conversations ─────────────────────────


@router.get("/conversations")
async def list_conversations(
    ctx: AdminCtx = Depends(admin_ctx),
    status: Literal["bot", "handoff", "human", "resolved"] | None = None,
    unanswered: bool = False,
    q: str | None = None,
    page: int = 1,
    page_size: int = 30,
):
    where, params = ["c.client_id = $1"], [ctx.client_id]
    if status:
        params.append(status)
        where.append(f"c.status = ${len(params)}")
    if unanswered:
        where.append("c.has_unanswered")
    if q:
        params.append(f"%{q}%")
        where.append(
            f"(c.customer_email ilike ${len(params)} or c.customer_name ilike ${len(params)} or exists "
            f"(select 1 from messages m where m.conversation_id=c.id and m.client_id=$1 and m.content ilike ${len(params)}))"
        )
    page_size = min(max(page_size, 1), 100)
    params += [page_size, (max(page, 1) - 1) * page_size]
    rs = await db.pool().fetch(
        f"""select c.*, (select content from messages m where m.conversation_id=c.id and m.role='user'
                         order by created_at limit 1) as first_question,
                   count(*) over() as total
            from conversations c where {' and '.join(where)}
            order by (c.status in ('handoff','human')) desc, c.last_message_at desc
            limit ${len(params) - 1} offset ${len(params)}""",
        *params,
    )
    items = db.rows(rs)
    total = items[0]["total"] if items else 0
    for i in items:
        i.pop("total", None)
    return {"items": items, "total": total, "page": page}


async def _get_conv(ctx: AdminCtx, conv_id: UUID) -> dict:
    c = db.row(await db.pool().fetchrow("select * from conversations where id=$1 and client_id=$2", conv_id, ctx.client_id))
    if c is None:
        raise HTTPException(404, "Conversation not found")
    return c


@router.get("/conversations/{conv_id}")
async def get_conversation(conv_id: UUID, ctx: AdminCtx = Depends(admin_ctx), after: datetime | None = None):
    c = await _get_conv(ctx, conv_id)
    q = "select * from messages where conversation_id=$1 and client_id=$2"
    params: list = [conv_id, ctx.client_id]
    if after:
        q += " and created_at > $3"
        params.append(after)
    msgs = db.rows(await db.pool().fetch(q + " order by created_at", *params))
    return {"conversation": c, "messages": msgs}


class ReplyIn(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)
    email_copy: bool = False


@router.post("/conversations/{conv_id}/reply")
async def agent_reply(conv_id: UUID, body: ReplyIn, ctx: AdminCtx = Depends(admin_ctx)):
    """Live human reply — appears in the customer's widget within a few seconds."""
    c = await _get_conv(ctx, conv_id)
    mid = await db.pool().fetchval(
        """insert into messages (client_id, conversation_id, role, content, agent_email)
           values ($1,$2,'agent',$3,$4) returning id""",
        ctx.client_id, conv_id, body.content, ctx.user.email,
    )
    await db.pool().execute(
        """update conversations set status='human', assigned_to=coalesce(assigned_to,$3),
           message_count=message_count+1, last_message_at=now() where id=$1 and client_id=$2""",
        conv_id, ctx.client_id, ctx.user.email,
    )
    if body.email_copy and c["customer_email"]:
        client = await db.pool().fetchrow("select name from clients where id=$1", ctx.client_id)
        await send_email([c["customer_email"]], f"Reply from {client['name']} support", body.content,
                         "<p>" + body.content.replace("<", "&lt;").replace("\n", "<br>") + "</p>", reply_to=ctx.user.email)
    return {"id": mid}


class StatusIn(BaseModel):
    status: Literal["bot", "handoff", "human", "resolved"]


@router.post("/conversations/{conv_id}/status")
async def set_status(conv_id: UUID, body: StatusIn, ctx: AdminCtx = Depends(admin_ctx)):
    await _get_conv(ctx, conv_id)
    await db.pool().execute("update conversations set status=$3 where id=$1 and client_id=$2", conv_id, ctx.client_id, body.status)
    if body.status in ("bot", "resolved"):
        note = "This chat was marked resolved by our team." if body.status == "resolved" else "You're chatting with our AI assistant again."
        await db.pool().execute(
            "insert into messages (client_id, conversation_id, role, content) values ($1,$2,'system',$3)",
            ctx.client_id, conv_id, note,
        )
    return {"ok": True}


@router.delete("/conversations/{conv_id}")
async def delete_conversation(conv_id: UUID, ctx: AdminCtx = Depends(admin_ctx)):
    """GDPR "right to erasure"."""
    ctx.require("owner", "admin")
    await _get_conv(ctx, conv_id)
    await db.pool().execute("delete from conversations where id=$1 and client_id=$2", conv_id, ctx.client_id)
    await audit(ctx, "conversation.delete", {"id": str(conv_id)})
    return {"ok": True}


# ───────────────────────── Answer review & knowledge gaps ─────────────────────────


class ReviewIn(BaseModel):
    rating: Literal[-1, 0, 1]
    note: str | None = Field(default=None, max_length=1000)
    corrected_answer: str | None = Field(default=None, max_length=5000)


async def _question_before(ctx: AdminCtx, message_id: UUID) -> tuple[dict, str | None]:
    m = db.row(await db.pool().fetchrow("select * from messages where id=$1 and client_id=$2", message_id, ctx.client_id))
    if m is None:
        raise HTTPException(404, "Message not found")
    q = await db.pool().fetchval(
        """select content from messages where conversation_id=$1 and client_id=$2 and role='user' and created_at < $3
           order by created_at desc limit 1""",
        m["conversation_id"], ctx.client_id, m["created_at"],
    )
    return m, q


@router.post("/messages/{message_id}/review")
async def review_message(message_id: UUID, body: ReviewIn, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    """Mark a bot answer good/bad. A corrected answer is added to the knowledge base so the bot learns."""
    m, question = await _question_before(ctx, message_id)
    await db.pool().execute(
        "update messages set admin_rating=$3, admin_note=$4 where id=$1 and client_id=$2",
        message_id, ctx.client_id, body.rating or None, body.note,
    )
    doc_id = None
    if body.corrected_answer and question:
        doc_id = await create_qa_doc(ctx.client_id, question, body.corrected_answer)
        await db.pool().execute("update messages set kb_fixed=true where id=$1 and client_id=$2", message_id, ctx.client_id)
        bg.add_task(process_document, doc_id)
    return {"ok": True, "qa_document_id": doc_id}


@router.get("/unanswered")
async def unanswered(ctx: AdminCtx = Depends(admin_ctx), include_fixed: bool = False):
    """Questions the bot could not answer — your to-do list for improving the knowledge base."""
    return db.rows(await db.pool().fetch(
        f"""select m.id as message_id, m.conversation_id, m.created_at, m.kb_fixed,
                   (select content from messages u where u.conversation_id=m.conversation_id and u.client_id=$1
                      and u.role='user' and u.created_at < m.created_at order by u.created_at desc limit 1) as question
            from messages m
            where m.client_id=$1 and m.role='assistant' and (m.answered = false or m.admin_rating = -1)
              {'' if include_fixed else 'and not m.kb_fixed'}
            order by m.created_at desc limit 200""",
        ctx.client_id,
    ))


class AnswerIn(BaseModel):
    answer: str = Field(..., min_length=1, max_length=5000)
    question: str | None = Field(default=None, max_length=500)


@router.post("/unanswered/{message_id}/answer")
async def answer_gap(message_id: UUID, body: AnswerIn, bg: BackgroundTasks, ctx: AdminCtx = Depends(admin_ctx)):
    ctx.require("owner", "admin")
    _, question = await _question_before(ctx, message_id)
    question = body.question or question
    if not question:
        raise HTTPException(400, "No question found for this message")
    doc_id = await create_qa_doc(ctx.client_id, question, body.answer)
    await db.pool().execute("update messages set kb_fixed=true where id=$1 and client_id=$2", message_id, ctx.client_id)
    bg.add_task(process_document, doc_id)
    return {"ok": True, "qa_document_id": doc_id}


@router.post("/unanswered/{message_id}/dismiss")
async def dismiss_gap(message_id: UUID, ctx: AdminCtx = Depends(admin_ctx)):
    await db.pool().execute("update messages set kb_fixed=true where id=$1 and client_id=$2", message_id, ctx.client_id)
    return {"ok": True}


# ───────────────────────── Leads ─────────────────────────


@router.get("/leads")
async def list_leads(ctx: AdminCtx = Depends(admin_ctx)):
    return db.rows(await db.pool().fetch(
        "select * from leads where client_id=$1 order by created_at desc limit 1000", ctx.client_id
    ))


def _csv(rows: list[dict], cols: list[str], filename: str) -> StreamingResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(cols)
    for r in rows:
        # Prefix formula-like cells to prevent CSV injection in Excel.
        w.writerow([("'" + str(v)) if str(v).startswith(("=", "+", "-", "@")) else ("" if v is None else v)
                    for v in (r.get(c) for c in cols)])
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get("/export/leads.csv")
async def export_leads(ctx: AdminCtx = Depends(admin_ctx)):
    rs = db.rows(await db.pool().fetch("select * from leads where client_id=$1 order by created_at desc", ctx.client_id))
    return _csv(rs, ["name", "email", "phone", "source", "created_at"], "leads.csv")


@router.get("/export/conversations.csv")
async def export_conversations(ctx: AdminCtx = Depends(admin_ctx)):
    rs = db.rows(await db.pool().fetch(
        """select c.id as conversation_id, c.status, c.customer_email, m.role, m.content, m.answered, m.feedback, m.created_at
           from messages m join conversations c on c.id=m.conversation_id
           where m.client_id=$1 and c.client_id=$1 order by c.created_at desc, m.created_at limit 50000""",
        ctx.client_id,
    ))
    return _csv(rs, ["conversation_id", "status", "customer_email", "role", "content", "answered", "feedback", "created_at"],
                "conversations.csv")


# ───────────────────────── Analytics ─────────────────────────


@router.get("/analytics")
async def analytics(ctx: AdminCtx = Depends(admin_ctx), days: int = 30):
    days = min(max(days, 1), 365)
    cid = ctx.client_id
    p = db.pool()
    totals = db.row(await p.fetchrow(
        """select count(*) as conversations,
                  count(*) filter (where handoff_reason is not null) as handoffs,
                  count(*) filter (where handoff_reason is null and not has_unanswered) as resolved_by_ai,
                  count(*) filter (where rating = 1) as rating_up,
                  count(*) filter (where rating = -1) as rating_down
           from conversations where client_id=$1 and created_at > now() - make_interval(days => $2)""",
        cid, days,
    ))
    msg = db.row(await p.fetchrow(
        """select count(*) filter (where role='user') as questions,
                  count(*) filter (where role='assistant' and answered=false) as unanswered,
                  count(*) filter (where feedback=1) as thumbs_up,
                  count(*) filter (where feedback=-1) as thumbs_down,
                  avg(latency_ms) filter (where role='assistant' and latency_ms is not null)::int as avg_latency_ms,
                  coalesce(sum(tokens_in),0) as tokens_in, coalesce(sum(tokens_out),0) as tokens_out
           from messages where client_id=$1 and created_at > now() - make_interval(days => $2)""",
        cid, days,
    ))
    daily = db.rows(await p.fetch(
        """select d::date as day,
                  (select count(*) from conversations c where c.client_id=$1 and c.created_at::date = d::date) as conversations,
                  (select count(*) from conversations c where c.client_id=$1 and c.created_at::date = d::date
                     and c.handoff_reason is not null) as handoffs
           from generate_series(now() - make_interval(days => $2 - 1), now(), interval '1 day') d order by d""",
        cid, days,
    ))
    top = db.rows(await p.fetch(
        """select lower(trim(regexp_replace(content, '[?!.]+$', ''))) as question, count(*) as count
           from messages where client_id=$1 and role='user' and length(content) between 8 and 200
             and created_at > now() - make_interval(days => $2)
           group by 1 order by 2 desc, 1 limit 10""",
        cid, days,
    ))
    month = db.row(await p.fetchrow(
        """select coalesce(u.messages,0) as messages, coalesce(u.tokens_in,0) as tokens_in, coalesce(u.tokens_out,0) as tokens_out,
                  coalesce(u.embed_tokens,0) as embed_tokens, c.monthly_message_limit
           from clients c left join usage_monthly u on u.client_id=c.id and u.month=date_trunc('month', now())::date
           where c.id=$1""",
        cid,
    ))
    leads = await p.fetchval(
        "select count(*) from leads where client_id=$1 and created_at > now() - make_interval(days => $2)", cid, days
    )
    open_handoffs = await p.fetchval(
        "select count(*) from conversations where client_id=$1 and status in ('handoff','human')", cid
    )
    conv = totals["conversations"] or 0
    fb = (msg["thumbs_up"] or 0) + (msg["thumbs_down"] or 0) + (totals["rating_up"] or 0) + (totals["rating_down"] or 0)
    return {
        "days": days,
        "conversations": conv,
        "questions": msg["questions"],
        "handoffs": totals["handoffs"],
        "open_handoffs": open_handoffs,
        "unanswered": msg["unanswered"],
        "leads": leads,
        "resolution_rate": round(totals["resolved_by_ai"] / conv, 3) if conv else None,
        "handoff_rate": round(totals["handoffs"] / conv, 3) if conv else None,
        "csat": round(((msg["thumbs_up"] or 0) + (totals["rating_up"] or 0)) / fb, 3) if fb else None,
        "avg_latency_ms": msg["avg_latency_ms"],
        "tokens": {"in": msg["tokens_in"], "out": msg["tokens_out"]},
        "daily": daily,
        "top_questions": top,
        "usage_this_month": month,
    }


# ───────────────────────── Saved replies (agent canned responses) ─────────────────────────


class SavedReplyIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=80)
    content: str = Field(..., min_length=1, max_length=4000)


@router.get("/saved-replies")
async def list_saved_replies(ctx: AdminCtx = Depends(admin_ctx)):
    return db.rows(await db.pool().fetch(
        "select id, title, content, created_by, created_at from saved_replies where client_id=$1 order by title",
        ctx.client_id,
    ))


@router.post("/saved-replies")
async def create_saved_reply(body: SavedReplyIn, ctx: AdminCtx = Depends(admin_ctx)):
    n = await db.pool().fetchval("select count(*) from saved_replies where client_id=$1", ctx.client_id)
    if n >= 200:
        raise HTTPException(400, "Saved reply limit reached (200)")
    return db.row(await db.pool().fetchrow(
        """insert into saved_replies (client_id, title, content, created_by) values ($1,$2,$3,$4)
           returning id, title, content, created_by, created_at""",
        ctx.client_id, body.title.strip(), body.content.strip(), ctx.user.email,
    ))


@router.patch("/saved-replies/{reply_id}")
async def update_saved_reply(reply_id: UUID, body: SavedReplyIn, ctx: AdminCtx = Depends(admin_ctx)):
    r = db.row(await db.pool().fetchrow(
        """update saved_replies set title=$3, content=$4 where id=$1 and client_id=$2
           returning id, title, content, created_by, created_at""",
        reply_id, ctx.client_id, body.title.strip(), body.content.strip(),
    ))
    if r is None:
        raise HTTPException(404, "Saved reply not found")
    return r


@router.delete("/saved-replies/{reply_id}")
async def delete_saved_reply(reply_id: UUID, ctx: AdminCtx = Depends(admin_ctx)):
    r = await db.pool().execute("delete from saved_replies where id=$1 and client_id=$2", reply_id, ctx.client_id)
    if r.endswith(" 0"):
        raise HTTPException(404, "Saved reply not found")
    return {"ok": True}


@router.post("/reports/weekly/preview")
async def send_weekly_report_now(ctx: AdminCtx = Depends(admin_ctx)):
    """Send this week's report right now (to check it looks right)."""
    ctx.require("owner", "admin")
    from ..reports import send_weekly_report, weekly_stats

    c = db.row(await db.pool().fetchrow("select * from clients where id=$1", ctx.client_id))
    sent = await send_weekly_report(c) if get_settings().smtp_host else False
    return {"sent": sent, "smtp_configured": bool(get_settings().smtp_host), "stats": await weekly_stats(ctx.client_id)}
