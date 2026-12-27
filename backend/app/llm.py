"""Provider-agnostic LLM + embedding calls (OpenAI or Anthropic Claude)."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from dataclasses import dataclass, field

import numpy as np
from anthropic import AsyncAnthropic
from openai import AsyncOpenAI

from .config import get_settings

_openai: AsyncOpenAI | None = None
_anthropic: AsyncAnthropic | None = None


def openai_client() -> AsyncOpenAI:
    global _openai
    if _openai is None:
        s = get_settings()
        if not s.openai_api_key:
            raise RuntimeError("OPENAI_API_KEY is not set (needed for embeddings and the OpenAI chat model)")
        _openai = AsyncOpenAI(
            api_key=s.openai_api_key,
            base_url=s.openai_base_url or None,
            timeout=s.llm_timeout_seconds,
            max_retries=3,
        )
    return _openai


def anthropic_client() -> AsyncAnthropic:
    global _anthropic
    if _anthropic is None:
        s = get_settings()
        if not s.anthropic_api_key:
            raise RuntimeError("ANTHROPIC_API_KEY is not set (LLM_PROVIDER=anthropic)")
        _anthropic = AsyncAnthropic(api_key=s.anthropic_api_key, timeout=s.llm_timeout_seconds, max_retries=3)
    return _anthropic


def model_name() -> str:
    s = get_settings()
    return s.anthropic_model if s.llm_provider == "anthropic" else s.openai_chat_model


@dataclass
class Usage:
    tokens_in: int = 0
    tokens_out: int = 0
    model: str = field(default_factory=model_name)


# ───────────────────────── Embeddings ─────────────────────────


def _fit_dims(v: np.ndarray, dims: int) -> np.ndarray:
    """Make a vector match the DB column size (vector(1536)).

    OpenAI's text-embedding-3-small is already 1536 and passes through untouched. Larger
    Matryoshka-trained models (e.g. Gemini's gemini-embedding-001, 3072) keep their meaning
    when truncated and re-normalised; smaller ones are zero-padded (cosine is unchanged).
    """
    if v.shape[0] == dims:
        return v
    v = v[:dims] if v.shape[0] > dims else np.pad(v, (0, dims - v.shape[0]))
    n = float(np.linalg.norm(v))
    return v / n if n else v


async def embed(texts: list[str]) -> tuple[list[np.ndarray], int]:
    """Embed texts in batches. Returns (vectors, total_tokens)."""
    s = get_settings()
    vectors: list[np.ndarray] = []
    total = 0
    for i in range(0, len(texts), 96):
        batch = [t.replace("\n", " ")[:24000] for t in texts[i : i + 96]]
        r = await openai_client().embeddings.create(model=s.embedding_model, input=batch)
        vectors.extend(_fit_dims(np.array(d.embedding, dtype=np.float32), s.embedding_dims) for d in r.data)
        total += r.usage.total_tokens if r.usage else 0
    return vectors, total


async def embed_one(text: str) -> tuple[np.ndarray, int]:
    v, t = await embed([text])
    return v[0], t


# ───────────────────────── Chat ─────────────────────────


async def stream_chat(system: str, messages: list[dict], usage: Usage, max_tokens: int | None = None) -> AsyncIterator[str]:
    """Yield text deltas. `usage` is filled in when the stream finishes."""
    s = get_settings()
    max_tokens = max_tokens or s.llm_max_output_tokens
    if s.llm_provider == "anthropic":
        async with anthropic_client().messages.stream(
            model=s.anthropic_model, max_tokens=max_tokens, system=system, messages=messages, temperature=0.2
        ) as stream:
            async for text in stream.text_stream:
                yield text
            final = await stream.get_final_message()
            usage.tokens_in, usage.tokens_out = final.usage.input_tokens, final.usage.output_tokens
        return

    stream = await openai_client().chat.completions.create(
        model=s.openai_chat_model,
        messages=[{"role": "system", "content": system}, *messages],
        max_tokens=max_tokens,
        temperature=0.2,
        stream=True,
        stream_options={"include_usage": True},
    )
    async for chunk in stream:
        if chunk.usage:
            usage.tokens_in, usage.tokens_out = chunk.usage.prompt_tokens, chunk.usage.completion_tokens
        if chunk.choices and chunk.choices[0].delta.content:
            yield chunk.choices[0].delta.content


async def complete(system: str, messages: list[dict], max_tokens: int = 200) -> tuple[str, Usage]:
    usage = Usage()
    parts = [t async for t in stream_chat(system, messages, usage, max_tokens)]
    return "".join(parts).strip(), usage


async def complete_with_timeout(system: str, messages: list[dict], max_tokens: int = 200, timeout: float = 8.0) -> str | None:
    try:
        text, _ = await asyncio.wait_for(complete(system, messages, max_tokens), timeout)
        return text
    except Exception:  # noqa: BLE001 — helper calls must never break the main chat
        return None
