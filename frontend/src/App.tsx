import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Composer } from './components/Composer'
import { Library, Panel, Refresh } from './components/Icons'
import { LibraryDrawer } from './components/LibraryDrawer'
import { Opening } from './components/Opening'
import { PageRail } from './components/PageRail'
import { SourcePanel } from './components/SourcePanel'
import { Turn } from './components/Turn'
import { useConversation } from './hooks/useConversation'
import { useWorkspace } from './hooks/useWorkspace'
import type { ApiHealth, Citation, Message } from './types'

const WIDE_QUERY = '(width > 960px)'

function statusOf(health: ApiHealth | null) {
  if (!health) return { tone: 'down', label: 'API offline' } as const
  if (!health.ai.configured) return { tone: 'down', label: 'AI service not set' } as const
  if (!health.ai.reachable) return { tone: 'down', label: 'AI service unreachable' } as const
  if (!health.ai.detail?.chat_ready) return { tone: 'partial', label: 'Retrieval only' } as const
  return { tone: 'live', label: `Ready · ${health.ai.detail.retrieval_mode}` } as const
}

/** The one-line banner that names exactly what still needs filling in. */
function SetupBanner({ health }: { health: ApiHealth | null }) {
  if (!health) return null

  if (!health.ai.configured) {
    return (
      <div className="setup">
        <span className="setup__tag">Setup</span>
        <p className="setup__body">
          <strong>The AI service address is empty.</strong> Set{' '}
          <span className="setup__keys">
            <code className="setup__key">AI_SERVICE_URL</code>
          </span>{' '}
          in <code className="setup__key">backend/.env</code> and restart the API.
        </p>
      </div>
    )
  }

  const missing = health.ai.detail?.missing_config ?? []
  if (!health.ai.reachable || missing.length === 0) return null

  return (
    <div className="setup">
      <span className="setup__tag">Setup</span>
      <p className="setup__body">
        <strong>Retrieval is live; answer generation is off.</strong> Fill in
        <span className="setup__keys">
          {missing.map((key) => (
            <code key={key} className="setup__key">
              {key}
            </code>
          ))}
        </span>{' '}
        in <code className="setup__key">ai/.env</code> and restart the AI service.
      </p>
    </div>
  )
}

export default function App() {
  const { health, documents, loading, error, refresh } = useWorkspace()
  const { messages, busy, ask, stop } = useConversation()

  const [libraryOpen, setLibraryOpen] = useState(false)
  const [highlightedId, setHighlightedId] = useState<string | null>(null)
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_QUERY).matches)
  const [sourcesOpen, setSourcesOpen] = useState(false)

  const transcriptRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const media = window.matchMedia(WIDE_QUERY)
    const onChange = (event: MediaQueryListEvent) => setWide(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  /* ------------------------------------------------------------ derived */

  const pairs = useMemo(() => {
    const rows: { question: Message; answer: Message | undefined }[] = []
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index]!
      if (message.role !== 'user') continue
      const next = messages[index + 1]
      rows.push({ question: message, answer: next?.role === 'assistant' ? next : undefined })
    }
    return rows
  }, [messages])

  const latestAnswer = useMemo(
    () => [...messages].reverse().find((message) => message.role === 'assistant'),
    [messages],
  )

  const latestQuestion = useMemo(
    () => [...messages].reverse().find((message) => message.role === 'user'),
    [messages],
  )

  const passages = useMemo(() => latestAnswer?.passages ?? [], [latestAnswer])

  /** Every page the conversation has cited, and how often. */
  const citedCounts = useMemo(() => {
    const counts = new Map<number, number>()
    for (const message of messages) {
      if (message.role !== 'assistant') continue
      const cited = message.citations?.length
        ? message.citations.map((citation) => citation.page)
        : (message.passages ?? []).map((passage) => passage.page)
      for (const page of new Set(cited)) counts.set(page, (counts.get(page) ?? 0) + 1)
    }
    return counts
  }, [messages])

  const activePages = useMemo(() => {
    const cited = latestAnswer?.citations?.length
      ? latestAnswer.citations.map((citation) => citation.page)
      : (latestAnswer?.passages ?? []).map((passage) => passage.page)
    return new Set(cited)
  }, [latestAnswer])

  const focusedPage = useMemo(() => {
    if (!highlightedId) return null
    return passages.find((passage) => passage.id === highlightedId)?.page ?? null
  }, [highlightedId, passages])

  /* ------------------------------------------------------------ actions */

  const revealSources = useCallback(() => {
    if (!wide) setSourcesOpen(true)
  }, [wide])

  const selectCitation = useCallback(
    (citation: Citation) => {
      setHighlightedId(citation.passage_id)
      revealSources()
    },
    [revealSources],
  )

  const selectPage = useCallback(
    (page: number) => {
      const match = passages.find((passage) => passage.page === page)
      if (!match) return
      setHighlightedId(match.id)
      revealSources()
    },
    [passages, revealSources],
  )

  const submit = useCallback(
    (question: string) => {
      setHighlightedId(null)
      ask(question)
    },
    [ask],
  )

  // Follow the answer as it streams, but only while the reader is near the end.
  useEffect(() => {
    const element = transcriptRef.current
    if (!element) return
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight
    if (distance < 220) element.scrollTo({ top: element.scrollHeight })
  }, [messages])

  const status = statusOf(health)
  const apiDown = Boolean(health && !health.ai.configured) || (!health && !loading)
  const pageCount = health?.ai.detail?.index.pages ?? 0

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__mark">
          <span className="topbar__glyph" aria-hidden="true">
            P
          </span>
          <div>
            <p className="topbar__title">Ask the Prospectus</p>
            <p className="topbar__subtitle">IMS · CAT 2026/27</p>
          </div>
        </div>

        <span className="topbar__spacer" />

        <div className="topbar__actions">
          <span className={`pill pill--${status.tone}`} title={health?.ai.error ?? undefined}>
            <span className="pill__dot" />
            {status.label}
          </span>

          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label="Refresh index status"
            title="Refresh index status"
          >
            <Refresh />
          </button>

          <button type="button" className="btn" onClick={() => setLibraryOpen(true)}>
            <Library />
            <span className="btn__label">Documents</span>
          </button>

          {!wide && (
            <button
              type="button"
              className="btn"
              onClick={() => setSourcesOpen(true)}
              aria-label="Show sources"
            >
              <Panel />
              {passages.length > 0 && passages.length}
            </button>
          )}
        </div>
      </header>

      <SetupBanner health={health} />

      <div className="workspace">
        <PageRail
          pageCount={pageCount}
          citedCounts={citedCounts}
          activePages={activePages}
          focusedPage={focusedPage}
          onSelectPage={selectPage}
        />

        <main className="conversation">
          <div className="transcript" ref={transcriptRef}>
            {pairs.length === 0 ? (
              <Opening health={health} onAsk={submit} disabled={busy || apiDown} />
            ) : (
              <div className="transcript__inner">
                {pairs.map(({ question, answer }) => (
                  <Turn
                    key={question.id}
                    question={question}
                    answer={answer}
                    onCitationSelect={selectCitation}
                    onPageSelect={selectPage}
                  />
                ))}
              </div>
            )}
          </div>

          <Composer
            onSubmit={submit}
            onStop={stop}
            busy={busy}
            disabled={apiDown}
            placeholder={
              apiDown
                ? 'Connect the AI service to start asking'
                : 'Ask about the CAT pattern, percentiles, B-schools or the CATapult variants…'
            }
          />
        </main>

        {(wide || sourcesOpen) && (
          <SourcePanel
            passages={passages}
            question={latestQuestion?.content ?? ''}
            highlightedId={highlightedId}
            onDismissHighlight={() => setHighlightedId(null)}
            open={wide || sourcesOpen}
            dismissible={!wide}
            onClose={() => setSourcesOpen(false)}
            retrievalLabel={latestAnswer?.retrievalMode === 'hybrid' ? 'hybrid' : 'keyword'}
          />
        )}
      </div>

      {libraryOpen && (
        <LibraryDrawer
          documents={documents}
          loading={loading}
          error={error}
          onClose={() => setLibraryOpen(false)}
          onChanged={() => void refresh()}
        />
      )}
    </div>
  )
}
