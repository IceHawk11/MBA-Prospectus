"""Retrieval, prompt construction and grounded answering."""

from __future__ import annotations

import re

from .config import Settings
from .provider import NotConfigured, embed_query
from .schemas import Citation, ChatTurn, Passage
from .store import ChunkRecord, VectorStore, tokenize

# Reciprocal-rank-fusion constant. 60 is the value from the original RRF paper
# and behaves well when one of the two rankings is missing entirely.
RRF_K = 60

# Exact-term bonus, expressed as a fraction of one rank-1 RRF contribution so
# it can break ties without ever outweighing the rankings themselves.
EXACT_TERM_BOOST = 0.4 / (RRF_K + 1)

# Floor for the displayed relevance so a genuine match never reads as zero.
SCORE_FLOOR = 0.15

SYSTEM_PROMPT = """\
You are the reading assistant for the IMS CAT e-Prospectus. You answer only \
from the numbered excerpts supplied with each question.

Rules:
1. Ground every factual claim in the excerpts. Never add outside knowledge \
about IMS, the CAT, fees, cut-offs, dates or B-schools.
2. Cite with square-bracket markers that match the excerpt numbers, like [1] \
or [2][4]. Put the marker at the end of the sentence it supports.
3. If the excerpts do not cover the question, say so plainly in one sentence \
and name what the prospectus does cover nearby. Do not guess.
4. Numbers, percentiles, marks, salaries, fees and counts must be copied \
exactly as printed. Keep Indian formatting (for example 15,00,000 and INR 30.2 LPA).
5. Prefer a short lead sentence, then a tight markdown list or table when the \
excerpt is tabular. Keep it under 200 words unless a comparison needs more.
6. Write in plain, direct English for an MBA aspirant. No sales language and \
no invented enthusiasm.\
"""


def _rank_map(ranked: list[tuple[int, float]], limit: int) -> dict[int, int]:
    return {position: rank for rank, (position, _) in enumerate(ranked[:limit], start=1)}


def _keyword_overlap(question: str, chunk: ChunkRecord) -> float:
    terms = set(tokenize(question, expand=False))
    if not terms:
        return 0.0
    return len(terms & set(chunk.tokens)) / len(terms)


async def retrieve(
    settings: Settings,
    store: VectorStore,
    question: str,
    *,
    top_k: int | None = None,
    document_ids: list[str] | None = None,
) -> tuple[list[Passage], str]:
    """Fuse BM25 and (when available) dense results with reciprocal rank fusion."""
    limit = top_k or settings.top_k
    allowed = set(document_ids) if document_ids else None

    lexical = store.bm25(question, allowed)
    semantic: list[tuple[int, float]] = []
    mode = "lexical"

    if store.has_vectors and settings.embeddings_ready:
        try:
            semantic = store.dense(await embed_query(settings, question), allowed)
            mode = "hybrid"
        except NotConfigured:
            semantic = []
        except Exception:
            # A provider hiccup must not take retrieval down with it.
            semantic = []

    if not lexical and not semantic:
        return [], mode

    lexical_ranks = _rank_map(lexical, settings.candidate_k)
    semantic_ranks = _rank_map(semantic, settings.candidate_k)
    lexical_scores = dict(lexical)
    semantic_scores = dict(semantic)

    fused: dict[int, float] = {}
    for ranks, weight in ((lexical_ranks, 1.0), (semantic_ranks, 1.0 if semantic else 0.0)):
        for position, rank in ranks.items():
            fused[position] = fused.get(position, 0.0) + weight / (RRF_K + rank)

    # Nudge chunks that literally contain the asker's words up; the prospectus
    # is dense with numbers, and exact term hits matter there.
    for position in list(fused):
        fused[position] += EXACT_TERM_BOOST * _keyword_overlap(question, store.chunks[position])

    order = sorted(fused.items(), key=lambda pair: pair[1], reverse=True)[: settings.candidate_k]
    if not order:
        return [], mode

    best = order[0][1]
    worst = order[-1][1]
    # RRF scores sit in a narrow band, so rescale the candidate window before
    # showing it: a raw ratio would read as 0.99 for everything.
    span = (best - worst) or best or 1.0

    passages: list[Passage] = []
    seen_pages: dict[int, int] = {}

    for position, score in order:
        if len(passages) >= limit:
            break
        if best and score / best < settings.min_score:
            continue
        normalised = SCORE_FLOOR + (1 - SCORE_FLOOR) * ((score - worst) / span)
        chunk = store.chunks[position]
        # Allow at most two excerpts from the same page so answers spread out.
        if seen_pages.get(chunk.page, 0) >= 2:
            continue
        seen_pages[chunk.page] = seen_pages.get(chunk.page, 0) + 1

        passages.append(
            Passage(
                id=chunk.id,
                document_id=chunk.document_id,
                document_title=chunk.document_title,
                page=chunk.page,
                heading=chunk.heading,
                text=chunk.text,
                score=round(normalised, 4),
                lexical_score=round(float(lexical_scores.get(position, 0.0)), 4),
                semantic_score=(
                    round(float(semantic_scores[position]), 4)
                    if position in semantic_scores
                    else None
                ),
            )
        )

    return passages, mode


def _snippet(text: str, limit: int = 240) -> str:
    flattened = " ".join(text.split())
    if len(flattened) <= limit:
        return flattened
    return flattened[:limit].rsplit(" ", 1)[0] + "…"


def build_citations(passages: list[Passage]) -> list[Citation]:
    return [
        Citation(
            marker=str(index),
            passage_id=passage.id,
            document_id=passage.document_id,
            document_title=passage.document_title,
            page=passage.page,
            heading=passage.heading,
            snippet=_snippet(passage.text),
        )
        for index, passage in enumerate(passages, start=1)
    ]


def build_messages(
    settings: Settings,
    question: str,
    history: list[ChatTurn],
    passages: list[Passage],
) -> list[dict[str, str]]:
    blocks: list[str] = []
    budget = settings.max_context_chars

    for index, passage in enumerate(passages, start=1):
        label = f"[{index}] {passage.document_title} — page {passage.page}"
        if passage.heading:
            label += f" — {passage.heading}"
        block = f"{label}\n{passage.text}"
        if budget - len(block) < 0:
            break
        budget -= len(block)
        blocks.append(block)

    context = "\n\n---\n\n".join(blocks) if blocks else "(no matching excerpts)"

    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    # Carry a short tail of the conversation so follow-ups resolve pronouns.
    for turn in history[-6:]:
        messages.append({"role": turn.role, "content": turn.content})
    messages.append(
        {
            "role": "user",
            "content": f"Excerpts from the prospectus:\n\n{context}\n\nQuestion: {question}",
        }
    )
    return messages


_MARKER_RE = re.compile(r"\[(\d{1,2})\]")


def used_citations(answer: str, citations: list[Citation]) -> list[Citation]:
    """Keep the citations the answer actually referenced, in first-use order."""
    order = [m for m in _MARKER_RE.findall(answer)]
    if not order:
        return citations

    by_marker = {citation.marker: citation for citation in citations}
    used: list[Citation] = []
    for marker in order:
        citation = by_marker.get(marker)
        if citation and citation not in used:
            used.append(citation)
    return used or citations
