import { formatLatency, formatPageRanges } from '../lib/format'
import type { Citation, Message } from '../types'
import { Answer } from './Answer'

interface TurnProps {
  question: Message
  answer: Message | undefined
  onCitationSelect(citation: Citation): void
  onPageSelect(page: number): void
}

const RETRIEVAL_LABEL: Record<string, string> = {
  hybrid: 'hybrid search',
  lexical: 'keyword search',
}

function Notice({
  tone,
  tag,
  title,
  children,
}: {
  tone: 'info' | 'warn' | 'error'
  tag: string
  title?: string
  children: React.ReactNode
}) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <span className="notice__tag">{tag}</span>
      <div>
        {title && (
          <>
            <span className="notice__title">{title}</span>{' '}
          </>
        )}
        {children}
      </div>
    </div>
  )
}

function ErrorNotice({ code, message }: { code: string; message: string }) {
  if (code === 'AI_SERVICE_UNCONFIGURED') {
    return (
      <Notice tone="warn" tag="setup" title="The AI service is not connected.">
        Set <code>AI_SERVICE_URL</code> in <code>backend/.env</code> to the address of the RAG
        service, then restart the API.
      </Notice>
    )
  }

  if (code === 'AI_SERVICE_UNREACHABLE' || code === 'API_UNREACHABLE') {
    return (
      <Notice tone="error" tag="offline" title="Nothing answered.">
        {message}
      </Notice>
    )
  }

  return (
    <Notice tone="error" tag="error">
      {message}
    </Notice>
  )
}

export function Turn({ question, answer, onCitationSelect, onPageSelect }: TurnProps) {
  const pages = answer?.citations?.length
    ? answer.citations.map((citation) => citation.page)
    : (answer?.passages ?? []).map((passage) => passage.page)

  const uniquePages = [...new Set(pages)].sort((a, b) => a - b)
  const hasBody = Boolean(answer?.content)

  return (
    <article className="turn" id={`turn-${question.id}`}>
      <div className="question">
        <p className="question__label">Question</p>
        <h2 className="question__text">{question.content}</h2>
      </div>

      {answer && (
        <div className="answer">
          <p className="answer__label">
            Prospectus
            {answer.streaming && <span className="visually-hidden">, answering</span>}
          </p>

          <div className="answer__body">
            {hasBody && (
              <>
                <Answer
                  text={answer.content}
                  citations={answer.citations ?? []}
                  onCitationSelect={onCitationSelect}
                />
                {answer.streaming && <span className="caret" aria-hidden="true" />}
              </>
            )}

            {!hasBody && answer.streaming && !answer.error && (
              <div className="working" aria-label="Searching the prospectus">
                <span className="working__cell" />
                <span className="working__cell" />
                <span className="working__cell" />
              </div>
            )}

            {answer.error && <ErrorNotice code={answer.error.code} message={answer.error.message} />}

            {!answer.error && answer.status === 'retrieval_only' && (
              <Notice tone="info" tag="sources only" title="No written answer yet.">
                A model has not been configured, so generation is off. The matching excerpts are in
                the sources panel — they are the real thing, straight from the prospectus.
              </Notice>
            )}

            {!answer.error && answer.status === 'no_match' && (
              <Notice tone="warn" tag="no match">
                {answer.notice ?? 'Nothing in the prospectus matches that question.'}
              </Notice>
            )}
          </div>

          {!answer.streaming && !answer.error && uniquePages.length > 0 && (
            <footer className="answer__meta">
              <span className="answer__meta-item">
                <span>Pages</span>
                <span className="answer__pages">
                  {uniquePages.map((page) => (
                    <button
                      key={page}
                      type="button"
                      className="page-tag"
                      onClick={() => onPageSelect(page)}
                    >
                      {page}
                    </button>
                  ))}
                </span>
              </span>

              {answer.passages && (
                <span className="answer__meta-item">
                  {answer.passages.length} excerpt{answer.passages.length === 1 ? '' : 's'}
                </span>
              )}

              {answer.retrievalMode && (
                <span className="answer__meta-item">{RETRIEVAL_LABEL[answer.retrievalMode]}</span>
              )}

              {typeof answer.latencyMs === 'number' && answer.latencyMs > 0 && (
                <span className="answer__meta-item">{formatLatency(answer.latencyMs)}</span>
              )}

              {answer.model && <span className="answer__meta-item">{answer.model}</span>}
            </footer>
          )}
        </div>
      )}

      <span className="visually-hidden">
        {uniquePages.length ? `Cited pages ${formatPageRanges(uniquePages)}.` : ''}
      </span>
    </article>
  )
}
