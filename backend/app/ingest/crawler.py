"""Safe web fetching: SSRF-checked on every hop, size-capped, same-site link discovery."""
from __future__ import annotations

from urllib.parse import urldefrag, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from ..security import assert_public_url

UA = "Mozilla/5.0 (compatible; SupportBotIndexer/1.0; +https://example.com/bot)"
MAX_BYTES = 5 * 1024 * 1024
SKIP_EXT = (".jpg", ".jpeg", ".png", ".gif", ".svg", ".webp", ".zip", ".mp4", ".mp3", ".css", ".js", ".ico", ".xml")


async def fetch(url: str) -> tuple[str, str, bytes]:
    """Fetch a URL following up to 5 redirects, checking each hop. Returns (final_url, content_type, body)."""
    async with httpx.AsyncClient(timeout=20, follow_redirects=False, headers={"User-Agent": UA}) as c:
        for _ in range(6):
            await assert_public_url(url)
            async with c.stream("GET", url) as r:
                if r.is_redirect:
                    url = urljoin(url, r.headers.get("location", ""))
                    continue
                r.raise_for_status()
                body = bytearray()
                async for part in r.aiter_bytes():
                    body.extend(part)
                    if len(body) > MAX_BYTES:
                        raise ValueError("Page is larger than 5 MB")
                return str(r.url), r.headers.get("content-type", ""), bytes(body)
    raise ValueError("Too many redirects")


def discover_links(base_url: str, html: str) -> list[str]:
    host = urlparse(base_url).hostname
    soup = BeautifulSoup(html, "lxml")
    out: list[str] = []
    for a in soup.find_all("a", href=True):
        href = urldefrag(urljoin(base_url, a["href"]))[0]
        p = urlparse(href)
        if p.scheme not in ("http", "https") or p.hostname != host:
            continue
        if p.path.lower().endswith(SKIP_EXT) or any(x in p.path.lower() for x in ("/cart", "/checkout", "/account", "/login")):
            continue
        href = href.split("?")[0].rstrip("/") or href
        if href not in out:
            out.append(href)
    return out
