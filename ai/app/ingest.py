"""PDF -> pages -> page-aware chunks."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from pypdf import PdfReader

# Lines that look like a section title in the prospectus: short, mostly caps,
# no terminal punctuation. Used to give each chunk a human-readable heading.
_HEADING_RE = re.compile(r"^[A-Z0-9][A-Za-z0-9 &'’\-/(),.%+]{2,58}$")
_WS_RE = re.compile(r"[ \t\u00a0]+")
_BLANKS_RE = re.compile(r"\n{3,}")


@dataclass(slots=True)
class Page:
    number: int
    text: str
    heading: str | None


@dataclass(slots=True)
class Chunk:
    page: int
    heading: str | None
    text: str


def _normalise(raw: str, page_number: int) -> str:
    text = unicodedata.normalize("NFKC", raw or "")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u2029", "\n").replace("\ufb01", "fi").replace("\ufb02", "fl")

    lines: list[str] = []
    for line in text.split("\n"):
        cleaned = _WS_RE.sub(" ", line).strip()
        # Drop the printed folio; the page number travels as metadata instead.
        if cleaned == str(page_number):
            continue
        lines.append(cleaned)

    return _BLANKS_RE.sub("\n\n", "\n".join(lines)).strip()


def _guess_heading(text: str, page_number: int) -> str | None:
    """Best-effort section label for a page.

    Purely a reading aid in the sources panel — the page number is what the
    citation actually rests on, so a miss here costs nothing.
    """
    for line in text.split("\n")[:24]:
        candidate = line.strip(" .·•—-")

        if not 8 <= len(candidate) <= 48:
            continue
        # Anything numeric is a table cell, a figure or a marking rule, not a
        # section title — this prospectus is full of them.
        if any(character.isdigit() for character in candidate):
            continue
        if any(character in candidate for character in ":+%/(#&*"):
            continue
        if not candidate[0].isalpha():
            continue
        # Headings are phrases; lone words are stray cells.
        if len(candidate.split()) < 2:
            continue

        letters = [c for c in candidate if c.isalpha()]
        if len(letters) < 6:
            continue

        upper_ratio = sum(c.isupper() for c in letters) / len(letters)
        if upper_ratio > 0.7 or candidate.istitle():
            return candidate

    return None


def read_pdf(path: str) -> list[Page]:
    reader = PdfReader(path)
    pages: list[Page] = []
    for index, page in enumerate(reader.pages, start=1):
        try:
            raw = page.extract_text() or ""
        except Exception:  # a single unreadable page must not fail the ingest
            raw = ""
        text = _normalise(raw, index)
        if not text:
            continue
        pages.append(Page(number=index, text=text, heading=_guess_heading(text, index)))
    return pages


def _split_units(text: str) -> list[str]:
    """Split into paragraph/line units small enough to pack into chunks."""
    units: list[str] = []
    for block in text.split("\n"):
        block = block.strip()
        if not block:
            continue
        if len(block) <= 400:
            units.append(block)
            continue
        # Long prose block: fall back to sentence boundaries.
        for sentence in re.split(r"(?<=[.!?;])\s+", block):
            sentence = sentence.strip()
            if sentence:
                units.append(sentence)
    return units


def chunk_pages(pages: list[Page], chunk_size: int, overlap: int) -> list[Chunk]:
    """Pack each page's lines into overlapping chunks; never span two pages.

    Page boundaries are kept intact so every chunk carries an exact, verifiable
    page citation back to the printed prospectus.
    """
    overlap = max(0, min(overlap, chunk_size // 2))
    chunks: list[Chunk] = []

    for page in pages:
        units = _split_units(page.text)
        if not units:
            continue

        buffer: list[str] = []
        length = 0
        for unit in units:
            addition = len(unit) + 1
            if buffer and length + addition > chunk_size:
                chunks.append(Chunk(page.number, page.heading, "\n".join(buffer)))
                if overlap:
                    tail: list[str] = []
                    tail_len = 0
                    for previous in reversed(buffer):
                        if tail_len + len(previous) + 1 > overlap:
                            break
                        tail.insert(0, previous)
                        tail_len += len(previous) + 1
                    buffer, length = tail, tail_len
                else:
                    buffer, length = [], 0
            buffer.append(unit)
            length += addition

        if buffer:
            chunks.append(Chunk(page.number, page.heading, "\n".join(buffer)))

    return [c for c in chunks if len(c.text.strip()) >= 40]
