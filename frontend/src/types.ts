export type AnswerStatus = 'answered' | 'retrieval_only' | 'no_match'
export type RetrievalMode = 'hybrid' | 'lexical'

export interface Passage {
  id: string
  document_id: string
  document_title: string
  page: number
  heading: string | null
  text: string
  score: number
  lexical_score: number
  semantic_score: number | null
}

export interface Citation {
  marker: string
  passage_id: string
  document_id: string
  document_title: string
  page: number
  heading: string | null
  snippet: string
}

export interface DocumentSummary {
  id: string
  title: string
  filename: string
  pages: number
  chunks: number
  characters: number
  ingested_at: string
  source: 'seed' | 'upload'
}

export interface IndexStats {
  documents: number
  chunks: number
  pages: number
  embedded_chunks: number
  updated_at: string | null
}

export interface AiHealth {
  status: 'ok' | 'degraded'
  chat_ready: boolean
  embeddings_ready: boolean
  retrieval_mode: RetrievalMode
  model: string | null
  embedding_model: string | null
  missing_config: string[]
  index: IndexStats
}

export interface ApiHealth {
  status: 'ok' | 'degraded'
  uptime_s: number
  ai: {
    configured: boolean
    reachable: boolean
    url: string | null
    error: string | null
    detail: AiHealth | null
  }
}

export interface ApiErrorShape {
  code: string
  message: string
  details?: unknown
}

/** A single turn in the transcript. */
export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  status?: AnswerStatus
  notice?: string | null
  citations?: Citation[]
  passages?: Passage[]
  retrievalMode?: RetrievalMode
  model?: string | null
  latencyMs?: number
  error?: ApiErrorShape | null
  streaming?: boolean
}
