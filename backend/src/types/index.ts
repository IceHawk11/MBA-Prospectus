/** Shapes returned by the Python RAG service, re-exported to the browser as-is. */

export type AnswerStatus = 'answered' | 'retrieval_only' | 'no_match';
export type RetrievalMode = 'hybrid' | 'lexical';

export interface Passage {
  id: string;
  document_id: string;
  document_title: string;
  page: number;
  heading: string | null;
  text: string;
  score: number;
  lexical_score: number;
  semantic_score: number | null;
}

export interface Citation {
  marker: string;
  passage_id: string;
  document_id: string;
  document_title: string;
  page: number;
  heading: string | null;
  snippet: string;
}

export interface Usage {
  prompt_tokens: number | null;
  completion_tokens: number | null;
  total_tokens: number | null;
}

export interface QueryResponse {
  status: AnswerStatus;
  answer: string | null;
  notice: string | null;
  citations: Citation[];
  passages: Passage[];
  model: string | null;
  retrieval_mode: RetrievalMode;
  latency_ms: number;
  usage: Usage | null;
}

export interface DocumentSummary {
  id: string;
  title: string;
  filename: string;
  pages: number;
  chunks: number;
  characters: number;
  ingested_at: string;
  source: 'seed' | 'upload';
}

export interface IndexStats {
  documents: number;
  chunks: number;
  pages: number;
  embedded_chunks: number;
  updated_at: string | null;
}

export interface AiHealth {
  status: 'ok' | 'degraded';
  chat_ready: boolean;
  embeddings_ready: boolean;
  retrieval_mode: RetrievalMode;
  model: string | null;
  embedding_model: string | null;
  missing_config: string[];
  index: IndexStats;
}

export interface IngestResponse {
  document: DocumentSummary;
  index: IndexStats;
}

export interface ApiHealth {
  status: 'ok' | 'degraded';
  uptime_s: number;
  ai: {
    configured: boolean;
    reachable: boolean;
    url: string | null;
    error: string | null;
    detail: AiHealth | null;
  };
}

/** Result of the AI service actually calling its configured model provider. */
export interface ProviderCheck {
  configured: boolean;
  reachable: boolean;
  authorized: boolean | null;
  status_code: number | null;
  latency_ms: number;
  error: string | null;
  model: string | null;
  api_base: string | null;
}

/** The full chain, tested live: browser -> backend -> AI service -> model provider. */
export interface ApiHealthLive {
  status: 'ok' | 'degraded';
  backend: { status: 'ok'; uptime_s: number };
  ai: {
    configured: boolean;
    reachable: boolean;
    url: string | null;
    error: string | null;
  };
  provider: ProviderCheck | null;
}
