"""Background maintenance loop: data retention + nightly website re-sync."""
from __future__ import annotations

import asyncio
import logging

from . import db
from .ingest.pipeline import process_document
from .reports import run_weekly_reports

log = logging.getLogger(__name__)


async def run_retention() -> int:
    r = await db.pool().execute(
        """delete from conversations c using clients cl
           where c.client_id = cl.id and cl.retention_days > 0 and c.last_message_at < now() - make_interval(days => cl.retention_days)"""
    )
    return int(r.split()[-1])


async def resync_websites() -> None:
    """Re-fetch URL documents older than 24h. Unchanged pages are skipped via content hash (no embedding cost)."""
    ids = await db.pool().fetch(
        """select id from documents where source_type='url' and status in ('ready','failed')
           and (last_synced_at is null or last_synced_at < now() - interval '24 hours') limit 200"""
    )
    for r in ids:
        await process_document(r["id"])


async def maintenance_loop() -> None:
    await asyncio.sleep(30)
    while True:
        try:
            n = await run_retention()
            if n:
                log.info("Retention: deleted %s old conversations", n)
            await resync_websites()
            sent = await run_weekly_reports()
            if sent:
                log.info("Weekly reports: sent %s", sent)
        except Exception:  # noqa: BLE001
            log.exception("Maintenance loop failed")
        await asyncio.sleep(6 * 3600)
