"""Client-facing emails: monthly quota alerts (80% / 100%) and the weekly performance report."""
from __future__ import annotations

import logging
from html import escape
from uuid import UUID

from . import db
from .config import get_settings
from .notify import send_email

log = logging.getLogger(__name__)


async def _recipients(client: dict) -> list[str]:
    """Billing email if set, otherwise the workspace owners/admins."""
    if client.get("billing_email"):
        return [client["billing_email"]]
    rs = await db.pool().fetch(
        "select email from client_members where client_id=$1 and role in ('owner','admin') order by created_at",
        client["id"],
    )
    return [r["email"] for r in rs]


def _wrap(title: str, body_html: str) -> str:
    s = get_settings()
    return (
        "<div style='font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:auto;color:#111'>"
        f"<h2 style='margin:0 0 12px'>{escape(title)}</h2>{body_html}"
        f"<p style='margin-top:24px;color:#888;font-size:12px'>Sent by {escape(s.agency_name)}"
        + (f" · questions? <a href='mailto:{escape(s.agency_contact_email)}'>{escape(s.agency_contact_email)}</a>"
           if s.agency_contact_email else "")
        + "</p></div>"
    )


# ───────────────────────── Quota alerts ─────────────────────────


async def maybe_quota_alert(client_id: UUID) -> None:
    """Email once when a client crosses 80% and once at 100% of its monthly message limit. Never raises."""
    try:
        c = db.row(await db.pool().fetchrow("select * from clients where id=$1", client_id))
        u = await db.pool().fetchrow(
            "select messages, alerted_pct from usage_monthly where client_id=$1 and month=date_trunc('month', now())::date",
            client_id,
        )
        if c is None or u is None or not c["monthly_message_limit"]:
            return
        pct = 100 * u["messages"] / c["monthly_message_limit"]
        level = 100 if pct >= 100 else 80 if pct >= 80 else 0
        if level <= u["alerted_pct"]:
            return
        # Claim the alert atomically so concurrent chats don't send it twice.
        claimed = await db.pool().fetchval(
            """update usage_monthly set alerted_pct=$2 where client_id=$1 and month=date_trunc('month', now())::date
               and alerted_pct < $2 returning 1""",
            client_id, level,
        )
        if not claimed:
            return
        s = get_settings()
        to = await _recipients(c)
        if s.agency_contact_email and s.agency_contact_email not in to:
            to.append(s.agency_contact_email)
        used, limit = u["messages"], c["monthly_message_limit"]
        if level == 100:
            subject = f"[{c['name']}] AI message limit reached"
            line = ("Your assistant has used all of this month's AI messages. New chats are now passed to your team "
                    "instead of the AI until the limit resets on the 1st, or until your plan is upgraded.")
        else:
            subject = f"[{c['name']}] 80% of your monthly AI messages used"
            line = "Your assistant is busy! It has used 80% of this month's AI messages."
        text = f"{line}\n\nUsed: {used} of {limit} messages this month.\nDashboard: {s.dashboard_url}"
        html = _wrap(subject.split("] ", 1)[1], (
            f"<p>{escape(line)}</p>"
            f"<p style='font-size:20px'><b>{used:,}</b> of {limit:,} messages used</p>"
            f"<p><a href='{s.dashboard_url}'>Open your dashboard →</a></p>"
            "<p>Reply to this email to upgrade your plan.</p>"
        ))
        await send_email(to, subject, text, html, reply_to=s.agency_contact_email or None)
        log.info("Quota alert %s%% sent for client %s", level, client_id)
    except Exception:  # noqa: BLE001
        log.exception("Quota alert failed")


# ───────────────────────── Weekly report ─────────────────────────


async def weekly_stats(client_id: UUID) -> dict:
    p = db.pool()
    r = db.row(await p.fetchrow(
        """select count(*) as conversations,
                  count(*) filter (where handoff_reason is not null) as handoffs,
                  count(*) filter (where handoff_reason is null and not has_unanswered) as resolved_by_ai,
                  count(*) filter (where rating = 1) as rating_up,
                  count(*) filter (where rating = -1) as rating_down
           from conversations where client_id=$1 and created_at > now() - interval '7 days'""",
        client_id,
    ))
    r["questions"] = await p.fetchval(
        "select count(*) from messages where client_id=$1 and role='user' and created_at > now() - interval '7 days'", client_id
    )
    r["leads"] = await p.fetchval(
        "select count(*) from leads where client_id=$1 and created_at > now() - interval '7 days'", client_id
    )
    r["unanswered"] = db.rows(await p.fetch(
        """select distinct on (lower(u.content)) u.content
           from messages a join lateral (
             select content from messages u where u.conversation_id = a.conversation_id and u.role = 'user'
               and u.created_at <= a.created_at order by u.created_at desc limit 1) u on true
           where a.client_id=$1 and a.role='assistant' and a.answered = false and not a.kb_fixed
             and a.created_at > now() - interval '7 days'
           limit 5""",
        client_id,
    ))
    return r


async def send_weekly_report(client: dict) -> bool:
    st = await weekly_stats(client["id"])
    if not st["conversations"]:
        return False  # nothing to report — don't spam quiet clients
    s = get_settings()
    to = await _recipients(client)
    if not to:
        return False
    conv = st["conversations"]
    rate = round(100 * st["resolved_by_ai"] / conv) if conv else 0
    stats = [("Conversations", conv), ("Questions answered", st["questions"]), ("Solved by AI", f"{rate}%"),
             ("Handed to your team", st["handoffs"]), ("New leads", st["leads"])]
    cells = "".join(
        f"<td style='padding:10px;text-align:center;border:1px solid #eee'><div style='font-size:22px;font-weight:600'>{v}</div>"
        f"<div style='color:#666;font-size:12px'>{escape(k)}</div></td>" for k, v in stats
    )
    gaps = "".join(f"<li>{escape(q['content'][:200])}</li>" for q in st["unanswered"])
    gaps_html = (f"<h3>Questions your bot couldn't answer</h3><ul>{gaps}</ul>"
                 f"<p><a href='{s.dashboard_url}/unanswered'>Add answers so it learns →</a></p>") if gaps else ""
    html = _wrap(f"Your weekly support report — {client['name']}", (
        f"<p>Here's what your AI assistant did in the last 7 days.</p>"
        f"<table style='border-collapse:collapse;width:100%'><tr>{cells}</tr></table>{gaps_html}"
        f"<p><a href='{s.dashboard_url}'>Open your dashboard →</a></p>"
    ))
    text = "\n".join(f"{k}: {v}" for k, v in stats)
    if st["unanswered"]:
        text += "\n\nUnanswered questions:\n" + "\n".join(f"- {q['content'][:200]}" for q in st["unanswered"])
    await send_email(to, f"[{client['name']}] Weekly support report", text + f"\n\n{s.dashboard_url}", html)
    return True


async def run_weekly_reports() -> int:
    """Send to every active client whose last report is over 7 days old (checked by the maintenance loop)."""
    if not get_settings().smtp_host:
        return 0
    clients = db.rows(await db.pool().fetch(
        """select * from clients where status='active' and weekly_report
           and coalesce(last_report_at, now()) < now() - interval '7 days'"""
    ))
    sent = 0
    for c in clients:
        try:
            if await send_weekly_report(c):
                sent += 1
        except Exception:  # noqa: BLE001
            log.exception("Weekly report failed for %s", c["id"])
        await db.pool().execute("update clients set last_report_at=now() where id=$1", c["id"])
    return sent
