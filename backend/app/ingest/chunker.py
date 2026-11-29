"""Token-aware chunking (~800 tokens, 100 overlap) that prefers paragraph boundaries."""
from __future__ import annotations

import re
from dataclasses import dataclass

import tiktoken

_enc = tiktoken.get_encoding("cl100k_base")


def count_tokens(text: str) -> int:
    return len(_enc.encode(text, disallowed_special=()))


@dataclass
class Chunk:
    content: str
    token_count: int
    page: int | None = None


def _split_units(text: str) -> list[str]:
    """Paragraphs first; paragraphs that are too long fall back to sentences."""
    paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    units: list[str] = []
    for p in paras:
        if count_tokens(p) <= 400:
            units.append(p)
        else:
            units.extend(s.strip() for s in re.split(r"(?<=[.!?])\s+", p) if s.strip())
    return units


def chunk_text(text: str, max_tokens: int = 800, overlap: int = 100, page: int | None = None) -> list[Chunk]:
    text = re.sub(r"[ \t]+", " ", text).strip()
    if not text:
        return []
    overlap = min(overlap, max_tokens // 2)
    chunks: list[Chunk] = []
    cur: list[int] = []
    fresh = 0  # tokens added since the last flush (excludes carried-over overlap)

    def flush() -> None:
        nonlocal cur, fresh
        chunks.append(Chunk(_enc.decode(cur).strip(), len(cur), page))
        cur = cur[-overlap:] if overlap else []
        fresh = 0

    for unit in _split_units(text):
        toks = _enc.encode(unit + "\n\n", disallowed_special=())
        if len(cur) + len(toks) <= max_tokens:
            cur.extend(toks)
            fresh += len(toks)
            continue
        # Doesn't fit: close the current chunk at a paragraph/sentence boundary…
        if fresh:
            flush()
        # …and hard-split units that are still too big for one window.
        while len(cur) + len(toks) > max_tokens:
            take = max_tokens - len(cur)
            cur.extend(toks[:take])
            toks = toks[take:]
            fresh += take
            flush()
        cur.extend(toks)
        fresh += len(toks)
    if fresh:
        flush()
    return [c for c in chunks if c.content]


def chunk_pages(pages: list[tuple[int | None, str]], max_tokens: int = 800, overlap: int = 100) -> list[Chunk]:
    """Chunk page by page so citations can link to the right PDF page."""
    out: list[Chunk] = []
    buf, buf_page = "", None
    for page, text in pages:
        # Merge very short pages into the next one to avoid tiny chunks.
        if buf and count_tokens(buf) < 200:
            buf += "\n\n" + text
            continue
        if buf:
            out.extend(chunk_text(buf, max_tokens, overlap, buf_page))
        buf, buf_page = text, page
    if buf:
        out.extend(chunk_text(buf, max_tokens, overlap, buf_page))
    return out
