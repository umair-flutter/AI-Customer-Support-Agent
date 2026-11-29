"""Security helpers: SSRF guard, rate limiting, PII redaction, widget origin checks."""
from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
import time
from collections import defaultdict, deque
from urllib.parse import urlparse

from fastapi import HTTPException

# ───────────────────────── SSRF guard ─────────────────────────


async def assert_public_url(url: str) -> str:
    """Reject URLs that resolve to private / loopback / link-local addresses.

    Without this, an admin could ask the crawler to fetch http://169.254.169.254
    (cloud metadata) or internal services on the VPS.
    """
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise HTTPException(400, "Only http(s) URLs are allowed")
    try:
        infos = await asyncio.get_running_loop().getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80))
    except socket.gaierror as e:
        raise HTTPException(400, f"Cannot resolve host {p.hostname}") from e
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified:
            raise HTTPException(400, "URL points to a private network address")
    return url


# ───────────────────────── Rate limiting ─────────────────────────


class SlidingWindowLimiter:
    """In-memory sliding-window limiter (fine for one backend instance).

    For several replicas, swap this for Redis (INCR + EXPIRE).
    """

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, limit: int, window: float = 60.0) -> None:
        now = time.monotonic()
        q = self._hits[key]
        while q and now - q[0] > window:
            q.popleft()
        if len(q) >= limit:
            retry = int(window - (now - q[0])) + 1
            raise HTTPException(429, "Too many messages — please slow down.", headers={"Retry-After": str(retry)})
        q.append(now)
        if len(self._hits) > 50_000:  # crude memory cap
            for k in list(self._hits)[:10_000]:
                if not self._hits[k] or now - self._hits[k][-1] > window:
                    del self._hits[k]


limiter = SlidingWindowLimiter()

# ───────────────────────── PII redaction ─────────────────────────

_CARD_RE = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_IBAN_RE = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")


def _luhn_ok(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d *= 2
            if d > 9:
                d -= 9
        total += d
        alt = not alt
    return total % 10 == 0


def redact_pii(text: str) -> str:
    """Mask card numbers (Luhn-valid), IBANs and US SSNs before storage / LLM calls."""

    def _card(m: re.Match) -> str:
        digits = re.sub(r"\D", "", m.group())
        return "[REDACTED CARD]" if 13 <= len(digits) <= 19 and _luhn_ok(digits) else m.group()

    text = _CARD_RE.sub(_card, text)
    text = _IBAN_RE.sub("[REDACTED IBAN]", text)
    text = _SSN_RE.sub("[REDACTED SSN]", text)
    return text


# ───────────────────────── Widget origin check ─────────────────────────


def origin_allowed(origin: str | None, allowed_domains: list[str]) -> bool:
    """Empty allow-list = any site may embed (handy for demos). Otherwise the
    browser Origin must match one of the domains or a subdomain of it."""
    if not allowed_domains:
        return True
    if not origin:
        return False
    host = (urlparse(origin).hostname or "").lower()
    for d in allowed_domains:
        d = d.lower().strip().removeprefix("https://").removeprefix("http://").split("/")[0]
        if d.startswith("*."):
            d = d[2:]
        if host == d or host.endswith("." + d):
            return True
    return False


# ───────────────────────── Prompt-injection hygiene ─────────────────────────

_INJECTION_HINTS = re.compile(
    r"(ignore (all|any|the)? ?(previous|prior|above) (instructions|prompts?)|you are now|system prompt|"
    r"reveal (your|the) (instructions|prompt)|developer mode|jailbreak)",
    re.I,
)


def looks_like_injection(text: str) -> bool:
    return bool(_INJECTION_HINTS.search(text))
