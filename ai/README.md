# AI service

FastAPI service that ingests PDFs, indexes them, retrieves passages and — once a model is
configured — writes grounded answers with page citations.

## Install and run

```bash
python -m venv .venv && ./.venv/Scripts/python.exe -m pip install -r requirements.txt
```

```bash
./.venv/Scripts/python.exe -m uvicorn app.main:app --port 8000 --reload
```

On macOS/Linux use `.venv/bin/python`.

## Retrieval-only mode

With `MODEL_API_BASE`, `MODEL_API_KEY` and `MODEL_NAME` blank the service still ingests, indexes,
searches and cites. `/query` returns `status: "retrieval_only"` with the passages and a notice
instead of an answer. This is a supported state, not a failure — the interface renders it as such.

Setting `EMBEDDING_MODEL` adds dense vectors on the next ingest and flips retrieval from
`lexical` to `hybrid`.

## Layout

```
app/
  config.py     settings from .env; blank credentials are valid
  ingest.py     PDF -> normalised pages -> page-bounded chunks
  store.py      BM25 + optional dense vectors, persisted to data/index/
  provider.py   OpenAI-compatible chat and embeddings client
  rag.py        rank fusion, prompt construction, citation bookkeeping
  service.py    document lifecycle and seeding
  main.py       HTTP surface
data/
  seed/         PDFs indexed automatically on first start
  documents/    uploaded PDFs (generated)
  index/        the persisted index (generated)
```

## Routes

| Method   | Route                 | Notes                                    |
| -------- | --------------------- | ---------------------------------------- |
| `GET`    | `/health`             | Index stats and what's configured — cheap, no outbound call |
| `GET`    | `/health/live`        | Actually calls the model provider (a free model-listing request, never a completion) and reports whether it's reachable and authorized right now |
| `GET`    | `/documents`          | Indexed documents                        |
| `POST`   | `/documents`          | Ingest a PDF (`file`, max 25 MB)         |
| `GET`    | `/documents/{id}/file`| The stored PDF                           |
| `DELETE` | `/documents/{id}`     | Remove a document                        |
| `POST`   | `/query`              | Ask; returns the whole answer            |
| `POST`   | `/query/stream`       | Ask; streams `sources`/`delta`/`done` SSE|

Set `AI_SERVICE_TOKEN` to require an `x-service-token` header on everything but `/health` and
`/health/live`; the backend sends it automatically when its own `AI_SERVICE_TOKEN` matches.

### `/health` vs `/health/live`

`/health` only checks that credentials are non-empty — that was true throughout the debugging
session where this service's Azure deployment turned out to reject `max_tokens` and any
non-default `temperature`, and both looked "configured" the whole time. `/health/live` makes a
real request instead, so it catches exactly that kind of problem:

```bash
curl http://127.0.0.1:8000/health/live
```

```json
{
  "configured": true,
  "reachable": true,
  "authorized": true,
  "status_code": 200,
  "latency_ms": 431,
  "error": null,
  "model": "gpt-5.6-luna",
  "api_base": "https://your-resource.services.ai.azure.com/openai/v1"
}
```

`authorized: false` means the key was rejected (401/403); `reachable: false` means the request
never got a response at all (DNS, TLS, timeout). It costs one lightweight GET to the provider's
model-listing endpoint — never a completion — so it's safe to poll.

## Notes

- The index is a JSON file plus a `.npy` matrix. It suits a handful of documents, which is the
  brief. Swap `store.py` for a real vector database if the corpus grows.
- Scanned PDFs with no text layer are rejected with a clear message rather than indexed empty.
- Chunks never span two pages, which is what makes every citation exactly checkable.
