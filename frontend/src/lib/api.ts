import type {
  ApiErrorShape,
  ApiHealth,
  Citation,
  DocumentSummary,
  IndexStats,
  Passage,
  RetrievalMode,
} from '../types'

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '')

export class ApiError extends Error {
  readonly code: string
  readonly status: number
  readonly details?: unknown

  constructor(status: number, shape: ApiErrorShape) {
    super(shape.message)
    this.name = 'ApiError'
    this.status = status
    this.code = shape.code
    this.details = shape.details
  }

  get shape(): ApiErrorShape {
    return { code: this.code, message: this.message, details: this.details }
  }
}

const OFFLINE: ApiErrorShape = {
  code: 'API_UNREACHABLE',
  message: 'Could not reach the API. Start it with npm run dev in backend/.',
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { error?: ApiErrorShape }
    if (body.error?.message) return new ApiError(response.status, body.error)
  } catch {
    // Non-JSON error body; fall through to a generic message.
  }
  return new ApiError(response.status, {
    code: 'REQUEST_FAILED',
    message: `The request failed with HTTP ${response.status}.`,
  })
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BASE}${path}`, init)
  } catch {
    throw new ApiError(0, OFFLINE)
  }
  if (!response.ok) throw await toApiError(response)
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export const getHealth = () => request<ApiHealth>('/health')

export const getDocuments = () =>
  request<{ documents: DocumentSummary[] }>('/documents').then((body) => body.documents)

export function uploadDocument(file: File) {
  const form = new FormData()
  form.append('file', file)
  return request<{ document: DocumentSummary; index: IndexStats }>('/documents', {
    method: 'POST',
    body: form,
  })
}

export const deleteDocument = (id: string) =>
  request<void>(`/documents/${encodeURIComponent(id)}`, { method: 'DELETE' })

/* -------------------------------------------------------------- streaming */

export interface AskHandlers {
  onSources(payload: { passages: Passage[]; citations: Citation[]; retrievalMode: RetrievalMode }): void
  onDelta(text: string): void
  onDone(payload: {
    status: 'answered' | 'retrieval_only' | 'no_match'
    answer?: string
    notice?: string | null
    citations?: Citation[]
    model?: string | null
    latencyMs?: number
  }): void
  onError(error: ApiErrorShape): void
}

export interface AskInput {
  question: string
  history: { role: 'user' | 'assistant'; content: string }[]
  signal?: AbortSignal
}

interface SseEvent {
  event: string
  data: string
}

/** Splits an SSE byte stream into events, tolerating chunk boundaries. */
function* parseSse(buffer: string): Generator<SseEvent> {
  for (const block of buffer.split('\n\n')) {
    if (!block.trim()) continue
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (data.length) yield { event, data: data.join('\n') }
  }
}

export async function askStream(input: AskInput, handlers: AskHandlers): Promise<void> {
  let response: Response
  try {
    response = await fetch(`${BASE}/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ question: input.question, history: input.history }),
      signal: input.signal,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') return
    handlers.onError(OFFLINE)
    return
  }

  if (!response.ok) {
    handlers.onError((await toApiError(response)).shape)
    return
  }
  if (!response.body) {
    handlers.onError({ code: 'EMPTY_STREAM', message: 'The API returned an empty answer stream.' })
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break

      pending += decoder.decode(value, { stream: true })

      // Keep the trailing partial event in the buffer until its blank line lands.
      const boundary = pending.lastIndexOf('\n\n')
      if (boundary === -1) continue
      const complete = pending.slice(0, boundary + 2)
      pending = pending.slice(boundary + 2)

      for (const { event, data } of parseSse(complete)) {
        let payload: Record<string, unknown>
        try {
          payload = JSON.parse(data) as Record<string, unknown>
        } catch {
          continue
        }

        if (event === 'sources') {
          handlers.onSources({
            passages: (payload.passages ?? []) as Passage[],
            citations: (payload.citations ?? []) as Citation[],
            retrievalMode: (payload.retrieval_mode ?? 'lexical') as RetrievalMode,
          })
        } else if (event === 'delta') {
          handlers.onDelta(String(payload.text ?? ''))
        } else if (event === 'done') {
          handlers.onDone({
            status: payload.status as 'answered' | 'retrieval_only' | 'no_match',
            answer: payload.answer as string | undefined,
            notice: (payload.notice ?? null) as string | null,
            citations: payload.citations as Citation[] | undefined,
            model: (payload.model ?? null) as string | null,
            latencyMs: payload.latency_ms as number | undefined,
          })
        } else if (event === 'error') {
          handlers.onError({
            code: 'AI_SERVICE_ERROR',
            message: String(payload.message ?? 'The answer stream failed.'),
          })
        }
      }
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') {
      handlers.onError({ code: 'STREAM_FAILED', message: 'The answer stream was interrupted.' })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
