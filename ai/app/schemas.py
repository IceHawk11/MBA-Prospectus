"""Wire contracts shared with the Express backend."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Role = Literal["user", "assistant"]
AnswerStatus = Literal["answered", "retrieval_only", "no_match"]


class ChatTurn(BaseModel):
    role: Role
    content: str


class QueryRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)
    top_k: int | None = Field(default=None, ge=1, le=20)
    document_ids: list[str] | None = None


class Passage(BaseModel):
    id: str
    document_id: str
    document_title: str
    page: int
    heading: str | None = None
    text: str
    score: float
    lexical_score: float
    semantic_score: float | None = None


class Citation(BaseModel):
    marker: str
    passage_id: str
    document_id: str
    document_title: str
    page: int
    heading: str | None = None
    snippet: str


class Usage(BaseModel):
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None


class QueryResponse(BaseModel):
    status: AnswerStatus
    answer: str | None = None
    notice: str | None = None
    citations: list[Citation] = Field(default_factory=list)
    passages: list[Passage] = Field(default_factory=list)
    model: str | None = None
    retrieval_mode: Literal["hybrid", "lexical"] = "lexical"
    latency_ms: int = 0
    usage: Usage | None = None


class DocumentSummary(BaseModel):
    id: str
    title: str
    filename: str
    pages: int
    chunks: int
    characters: int
    ingested_at: str
    source: Literal["seed", "upload"] = "upload"


class IndexStats(BaseModel):
    documents: int
    chunks: int
    pages: int
    embedded_chunks: int
    updated_at: str | None = None


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    chat_ready: bool
    embeddings_ready: bool
    retrieval_mode: Literal["hybrid", "lexical"]
    model: str | None = None
    embedding_model: str | None = None
    missing_config: list[str] = Field(default_factory=list)
    index: IndexStats


class IngestResponse(BaseModel):
    document: DocumentSummary
    index: IndexStats


class ProviderCheck(BaseModel):
    """Result of an actual round-trip to the configured model provider.

    Unlike `HealthResponse.chat_ready`, which only checks that credentials are
    non-empty, this makes a real request and reports what happened — the
    distinction that mattered when this AI service's Azure deployment turned
    out to need a different token-limit field and a fixed temperature: both
    looked "configured" and neither actually worked until tested live.
    """

    configured: bool
    reachable: bool
    authorized: bool | None = None
    status_code: int | None = None
    latency_ms: int = 0
    error: str | None = None
    model: str | None = None
    api_base: str | None = None
