"""Handoff / lead alerts: Slack webhook, email (SMTP) and a generic webhook (Zapier/Make/n8n)."""
from __future__ import annotations

import asyncio
import logging
import smtplib
from email.message import EmailMessage
from html import escape

import httpx

from .config import get_settings

log = logging.getLogger(__name__)


def _transcript_text(messages: list[dict]) -> str:
    who = {"user": "Customer", "assistant": "Bot", "agent": "Agent", "system": "System"}
    return "\n".join(f"{who.get(m['role'], m['role'])}: {m['content']}" for m in messages)


async def _slack(url: str, client: dict, conv: dict, messages: list[dict], link: str) -> None:
    transcript = _transcript_text(messages[-12:])
    payload = {
        "text": f":rotating_light: Human needed — {client['name']}",
        "blocks": [
            {"type": "header", "text": {"type": "plain_text", "text": f"🙋 Human needed — {client['name']}"}},
            {
                "type": "section",
                "fields": [
                    {"type": "mrkdwn", "text": f"*Reason:*\n{conv.get('handoff_reason') or 'requested'}"},
                    {"type": "mrkdwn", "text": f"*Customer:*\n{conv.get('customer_name') or '—'} {conv.get('customer_email') or ''}"},
                ],
            },
            {"type": "section", "text": {"type": "mrkdwn", "text": f"```{transcript[-2800:]}```"}},
            {"type": "actions", "elements": [{"type": "button", "text": {"type": "plain_text", "text": "Open & reply"}, "url": link, "style": "primary"}]},
        ],
    }
    async with httpx.AsyncClient(timeout=8) as c:
        r = await c.post(url, json=payload)
        r.raise_for_status()


def _send_email_sync(to: list[str], subject: str, text: str, html: str, reply_to: str | None) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.smtp_from, ", ".join(to), subject
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=8) as smtp:
        if s.smtp_starttls:
            smtp.starttls()
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password)
        smtp.send_message(msg)


async def send_email(to: list[str], subject: str, text: str, html: str, reply_to: str | None = None) -> None:
    if not get_settings().smtp_host or not to:
        return
    await asyncio.to_thread(_send_email_sync, to, subject, text, html, reply_to)


async def _email(to: list[str], client: dict, conv: dict, messages: list[dict], link: str) -> None:
    transcript = _transcript_text(messages)
    rows = "".join(
        f"<tr><td style='padding:4px 8px;color:#666;vertical-align:top'><b>{escape(m['role'])}</b></td>"
        f"<td style='padding:4px 8px'>{escape(m['content']).replace(chr(10), '<br>')}</td></tr>"
        for m in messages
    )
    html = (
        f"<h2>Human needed — {escape(client['name'])}</h2>"
        f"<p><b>Reason:</b> {escape(conv.get('handoff_reason') or 'requested')}<br>"
        f"<b>Customer:</b> {escape(conv.get('customer_name') or '—')} {escape(conv.get('customer_email') or '')}</p>"
        f"<p><a href='{link}'>Open the conversation and reply live →</a></p>"
        f"<table style='border-collapse:collapse;font-family:sans-serif;font-size:14px'>{rows}</table>"
    )
    await send_email(
        to, f"[{client['name']}] Customer needs a human", f"{transcript}\n\nReply: {link}", html,
        reply_to=conv.get("customer_email"),
    )


async def _generic(url: str, event: str, payload: dict) -> None:
    async with httpx.AsyncClient(timeout=8) as c:
        r = await c.post(url, json={"event": event, **payload})
        r.raise_for_status()


async def send_handoff_alert(client: dict, conv: dict, messages: list[dict]) -> None:
    """Fire all configured channels concurrently. Never raises."""
    link = f"{get_settings().dashboard_url}/conversations/{conv['id']}"
    tasks = []
    if client.get("slack_webhook_url"):
        tasks.append(_slack(client["slack_webhook_url"], client, conv, messages, link))
    if client.get("handoff_emails"):
        tasks.append(_email(client["handoff_emails"], client, conv, messages, link))
    if client.get("generic_webhook_url"):
        tasks.append(_generic(client["generic_webhook_url"], "handoff", {
            "conversation_id": str(conv["id"]), "reason": conv.get("handoff_reason"),
            "customer_email": conv.get("customer_email"), "dashboard_link": link,
            "transcript": [{"role": m["role"], "content": m["content"]} for m in messages],
        }))
    for r in await asyncio.gather(*tasks, return_exceptions=True):
        if isinstance(r, Exception):
            log.warning("Handoff alert channel failed: %s", r)


async def send_lead_webhook(client: dict, lead: dict) -> None:
    if client.get("generic_webhook_url"):
        try:
            await _generic(client["generic_webhook_url"], "lead", {k: str(v) if v is not None else None for k, v in lead.items()})
        except Exception as e:  # noqa: BLE001
            log.warning("Lead webhook failed: %s", e)
