"""Text extraction from PDF, DOCX, TXT/MD and HTML."""
from __future__ import annotations

import io
import re

from bs4 import BeautifulSoup
from docx import Document as DocxDocument
from pypdf import PdfReader

SUPPORTED = {".pdf": "pdf", ".docx": "docx", ".txt": "txt", ".md": "md", ".html": "html", ".htm": "html"}


def _clean(text: str) -> str:
    text = text.replace("\x00", "")
    text = re.sub(r"-\n(\w)", r"\1", text)  # re-join hyphenated line breaks
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_pdf(data: bytes) -> list[tuple[int, str]]:
    reader = PdfReader(io.BytesIO(data))
    pages = []
    for i, p in enumerate(reader.pages, start=1):
        t = _clean(p.extract_text() or "")
        if t:
            pages.append((i, t))
    return pages


def extract_docx(data: bytes) -> str:
    doc = DocxDocument(io.BytesIO(data))
    parts: list[str] = []
    for p in doc.paragraphs:
        if p.text.strip():
            prefix = "## " if p.style is not None and p.style.name.lower().startswith("heading") else ""
            parts.append(prefix + p.text.strip())
    for table in doc.tables:
        for r in table.rows:
            cells = [c.text.strip() for c in r.cells]
            if any(cells):
                parts.append(" | ".join(cells))
    return _clean("\n\n".join(parts))


def extract_html(html: str) -> tuple[str, str]:
    """Return (title, main text) with nav/footer/scripts stripped."""
    soup = BeautifulSoup(html, "lxml")
    title = (soup.title.string or "").strip() if soup.title else ""
    for tag in soup(["script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg", "iframe"]):
        tag.decompose()
    for sel in ["[role=navigation]", ".cookie", "#cookie", ".newsletter", ".breadcrumb"]:
        for t in soup.select(sel):
            t.decompose()
    main = soup.find("main") or soup.find("article") or soup.body or soup
    lines: list[str] = []
    for el in main.find_all(["h1", "h2", "h3", "h4", "p", "li", "td", "th", "dt", "dd", "pre", "blockquote"]):
        txt = el.get_text(" ", strip=True)
        if not txt:
            continue
        if el.name in ("h1", "h2", "h3", "h4"):
            lines.append("\n## " + txt)
        elif el.name == "li":
            lines.append("- " + txt)
        else:
            lines.append(txt)
    text = "\n".join(lines) if lines else main.get_text("\n", strip=True)
    # de-duplicate identical consecutive lines (nested li/p)
    out, prev = [], None
    for ln in text.split("\n"):
        if ln != prev:
            out.append(ln)
        prev = ln
    return title, _clean("\n".join(out))


def extract_file(filename: str, data: bytes) -> tuple[str, list[tuple[int | None, str]]]:
    """Return (source_type, [(page, text), ...])."""
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    kind = SUPPORTED.get(ext)
    if kind is None:
        raise ValueError(f"Unsupported file type '{ext}'. Use PDF, DOCX, TXT, MD or HTML.")
    if kind == "pdf":
        pages = extract_pdf(data)
        if not pages:
            raise ValueError("No text found in PDF (scanned image PDFs need OCR first).")
        return kind, pages
    if kind == "docx":
        return kind, [(None, extract_docx(data))]
    text = data.decode("utf-8", errors="replace")
    if kind == "html":
        return kind, [(None, extract_html(text)[1])]
    return kind, [(None, _clean(text))]
