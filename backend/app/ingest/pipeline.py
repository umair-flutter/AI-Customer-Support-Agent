"""Ingestion pipeline: source → text → chunks → embeddings → pgvector."""
from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from uuid import UUID

from .. import db
from ..config import get_settings
from ..llm import embed
from ..usage import add_usage
from .chunker import chunk_pages, count_tokens
from .crawler import discover_links, fetch
from .extract import extract_file, extract_html

log = logging.getLogger(__name__)


async def _set_status(doc_id: UUID, status: str, error: str | None = None) -> None:
    await db.pool().execute("update documents set status=$2, error=$3 where id=$1", doc_id, status, error)


async def _load_source(doc: dict) -> tuple[str | None, list[tuple[int | None, str]], str | None]:
    """Return (title_override, pages, raw_html_for_link_discovery)."""
    if doc["source_type"] == "url":
        final_url, ctype, body = await fetch(doc["source_url"])
        if "pdf" in ctype or final_url.lower().endswith(".pdf"):
            _, pages = extract_file("x.pdf", body)
            return None, pages, None
        html = body.decode("utf-8", errors="replace")
        title, text = extract_html(html)
        return title or None, [(None, text)], html
    if doc["source_type"] == "qa":
        return None, [(None, Path(doc["file_path"]).read_text(encoding="utf-8"))], None
    data = Path(doc["file_path"]).read_bytes()
    _, pages = extract_file(doc["file_path"], data)
    return None, pages, None


async def process_document(doc_id: UUID, force: bool = False) -> None:
    s = get_settings()
    doc = db.row(await db.pool().fetchrow("select * from documents where id=$1", doc_id))
    if doc is None:
        return
    await _set_status(doc_id, "processing")
    try:
        title, pages, html = await _load_source(doc)
        full_text = "\n\n".join(t for _, t in pages)
        if count_tokens(full_text) < 5:
            raise ValueError("No readable text found")
        content_hash = hashlib.sha256(full_text.encode()).hexdigest()

        if not force and doc["content_hash"] == content_hash and doc["chunk_count"] > 0:
            await db.pool().execute(
                "update documents set status='ready', error=null, last_synced_at=now() where id=$1", doc_id
            )
        else:
            chunks = chunk_pages(pages, s.chunk_tokens, s.chunk_overlap)
            # Prepend the document title so each chunk carries its context.
            doc_title = title or doc["title"]
            texts = [f"{doc_title}\n\n{c.content}" for c in chunks]
            vectors, embed_tokens = await embed(texts)
            base_url = doc["source_url"] or (
                f"{s.public_api_url}/files/{doc_id}" if doc["is_public"] and doc["source_type"] != "qa" else None
            )
            async with db.pool().acquire() as conn, conn.transaction():
                await conn.execute("delete from chunks where document_id=$1", doc_id)
                await conn.executemany(
                    """insert into chunks (client_id, document_id, chunk_index, content, source_url, page, token_count, embedding)
                       values ($1,$2,$3,$4,$5,$6,$7,$8)""",
                    [
                        (
                            doc["client_id"], doc_id, i, texts[i],
                            (f"{base_url}#page={c.page}" if base_url and c.page and doc["source_type"] in ("pdf", "url") else base_url),
                            c.page, c.token_count, vectors[i],
                        )
                        for i, c in enumerate(chunks)
                    ],
                )
                await conn.execute(
                    """update documents set status='ready', error=null, chunk_count=$2, token_count=$3,
                       content_hash=$4, title=coalesce($5, title), last_synced_at=now() where id=$1""",
                    doc_id, len(chunks), sum(c.token_count for c in chunks), content_hash, title,
                )
            await add_usage(doc["client_id"], embed_tokens=embed_tokens)

        # Website crawl: queue same-site pages as their own documents (one citation link per page).
        if html and doc["crawl_depth"] > 0:
            await _queue_crawl(doc, html)
    except Exception as e:  # noqa: BLE001
        log.exception("Ingestion failed for %s", doc_id)
        await _set_status(doc_id, "failed", str(e)[:500])


async def _queue_crawl(doc: dict, html: str) -> None:
    s = get_settings()
    existing = await db.pool().fetchval(
        "select count(*) from documents where client_id=$1 and source_type='url'", doc["client_id"]
    )
    budget = max(0, s.crawl_max_pages - existing)
    links = discover_links(doc["source_url"], html)[:budget]
    for link in links:
        new_id = await db.pool().fetchval(
            """insert into documents (client_id, title, source_type, source_url, crawl_depth)
               select $1, $2, 'url', $2, $3
               where not exists (select 1 from documents where client_id=$1 and source_url=$2)
               returning id""",
            doc["client_id"], link, doc["crawl_depth"] - 1,
        )
        if new_id:
            await process_document(new_id)
