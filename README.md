# Ask the Prospectus

A retrieval-augmented question answering interface over the **IMS CAT e-Prospectus (Jan 2026
edition)**. Ask a question in plain language; get an answer that carries the page it came from,
with the retrieved excerpts shown alongside so the answer can be checked against the print.

```
frontend/   Vite + React 19 + TypeScript   → the interface            (port 5173)
backend/    Express 5 + TypeScript         → the API the browser talks to (port 4000)
ai/         FastAPI + Python               → ingestion, index, retrieval, generation (port 8000)
```

The prospectus ships in `ai/data/seed/` and is indexed automatically the first time the AI
service starts.

---

## Run it

Three terminals, in this order.

**1 — AI service**

```bash
cd ai && python -m venv .venv && ./.venv/Scripts/python.exe -m pip install -r requirements.txt
```

```bash
cd ai && ./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8000 --reload
```

On macOS/Linux the interpreter is `.venv/bin/python` instead.

**2 — API**

```bash
cd backend && npm install && npm run dev
```

**3 — Interface**

```bash
cd frontend && npm install && npm run dev
```

Then open http://localhost:5173.

Or, from the repository root, after installing each package once:

```bash
npm install && npm run dev
```

---

## Configuration

Each service has its own `.env`, created by copying its `.env.example`.

### `ai/.env` — the model provider (left blank on purpose)

```ini
MODEL_API_BASE=          # e.g. https://api.openai.com/v1
MODEL_API_KEY=
MODEL_NAME=              # the chat model
EMBEDDING_MODEL=         # optional; enables hybrid search
```

**These are intentionally empty.** With them blank the service runs in **retrieval-only mode**:
the PDF is still ingested, indexed, searched and cited — only the written answer is withheld.
The interface says so plainly and still shows the matching excerpts.

Fill them in with any OpenAI-compatible endpoint and restart the AI service. The status pill in
the top bar flips to `Ready`, and if `EMBEDDING_MODEL` is set, re-ingesting the document upgrades
retrieval from keyword to hybrid.

### `backend/.env` — where the AI service lives

```ini
AI_SERVICE_URL=http://127.0.0.1:8000
```

`.env.example` ships this empty. The local `.env` points at the local AI service so the stack runs
out of the box; change it when the AI service is deployed elsewhere. Left empty, the API stays up
and every AI route answers `503` with a machine-readable reason the interface renders as setup
guidance rather than an error.

---

## How it works

**Ingestion.** `pypdf` extracts text page by page. Pages are packed into ~750-character
overlapping chunks that never cross a page boundary, so every chunk carries an exact page number
back to the printed document.

**Retrieval.** Okapi BM25 over expanded tokens (aspirants type "cutoff", the prospectus prints
"percentile") fused with dense cosine similarity by reciprocal rank fusion, plus a small
exact-term bonus. Either half works alone, which is what makes retrieval-only mode useful rather
than broken.

**Generation.** The top excerpts are numbered and passed to the model under a prompt that forbids
outside knowledge and requires `[n]` markers. Answers stream over SSE from the AI service through
the API to the browser. Markers that survive into the answer become the citations.

**The interface.** The conversation runs on ink, like the CAT computer-based test console; the
document always speaks on paper. The left rail is an answer sheet — one cell per page — that
fills in as answers cite pages, so you can see at a glance how much of the prospectus a
conversation has actually drawn on. Clicking a citation, a page tag or a rail cell links all three
together.

---

## API

All routes are under `/api` on the backend.

| Method   | Route                 | Purpose                                            |
| -------- | --------------------- | -------------------------------------------------- |
| `GET`    | `/health`             | Always 200; cheap — checks config presence, not the live connection |
| `GET`    | `/health/live`        | Always 200; actually calls the model provider through the whole chain (backend → AI service → provider) and reports whether it's reachable and authorized |
| `GET`    | `/documents`          | Indexed documents                                   |
| `POST`   | `/documents`          | Ingest a PDF (`multipart/form-data`, field `file`)  |
| `DELETE` | `/documents/:id`      | Remove a document and its chunks                    |
| `GET`    | `/documents/:id/file` | The stored PDF                                      |
| `POST`   | `/chat`               | Ask, and wait for the whole answer                  |
| `POST`   | `/chat/stream`        | Ask, and stream the answer as SSE                   |

---

## Build

```bash
cd backend && npm run build && npm start
```

```bash
cd frontend && npm run build && npm run preview
```
