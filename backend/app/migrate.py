"""Apply supabase/migrations/*.sql in order on startup and remember which ran.

001_init.sql is normally applied by Postgres' init scripts (local Docker) or pasted into the
Supabase SQL editor. If the tables already exist it is recorded as applied without re-running.
Every later migration must be idempotent (``if not exists`` etc.).
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

import asyncpg

log = logging.getLogger(__name__)

# In the Docker image migrations live at /app/migrations; in a source checkout, at ../../supabase/migrations.
_CANDIDATES = [
    os.environ.get("MIGRATIONS_DIR", ""),
    str(Path(__file__).resolve().parent.parent / "migrations"),
    str(Path(__file__).resolve().parents[2] / "supabase" / "migrations"),
]


def migrations_dir() -> Path | None:
    for c in _CANDIDATES:
        if c and Path(c).is_dir() and any(Path(c).glob("*.sql")):
            return Path(c)
    return None


async def run_migrations(database_url: str) -> list[str]:
    folder = migrations_dir()
    if folder is None:
        log.warning("No migrations folder found; skipping schema migrations")
        return []
    conn = await asyncpg.connect(database_url, statement_cache_size=0)
    applied_now: list[str] = []
    try:
        # One instance migrates at a time.
        await conn.execute("select pg_advisory_lock(727274)")
        await conn.execute(
            "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())"
        )
        done = {r["name"] for r in await conn.fetch("select name from schema_migrations")}
        has_schema = await conn.fetchval("select to_regclass('public.clients') is not null")
        for f in sorted(folder.glob("*.sql")):
            if f.name in done:
                continue
            if f.name.startswith("001_") and has_schema:
                await conn.execute("insert into schema_migrations (name) values ($1)", f.name)
                continue
            log.info("Applying migration %s", f.name)
            async with conn.transaction():
                await conn.execute(f.read_text(encoding="utf-8"))
                await conn.execute("insert into schema_migrations (name) values ($1)", f.name)
            applied_now.append(f.name)
    finally:
        try:
            await conn.execute("select pg_advisory_unlock(727274)")
        finally:
            await conn.close()
    return applied_now
