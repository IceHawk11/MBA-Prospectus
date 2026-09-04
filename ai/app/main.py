"""FastAPI surface for the prospectus RAG service."""

from __future__ import annotations

import json
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse

from . import provider, rag
from .config import Settings, ensure_dirs, get_settings
from .schemas import (
    DocumentSummary,
    HealthResponse,
    IngestResponse,
    ProviderCheck,
    QueryRequest,
    QueryResponse,
    Usage,
)
from .service import DocumentService, IngestError

logging.basicConfig(
    level=getattr(logging, get_settings().log_level.upper(), logging.INFO),
    format="%(asctime)s  %(levelname)-7s %(name)s  %(message)s",
    datefmt="%H:%M:%S",
)
log = logging.getLogger("ai")

MAX_UPLOAD_BYTES = 25 * 1024 * 1024

RETRIEVAL_ONLY_NOTICE = (
    "Answer generation is off because the model provider is not configured. "
    "Retrieval is live — the matching excerpts from the prospectus are below."
)
NO_MATCH_NOTICE = (
    "Nothing in the indexed prospectus matches that question. "
    "Try asking about the CAT pattern, percentiles, B-schools, or the CATapult variants."
)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    ensure_dirs()
    settings = get_settings()
    service = DocumentService(settings)
    app.state.service = service

    if settings.seed_on_startup:
        await service.seed()

    stats = service.stats()
    log.info(
        "Ready — %d document(s), %d chunk(s), retrieval=%s, generation=%s",
        stats.documents,
        stats.chunks,
        "hybrid" if service.store.has_vectors else "lexical",
        "on" if settings.chat_ready else "off (model not configured)",
    )
    yield


app = FastAPI(
    title="Prospectus RAG service",
    version="1.0.0",
    summary="Ingests PDF prospectuses and answers questions with page-level citations.",
    lifespan=lifespan,
)


def get_service(request: Request) -> DocumentService:
    return request.app.state.service


def verify_token(request: Request, settings: Settings = Depends(get_settings)) -> None:
    """Optional shared secret between the Express backend and this service."""
    expected = settings.ai_service_token.strip()
    if not expected:
        return
    supplied = request.headers.get("x-service-token", "")
    if supplied != expected:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid service token.")


# --------------------------------------------------------------------- health
@app.get("/health", response_model=HealthResponse)
def health(
    settings: Settings = Depends(get_settings),
    service: DocumentService = Depends(get_service),
) -> HealthResponse:
    stats = service.stats()
    return HealthResponse(
        status="ok" if settings.chat_ready and stats.chunks else "degraded",
        chat_ready=settings.chat_ready,
        embeddings_ready=settings.embeddings_ready,
        retrieval_mode="hybrid" if service.store.has_vectors else "lexical",
        model=settings.model_name.strip() or None,
        embedding_model=settings.embedding_model.strip() or None,
        missing_config=settings.missing_model_fields(),
        index=stats,
    )


@app.get("/health/live", response_model=ProviderCheck)
async def health_live(settings: Settings = Depends(get_settings)) -> ProviderCheck:
    """Actually call the configured model provider and report what happened.

    `/health` only checks that credentials are non-empty; this makes one
    lightweight, free request (a model listing, never a completion) so you
    know the base URL, key and deployment genuinely work right now rather
    than merely look configured.
    """
    return await provider.check_connection(settings)


# ------------------------------------------------------------------ documents
@app.get("/documents", response_model=list[DocumentSummary])
def list_documents(
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> list[DocumentSummary]:
    return service.summaries()


@app.post("/documents", response_model=IngestResponse, status_code=status.HTTP_201_CREATED)
async def ingest_document(
    file: UploadFile = File(...),
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> IngestResponse:
    data = await file.read()
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            f"That PDF is larger than {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )
    try:
        document = await service.ingest_bytes(data, file.filename or "document.pdf")
    except IngestError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(error)) from error
    return IngestResponse(document=document, index=service.stats())


@app.get("/documents/{document_id}/file")
def download_document(
    document_id: str,
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> FileResponse:
    path = service.file_path(document_id)
    if not path:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such document.")
    return FileResponse(path, media_type="application/pdf", filename=path.name)


@app.delete("/documents/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(
    document_id: str,
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> None:
    if not service.remove(document_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No such document.")


# ---------------------------------------------------------------------- query
async def _prepare(
    payload: QueryRequest, settings: Settings, service: DocumentService
) -> tuple[list, list, str]:
    passages, mode = await rag.retrieve(
        settings,
        service.store,
        payload.question,
        top_k=payload.top_k,
        document_ids=payload.document_ids,
    )
    return passages, rag.build_citations(passages), mode


@app.post("/query", response_model=QueryResponse)
async def query(
    payload: QueryRequest,
    settings: Settings = Depends(get_settings),
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> QueryResponse:
    started = time.perf_counter()
    passages, citations, mode = await _prepare(payload, settings, service)

    def elapsed() -> int:
        return int((time.perf_counter() - started) * 1000)

    if not passages:
        return QueryResponse(
            status="no_match", notice=NO_MATCH_NOTICE, retrieval_mode=mode, latency_ms=elapsed()
        )

    if not settings.chat_ready:
        return QueryResponse(
            status="retrieval_only",
            notice=RETRIEVAL_ONLY_NOTICE,
            citations=citations,
            passages=passages,
            retrieval_mode=mode,
            latency_ms=elapsed(),
        )

    messages = rag.build_messages(settings, payload.question, payload.history, passages)
    try:
        answer, usage = await provider.chat(settings, messages)
    except provider.NotConfigured:
        return QueryResponse(
            status="retrieval_only",
            notice=RETRIEVAL_ONLY_NOTICE,
            citations=citations,
            passages=passages,
            retrieval_mode=mode,
            latency_ms=elapsed(),
        )
    except provider.ProviderError as error:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(error)) from error

    return QueryResponse(
        status="answered",
        answer=answer,
        citations=rag.used_citations(answer, citations),
        passages=passages,
        model=settings.model_name.strip(),
        retrieval_mode=mode,
        latency_ms=elapsed(),
        usage=Usage(**{k: v for k, v in usage.items() if k in Usage.model_fields}),
    )


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/query/stream")
async def query_stream(
    payload: QueryRequest,
    settings: Settings = Depends(get_settings),
    service: DocumentService = Depends(get_service),
    _: None = Depends(verify_token),
) -> StreamingResponse:
    started = time.perf_counter()
    passages, citations, mode = await _prepare(payload, settings, service)

    async def events() -> AsyncIterator[str]:
        elapsed = lambda: int((time.perf_counter() - started) * 1000)  # noqa: E731

        yield _sse(
            "sources",
            {
                "retrieval_mode": mode,
                "passages": [p.model_dump() for p in passages],
                "citations": [c.model_dump() for c in citations],
            },
        )

        if not passages:
            yield _sse("done", {"status": "no_match", "notice": NO_MATCH_NOTICE, "latency_ms": elapsed()})
            return

        if not settings.chat_ready:
            yield _sse(
                "done",
                {
                    "status": "retrieval_only",
                    "notice": RETRIEVAL_ONLY_NOTICE,
                    "missing_config": settings.missing_model_fields(),
                    "latency_ms": elapsed(),
                },
            )
            return

        messages = rag.build_messages(settings, payload.question, payload.history, passages)
        collected: list[str] = []
        try:
            async for delta in provider.chat_stream(settings, messages):
                collected.append(delta)
                yield _sse("delta", {"text": delta})
        except provider.NotConfigured:
            yield _sse(
                "done",
                {"status": "retrieval_only", "notice": RETRIEVAL_ONLY_NOTICE, "latency_ms": elapsed()},
            )
            return
        except provider.ProviderError as error:
            yield _sse("error", {"message": str(error), "status_code": error.status_code})
            return

        answer = "".join(collected)
        yield _sse(
            "done",
            {
                "status": "answered",
                "answer": answer,
                "citations": [c.model_dump() for c in rag.used_citations(answer, citations)],
                "model": settings.model_name.strip(),
                "latency_ms": elapsed(),
            },
        )

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
