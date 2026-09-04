"""On-disk hybrid index (lexical BM25 + optional dense vectors)."""

from __future__ import annotations

import json
import math
import re
import threading
from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

_TOKEN_RE = re.compile(r"[a-z0-9]+(?:[.'+%/-][a-z0-9]+)*")

# Domain-aware aliases: aspirants ask in shorthand that never appears verbatim
# in the prospectus. Expanding at index *and* query time keeps BM25 useful
# before any embedding model is configured.
_SYNONYMS: dict[str, tuple[str, ...]] = {
    "cat": ("common", "admission", "test"),
    "iim": ("indian", "institute", "management"),
    "iims": ("iim", "indian", "institute", "management"),
    "mba": ("management", "pgp", "pgdm"),
    "lpa": ("lakh", "salary", "package", "annum"),
    "fee": ("fees", "cost", "price"),
    "fees": ("fee", "cost", "price"),
    "cost": ("fee", "fees"),
    "cutoff": ("percentile", "marks", "criteria"),
    "cutoffs": ("percentile", "marks", "criteria"),
    "percentile": ("percentiles", "marks"),
    "salary": ("package", "lpa", "placement"),
    "package": ("salary", "lpa"),
    "mock": ("mocks", "simcat", "simcats", "test"),
    "mocks": ("mock", "simcat", "simcats", "tests"),
    "simcat": ("mock", "simcats", "test"),
    "marking": ("marks", "scheme", "negative"),
    "syllabus": ("section", "sections", "topics"),
    "varc": ("verbal", "ability", "reading", "comprehension"),
    "dilr": ("data", "interpretation", "logical", "reasoning"),
    "qa": ("quantitative", "ability", "quant"),
    "quant": ("quantitative",),
    "gdpi": ("group", "discussion", "personal", "interview", "wat"),
    "admat": ("admats", "xat", "snap", "nmat", "cmat", "cet", "micat"),
    "admats": ("admat", "xat", "snap", "nmat", "cmat", "cet"),
    "bschool": ("school", "college", "institute"),
    "course": ("program", "programme", "variant", "catapult"),
    "batch": ("session", "sessions", "schedule"),
    "video": ("videos", "recorded", "hours"),
    "mentor": ("mentoring", "mentorship", "myplan"),
    "mentorship": ("mentor", "mentoring", "one-on-one"),
    "trial": ("free", "zero", "demo"),
    "eligibility": ("criteria", "requirement"),
    "duration": ("time", "mins", "minutes", "hours"),
    "topper": ("achievers", "100", "iler"),
    "toppers": ("achievers", "100", "ilers"),
}

_STOPWORDS = frozenset(
    """a an and are as at be by for from has have how i in is it its of on or that the to was what
    when where which who will with you your do does did can could should would about into over than
    there their they this these those we us our if not no yes any all more most much many me my"""
    .split()
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def tokenize(text: str, *, expand: bool = True) -> list[str]:
    tokens = _TOKEN_RE.findall(text.lower())
    kept = [t for t in tokens if t not in _STOPWORDS and len(t) > 1]
    if not expand:
        return kept
    expanded = list(kept)
    for token in kept:
        expanded.extend(_SYNONYMS.get(token, ()))
    return expanded


@dataclass(slots=True)
class ChunkRecord:
    id: str
    document_id: str
    document_title: str
    page: int
    heading: str | None
    text: str
    tokens: list[str] = field(default_factory=list)


@dataclass(slots=True)
class DocumentRecord:
    id: str
    title: str
    filename: str
    pages: int
    chunks: int
    characters: int
    ingested_at: str
    source: str = "upload"
    checksum: str = ""


class VectorStore:
    """Okapi BM25 over tokens, fused with cosine similarity when vectors exist.

    Both halves are optional at query time, so the store degrades cleanly to
    lexical-only search while no embedding model is configured.
    """

    K1 = 1.4
    B = 0.72

    def __init__(self, index_dir: Path) -> None:
        self._dir = index_dir
        self._meta_path = index_dir / "index.json"
        self._vectors_path = index_dir / "embeddings.npy"
        self._lock = threading.RLock()

        self.documents: dict[str, DocumentRecord] = {}
        self.chunks: list[ChunkRecord] = []
        self.vectors: np.ndarray | None = None
        self.updated_at: str | None = None

        self._df: Counter[str] = Counter()
        self._avg_len: float = 0.0

    # ------------------------------------------------------------------ io
    def load(self) -> None:
        with self._lock:
            if not self._meta_path.exists():
                return
            try:
                payload = json.loads(self._meta_path.read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError):
                return

            self.documents = {
                doc["id"]: DocumentRecord(**doc) for doc in payload.get("documents", [])
            }
            self.chunks = [ChunkRecord(**chunk) for chunk in payload.get("chunks", [])]
            self.updated_at = payload.get("updated_at")

            if self._vectors_path.exists():
                try:
                    vectors = np.load(self._vectors_path)
                    self.vectors = vectors if len(vectors) == len(self.chunks) else None
                except (ValueError, OSError):
                    self.vectors = None

            self._rebuild_lexical_stats()

    def save(self) -> None:
        with self._lock:
            self._dir.mkdir(parents=True, exist_ok=True)
            payload = {
                "version": 1,
                "updated_at": self.updated_at,
                "documents": [asdict(doc) for doc in self.documents.values()],
                "chunks": [asdict(chunk) for chunk in self.chunks],
            }
            tmp = self._meta_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._meta_path)

            if self.vectors is not None and len(self.vectors) == len(self.chunks):
                np.save(self._vectors_path, self.vectors)
            elif self._vectors_path.exists():
                self._vectors_path.unlink()

    # --------------------------------------------------------------- mutate
    def replace_document(
        self,
        document: DocumentRecord,
        chunks: list[ChunkRecord],
        vectors: np.ndarray | None,
    ) -> None:
        """Insert or replace a document, keeping chunks and vectors aligned."""
        with self._lock:
            self.remove_document(document.id, persist=False)

            existing = self.vectors
            dim = vectors.shape[1] if vectors is not None and vectors.size else None

            if existing is not None and dim is not None and existing.shape[1] != dim:
                # The embedding model changed underneath us: drop stale vectors
                # so the whole index stays in a single vector space.
                existing = None

            had_chunks = len(self.chunks) > 0
            self.chunks.extend(chunks)
            self.documents[document.id] = document

            if vectors is None:
                self.vectors = None
            elif existing is None:
                # Earlier chunks carry no vectors, so a partial matrix would be
                # misaligned. Only adopt these when they cover everything.
                self.vectors = None if had_chunks else vectors
            else:
                self.vectors = np.vstack([existing, vectors])

            self.updated_at = _now()
            self._rebuild_lexical_stats()
            self.save()

    def remove_document(self, document_id: str, *, persist: bool = True) -> bool:
        with self._lock:
            if document_id not in self.documents:
                return False

            aligned = self.vectors is not None and len(self.vectors) == len(self.chunks)
            keep = [i for i, c in enumerate(self.chunks) if c.document_id != document_id]

            if aligned:
                self.vectors = self.vectors[keep] if keep else None
            else:
                self.vectors = None

            self.chunks = [self.chunks[i] for i in keep]
            self.documents.pop(document_id, None)
            self.updated_at = _now()
            self._rebuild_lexical_stats()
            if persist:
                self.save()
            return True

    def clear(self) -> None:
        with self._lock:
            self.documents.clear()
            self.chunks.clear()
            self.vectors = None
            self.updated_at = _now()
            self._rebuild_lexical_stats()
            self.save()

    # ---------------------------------------------------------------- query
    def bm25(self, query: str, allowed: set[str] | None = None) -> list[tuple[int, float]]:
        with self._lock:
            if not self.chunks:
                return []
            terms = tokenize(query)
            if not terms:
                return []

            total = len(self.chunks)
            idf: dict[str, float] = {}
            for term in set(terms):
                df = self._df.get(term, 0)
                if df:
                    idf[term] = math.log(1 + (total - df + 0.5) / (df + 0.5))
            if not idf:
                return []

            query_counts = Counter(t for t in terms if t in idf)
            average = self._avg_len or 1.0
            scored: list[tuple[int, float]] = []

            for position, chunk in enumerate(self.chunks):
                if allowed is not None and chunk.document_id not in allowed:
                    continue
                counts = Counter(chunk.tokens)
                length = len(chunk.tokens) or 1
                score = 0.0
                for term, weight in query_counts.items():
                    tf = counts.get(term, 0)
                    if not tf:
                        continue
                    denominator = tf + self.K1 * (1 - self.B + self.B * length / average)
                    score += idf[term] * (tf * (self.K1 + 1) / denominator) * min(weight, 3)
                if score > 0:
                    scored.append((position, score))

            scored.sort(key=lambda pair: pair[1], reverse=True)
            return scored

    def dense(self, vector: np.ndarray, allowed: set[str] | None = None) -> list[tuple[int, float]]:
        with self._lock:
            if not self.has_vectors or self.vectors is None:
                return []

            norm = float(np.linalg.norm(vector)) or 1.0
            similarities = self.vectors @ (vector / norm)

            pairs = [
                (position, float(score))
                for position, score in enumerate(similarities)
                if allowed is None or self.chunks[position].document_id in allowed
            ]
            pairs.sort(key=lambda pair: pair[1], reverse=True)
            return pairs

    # ---------------------------------------------------------------- stats
    def stats(self) -> dict[str, object]:
        with self._lock:
            return {
                "documents": len(self.documents),
                "chunks": len(self.chunks),
                "pages": sum(doc.pages for doc in self.documents.values()),
                "embedded_chunks": len(self.vectors) if self.has_vectors else 0,
                "updated_at": self.updated_at,
            }

    @property
    def has_vectors(self) -> bool:
        return (
            self.vectors is not None
            and len(self.chunks) > 0
            and len(self.vectors) == len(self.chunks)
        )

    def _rebuild_lexical_stats(self) -> None:
        self._df = Counter()
        total_length = 0
        for chunk in self.chunks:
            total_length += len(chunk.tokens)
            for term in set(chunk.tokens):
                self._df[term] += 1
        self._avg_len = (total_length / len(self.chunks)) if self.chunks else 0.0
