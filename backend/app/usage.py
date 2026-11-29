"""Per-tenant monthly usage counters (for billing + quota enforcement)."""
from uuid import UUID

from . import db


async def add_usage(client_id: UUID, messages: int = 0, tokens_in: int = 0, tokens_out: int = 0, embed_tokens: int = 0) -> None:
    await db.pool().execute(
        """insert into usage_monthly (client_id, month, messages, tokens_in, tokens_out, embed_tokens)
           values ($1, date_trunc('month', now())::date, $2, $3, $4, $5)
           on conflict (client_id, month) do update set
             messages = usage_monthly.messages + excluded.messages,
             tokens_in = usage_monthly.tokens_in + excluded.tokens_in,
             tokens_out = usage_monthly.tokens_out + excluded.tokens_out,
             embed_tokens = usage_monthly.embed_tokens + excluded.embed_tokens""",
        client_id, messages, tokens_in, tokens_out, embed_tokens,
    )


async def messages_this_month(client_id: UUID) -> int:
    v = await db.pool().fetchval(
        "select messages from usage_monthly where client_id=$1 and month=date_trunc('month', now())::date", client_id
    )
    return v or 0
