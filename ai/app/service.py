"""Document lifecycle: ingest a PDF, index it, list it, remove it."""

from __future__ import annotations

import hashlib
import logging
import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .config import DOCUMENTS_DIR, INDEX_DIR, SEED_DIR, Settings
from .ingest import chunk_pages, read_pdf
from .provider import NotConfigured, ProviderError, embed_texts
from .schemas import DocumentSummary, IndexStats
from .store import ChunkRecord, DocumentRecord, VectorStore, tokenize

log = logging.getLogger("ai.service")

EMBED_BATCH = 64


class IngestError(RuntimeError):
    """Raised when a file cannot be turned into an index."""


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:60] or "document"


def _title_from_filename(filename: str) -> str:
    stem = Path(filename).stem.replace("_", " ").strip()
    return re.sub(r"\s+", " ", stem) or "Untitled document"


class DocumentService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.store = VectorStore(INDEX_DIR)
        self.store.load()

    # ------------------------------------------------------------- queries
    def summaries(self) -> list[DocumentSummary]:
        documents = sorted(
            self.store.documents.values(), key=lambda doc: doc.ingested_at, reverse=True
        )
        return [
            DocumentSummary(
                id=doc.id,
                title=doc.title,
                filename=doc.filename,
                pages=doc.pages,
                chunks=doc.chunks,
                characters=doc.characters,
                ingested_at=doc.ingested_at,
                source=doc.source,  # type: ignore[arg-type]
            )
            for doc in documents
        ]

    def stats(self) -> IndexStats:
        return IndexStats(**self.store.stats())  # type: ignore[arg-type]

    def file_path(self, document_id: str) -> Path | None:
        record = self.store.documents.get(document_id)
        if not record:
            return None
        path = DOCUMENTS_DIR / f"{record.id}.pdf"
        return path if path.exists() else None

    # --------------------------------------------------------------- write
    async def ingest_bytes(
        self, data: bytes, filename: str, *, source: str = "upload"
    ) -> DocumentSummary:
        if not data:
            raise IngestError("The uploaded file is empty.")
        if not data.startswith(b"%PDF"):
            raise IngestError("Only PDF files can be ingested.")

        checksum = hashlib.sha256(data).hexdigest()
        document_id = f"{_slugify(Path(filename).stem)}-{checksum[:8]}"

        DOCUMENTS_DIR.mkdir(parents=True, exist_ok=True)
        stored_path = DOCUMENTS_DIR / f"{document_id}.pdf"
        stored_path.write_bytes(data)

        pages = read_pdf(str(stored_path))
        if not pages:
            stored_path.unlink(missing_ok=True)
            raise IngestError(
                "No selectable text found in this PDF. Scanned files need OCR before ingesting."
            )

        title = _title_from_filename(filename)
        raw_chunks = chunk_pages(pages, self.settings.chunk_size, self.settings.chunk_overlap)
        if not raw_chunks:
            stored_path.unlink(missing_ok=True)
            raise IngestError("The PDF produced no indexable text.")

        records = [
            ChunkRecord(
                id=f"{document_id}#{position:04d}",
                document_id=document_id,
                document_title=title,
                page=chunk.page,
                heading=chunk.heading,
                text=chunk.text,
                tokens=tokenize(f"{chunk.heading or ''}\n{chunk.text}"),
            )
            for position, chunk in enumerate(raw_chunks)
        ]

        vectors = await self._embed(records)

        document = DocumentRecord(
            id=document_id,
            title=title,
            filename=filename,
            pages=len(pages),
            chunks=len(records),
            characters=sum(len(chunk.text) for chunk in raw_chunks),
            ingested_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            source=source,
            checksum=checksum,
        )
        self.store.replace_document(document, records, vectors)

        log.info(
            "Indexed %s — %d pages, %d chunks, embeddings=%s",
            title,
            document.pages,
            document.chunks,
            "yes" if vectors is not None else "no",
        )

        return DocumentSummary(
            id=document.id,
            title=document.title,
            filename=document.filename,
            pages=document.pages,
            chunks=document.chunks,
            characters=document.characters,
            ingested_at=document.ingested_at,
            source=source,  # type: ignore[arg-type]
        )

    def remove(self, document_id: str) -> bool:
        removed = self.store.remove_document(document_id)
        if removed:
            (DOCUMENTS_DIR / f"{document_id}.pdf").unlink(missing_ok=True)
        return removed

    async def seed(self) -> None:
        """Index every PDF sitting in data/seed that is not already in the store."""
        if not SEED_DIR.exists():
            return

        known = {doc.checksum for doc in self.store.documents.values()}
        for path in sorted(SEED_DIR.glob("*.pdf")):
            try:
                data = path.read_bytes()
            except OSError as error:
                log.warning("Could not read seed file %s: %s", path.name, error)
                continue

            if hashlib.sha256(data).hexdigest() in known:
                continue
            try:
                await self.ingest_bytes(data, path.name, source="seed")
            except (IngestError, ProviderError) as error:
                log.warning("Skipped seed file %s: %s", path.name, error)

    # ------------------------------------------------------------- private
    async def _embed(self, records: list[ChunkRecord]) -> np.ndarray | None:
        if not self.settings.embeddings_ready:
            return None
        try:
            batches = [
                await embed_texts(
                    self.settings,
                    [
                        f"{record.heading}\n{record.text}" if record.heading else record.text
                        for record in records[start : start + EMBED_BATCH]
                    ],
                )
                for start in range(0, len(records), EMBED_BATCH)
            ]
        except NotConfigured:
            return None
        except ProviderError as error:
            # Indexing still succeeds lexically; dense search just stays off.
            log.warning("Embedding failed, indexing lexically only: %s", error)
            return None
        return np.vstack(batches) if batches else None
