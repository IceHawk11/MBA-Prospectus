# API

Express 5 + TypeScript. The only thing the browser talks to; it validates requests, handles
uploads, and proxies retrieval and generation to the AI service — including the answer stream,
byte for byte.

## Run

```bash
npm install && npm run dev
```

| Script      | Does                        |
| ----------- | --------------------------- |
| `dev`       | `tsx watch src/index.ts`    |
| `build`     | `tsc` into `dist/`          |
| `start`     | run the build               |
| `typecheck` | `tsc --noEmit`              |

## Configuration

`.env`, from `.env.example`:

| Variable           | Default                 | Notes                                       |
| ------------------ | ----------------------- | ------------------------------------------- |
| `PORT`             | `4000`                  |                                             |
| `HOST`             | `127.0.0.1`             |                                             |
| `CORS_ORIGIN`      | `http://localhost:5173` | Comma-separated                             |
| `AI_SERVICE_URL`   | *(empty)*               | Blank is valid — see below                  |
| `AI_SERVICE_TOKEN` | *(empty)*               | Sent as `x-service-token` when set          |
| `AI_TIMEOUT_MS`    | `120000`                |                                             |
| `MAX_UPLOAD_MB`    | `25`                    |                                             |

The environment is validated with zod at boot, so a bad value fails immediately with the field
name rather than surfacing as a confusing runtime error later.

## When `AI_SERVICE_URL` is empty

The API starts and stays up. `GET /api/health` always returns 200 and reports the situation in
the body, and every AI route returns:

```json
{
  "error": {
    "code": "AI_SERVICE_UNCONFIGURED",
    "message": "The AI service address is not set. Add AI_SERVICE_URL to backend/.env and restart the API.",
    "details": { "setting": "AI_SERVICE_URL", "file": "backend/.env" }
  }
}
```

The interface reads `code` and renders setup guidance instead of a generic failure.

## Health routes

| Method | Route              | Tests                                                              |
| ------ | ------------------ | ------------------------------------------------------------------- |
| `GET`  | `/api/health`      | Backend liveness + whether the AI service is configured/reachable, using the AI service's cheap `/health` |
| `GET`  | `/api/health/live`  | The whole chain, live: backend → AI service → model provider, using the AI service's `/health/live` |

Both always return 200 — read `status` and the nested fields, not the HTTP status code, since a
missing or unreachable AI service is a normal, renderable state here, not a server error.

`/api/health/live` is the one to reach for when you want to know the model connection actually
works right now, not just that the three env vars are non-empty:

```bash
curl http://127.0.0.1:4000/api/health/live
```

```json
{
  "status": "ok",
  "backend": { "status": "ok", "uptime_s": 42 },
  "ai": { "configured": true, "reachable": true, "url": "http://127.0.0.1:8000", "error": null },
  "provider": {
    "configured": true, "reachable": true, "authorized": true,
    "status_code": 200, "latency_ms": 431, "error": null,
    "model": "gpt-5.6-luna", "api_base": "https://your-resource.services.ai.azure.com/openai/v1"
  }
}
```

It costs one lightweight, free request from the AI service to the provider (a model listing,
never a completion), so it's safe to call on demand — a "test connection" button, a smoke test in
CI, or just checking by hand after editing `ai/.env`.

## Errors

Every failure comes back as `{ error: { code, message, details? } }`. Codes: `BAD_REQUEST`,
`NOT_FOUND`, `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_MEDIA_TYPE`, `UNPROCESSABLE`,
`AI_SERVICE_UNCONFIGURED`, `AI_SERVICE_UNREACHABLE`, `AI_SERVICE_ERROR`, `INTERNAL`.

## Layout

```
src/
  config/env.ts          zod-validated environment
  lib/aiClient.ts        typed client for the AI service; maps failures to AppError
  lib/errors.ts          AppError and asyncHandler
  lib/logger.ts          levelled logger
  middleware/            404 and the error serialiser
  routes/                health, documents, chat
  types/                 shapes shared with the browser
  app.ts, index.ts       wiring and lifecycle
```

`POST /api/chat/stream` pipes the AI service's SSE through untouched and aborts the upstream
generation if the browser disconnects.
