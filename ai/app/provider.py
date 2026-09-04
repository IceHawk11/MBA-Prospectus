"""Thin client for an OpenAI-compatible chat + embeddings API.

Every entry point checks configuration first and raises ``NotConfigured`` when
credentials are blank, so the rest of the service can offer retrieval without
ever pretending a model is present.
"""

from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx
import numpy as np

from .config import Settings
from .schemas import ProviderCheck

# Health checks must never spend real money or tokens, so this hits the
# provider's model-listing endpoint rather than requesting a completion. Every
# OpenAI-compatible surface — including Azure AI Foundry's /openai/v1 one —
# exposes it, and a response of any kind (even a 404) proves the base URL,
# TLS and DNS all work; a 401/403 specifically proves the key does not.
_CONNECTION_CHECK_TIMEOUT = 10.0


class NotConfigured(RuntimeError):
    """Raised when the model provider has not been supplied yet."""

    def __init__(self, missing: list[str]) -> None:
        self.missing = missing
        super().__init__("Model provider is not configured: " + ", ".join(missing))


class ProviderError(RuntimeError):
    """Raised when the provider is configured but the call failed."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        self.status_code = status_code
        super().__init__(message)


def _headers(settings: Settings) -> dict[str, str]:
    key = settings.model_api_key.strip()
    headers = {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }
    if settings.is_azure:
        # Azure AI Foundry's OpenAI-compatible surface accepts either header;
        # sending both avoids guessing which one this resource expects.
        headers["api-key"] = key
    return headers


def _url(settings: Settings, path: str) -> str:
    url = f"{settings.api_base}{path}"
    version = settings.azure_api_version.strip()
    # The newer /openai/v1 surface is version-less by design and rejects an
    # api-version query param outright ("API version not supported"). Only
    # the older /openai/deployments/{id} surface needs one.
    if settings.is_azure and version and "/openai/v1" not in settings.api_base:
        url += f"?api-version={version}"
    return url


# Reasoning-family models (o1/o3, gpt-5.x, ...) diverge from the classic
# chat-completions shape: they reject `max_tokens` for `max_completion_tokens`,
# and reject any `temperature` other than the default. Plain OpenAI-compatible
# servers (vLLM, Ollama, LM Studio, ...) want the opposite. Rather than guess
# from a model-name pattern that will inevitably go stale, send the common
# shape first and adapt, per (endpoint, model), the moment the provider says
# which one it wants — then remember it for the rest of the process.
_TOKEN_PARAM_CACHE: dict[str, str] = {}
_OMIT_TEMPERATURE: set[str] = set()


def _quirk_key(settings: Settings) -> str:
    return f"{settings.api_base}|{settings.model_name.strip()}"


def _adapt_for_error(settings: Settings, message: str) -> bool:
    """Inspect a provider error and remember any request-shape quirk it reveals.

    Returns True when the payload was adjusted and the request is worth
    retrying once more; False when this error is not one we know how to work
    around, so the caller should surface it instead of retrying forever.
    """
    lowered = message.lower()
    key = _quirk_key(settings)
    adapted = False

    if "max_completion_tokens" in lowered and "max_tokens" in lowered:
        if _TOKEN_PARAM_CACHE.get(key) != "max_completion_tokens":
            _TOKEN_PARAM_CACHE[key] = "max_completion_tokens"
            adapted = True

    if "temperature" in lowered and "default" in lowered and key not in _OMIT_TEMPERATURE:
        _OMIT_TEMPERATURE.add(key)
        adapted = True

    return adapted


def _describe_failure(response: httpx.Response) -> str:
    try:
        payload = response.json()
        message = payload.get("error", {}).get("message") or payload.get("message")
        if message:
            return str(message)
    except (json.JSONDecodeError, ValueError):
        pass
    return response.text[:300] or f"Provider returned HTTP {response.status_code}."


async def embed_texts(settings: Settings, texts: list[str]) -> np.ndarray:
    """Embed and L2-normalise texts so cosine similarity is a dot product."""
    if not settings.embeddings_ready:
        missing = settings.missing_model_fields()
        if not settings.embedding_model.strip():
            missing.append("EMBEDDING_MODEL")
        raise NotConfigured(sorted(set(missing)))
    if not texts:
        return np.zeros((0, 0), dtype=np.float32)

    payload: dict[str, Any] = {"model": settings.embedding_model.strip(), "input": texts}
    if settings.embedding_dimensions:
        payload["dimensions"] = settings.embedding_dimensions

    async with httpx.AsyncClient(timeout=settings.request_timeout) as client:
        response = await client.post(
            _url(settings, "/embeddings"), headers=_headers(settings), json=payload
        )
        if response.status_code >= 400:
            raise ProviderError(_describe_failure(response), response.status_code)
        data = response.json().get("data", [])

    if len(data) != len(texts):
        raise ProviderError("Provider returned a different number of embeddings than inputs.")

    ordered = sorted(data, key=lambda item: item.get("index", 0))
    matrix = np.asarray([item["embedding"] for item in ordered], dtype=np.float32)
    norms = np.linalg.norm(matrix, axis=1, keepdims=True)
    return matrix / np.where(norms == 0, 1.0, norms)


async def embed_query(settings: Settings, text: str) -> np.ndarray:
    return (await embed_texts(settings, [text]))[0]


_MAX_ADAPT_ATTEMPTS = 4  # one initial try plus one retry per known quirk


def _chat_payload(settings: Settings, messages: list[dict[str, str]], stream: bool) -> dict[str, Any]:
    key = _quirk_key(settings)
    token_param = _TOKEN_PARAM_CACHE.get(key, "max_tokens")
    payload: dict[str, Any] = {
        "model": settings.model_name.strip(),
        "messages": messages,
        token_param: settings.max_output_tokens,
        "stream": stream,
    }
    if key not in _OMIT_TEMPERATURE:
        payload["temperature"] = settings.temperature
    return payload


async def chat(settings: Settings, messages: list[dict[str, str]]) -> tuple[str, dict[str, Any]]:
    if not settings.chat_ready:
        raise NotConfigured(settings.missing_model_fields())

    async with httpx.AsyncClient(timeout=settings.request_timeout) as client:
        for attempt in range(_MAX_ADAPT_ATTEMPTS):
            response = await client.post(
                _url(settings, "/chat/completions"),
                headers=_headers(settings),
                json=_chat_payload(settings, messages, stream=False),
            )
            if response.status_code < 400:
                break
            message = _describe_failure(response)
            if attempt < _MAX_ADAPT_ATTEMPTS - 1 and _adapt_for_error(settings, message):
                continue
            raise ProviderError(message, response.status_code)
        body = response.json()

    choices = body.get("choices") or []
    if not choices:
        raise ProviderError("Provider returned no choices.")
    content = (choices[0].get("message") or {}).get("content") or ""
    return content, body.get("usage") or {}


async def chat_stream(
    settings: Settings, messages: list[dict[str, str]]
) -> AsyncIterator[str]:
    """Yield answer deltas from the provider's SSE stream."""
    if not settings.chat_ready:
        raise NotConfigured(settings.missing_model_fields())

    async with httpx.AsyncClient(timeout=settings.request_timeout) as client:
        for attempt in range(_MAX_ADAPT_ATTEMPTS):
            async with client.stream(
                "POST",
                _url(settings, "/chat/completions"),
                headers=_headers(settings),
                json=_chat_payload(settings, messages, stream=True),
            ) as response:
                if response.status_code >= 400:
                    await response.aread()
                    message = _describe_failure(response)
                    if attempt < _MAX_ADAPT_ATTEMPTS - 1 and _adapt_for_error(settings, message):
                        continue
                    raise ProviderError(message, response.status_code)

                async for line in response.aiter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if not data or data == "[DONE]":
                        if data == "[DONE]":
                            return
                        continue
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    for choice in chunk.get("choices", []):
                        delta = (choice.get("delta") or {}).get("content")
                        if delta:
                            yield delta
                return


async def check_connection(settings: Settings) -> ProviderCheck:
    """Actually reach the configured provider and report what happened.

    `HealthResponse.chat_ready` only asks "are the three strings non-empty?".
    This asks the provider directly, at the cost of one lightweight GET —
    no completion is requested, so this is free to poll.
    """
    if not settings.chat_ready:
        return ProviderCheck(configured=False, reachable=False)

    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=_CONNECTION_CHECK_TIMEOUT) as client:
            response = await client.get(_url(settings, "/models"), headers=_headers(settings))
    except httpx.TimeoutException:
        return ProviderCheck(
            configured=True,
            reachable=False,
            latency_ms=int((time.perf_counter() - started) * 1000),
            error=f"Timed out after {_CONNECTION_CHECK_TIMEOUT:.0f}s waiting for {settings.api_base}.",
            model=settings.model_name,
            api_base=settings.api_base,
        )
    except httpx.HTTPError as error:
        return ProviderCheck(
            configured=True,
            reachable=False,
            latency_ms=int((time.perf_counter() - started) * 1000),
            error=str(error),
            model=settings.model_name,
            api_base=settings.api_base,
        )

    latency_ms = int((time.perf_counter() - started) * 1000)
    authorized = response.status_code not in (401, 403)

    return ProviderCheck(
        configured=True,
        reachable=True,
        authorized=authorized,
        status_code=response.status_code,
        latency_ms=latency_ms,
        error=None if response.status_code < 400 else _describe_failure(response),
        model=settings.model_name,
        api_base=settings.api_base,
    )
