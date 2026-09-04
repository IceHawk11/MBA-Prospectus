import { Fragment, useEffect, useMemo, useRef, type ReactNode } from 'react'

import { formatPageRanges } from '../lib/format'
import type { Passage } from '../types'
import { Close } from './Icons'

const NOISE = new Set([
  'what',
  'which',
  'when',
  'where',
  'how',
  'the',
  'and',
  'for',
  'are',
  'does',
  'did',
  'you',
  'your',
  'get',
  'from',
  'with',
  'that',
  'this',
  'into',
  'about',
  'their',
  'they',
  'have',
  'has',
  'can',
  'its',
])

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Marks the asker's own terms in the excerpt, like a highlighter on print. */
function highlight(text: string, terms: string[]): ReactNode {
  if (!terms.length) return text

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi')
  const parts = text.split(pattern)

  return parts.map((part, index) =>
    index % 2 === 1 ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>,
  )
}

interface SourcePanelProps {
  passages: Passage[]
  question: string
  highlightedId: string | null
  onDismissHighlight(): void
  /** Mobile/tablet only: the panel is a drawer there. */
  open: boolean
  /** Whether the panel can be closed — false when it is a permanent column. */
  dismissible: boolean
  onClose(): void
  retrievalLabel: string
}

export function SourcePanel({
  passages,
  question,
  highlightedId,
  onDismissHighlight,
  open,
  dismissible,
  onClose,
  retrievalLabel,
}: SourcePanelProps) {
  const listRef = useRef<HTMLDivElement>(null)

  const terms = useMemo(() => {
    const found = question
      .toLowerCase()
      .match(/[a-z0-9%]{3,}/g)
      ?.filter((token) => !NOISE.has(token))
    return [...new Set(found ?? [])].slice(0, 12)
  }, [question])

  const pages = useMemo(
    () => formatPageRanges(passages.map((passage) => passage.page)),
    [passages],
  )

  // Bring a citation the reader clicked into view.
  useEffect(() => {
    if (!highlightedId) return
    const target = listRef.current?.querySelector(`[data-passage="${CSS.escape(highlightedId)}"]`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const timer = window.setTimeout(onDismissHighlight, 2400)
    return () => window.clearTimeout(timer)
  }, [highlightedId, onDismissHighlight])

  return (
    <aside className={`sources${open ? '' : ' sources--hidden'}`} aria-label="Source excerpts">
      <header className="sources__head">
        <h2 className="sources__title">Sources</h2>
        {passages.length > 0 && (
          <span className="sources__count">
            {passages.length} · p{pages}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {passages.length > 0 && <span className="sources__count">{retrievalLabel}</span>}
        {dismissible && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            aria-label="Close sources"
          >
            <Close />
          </button>
        )}
      </header>

      <div className="sources__list" ref={listRef}>
        {passages.length === 0 ? (
          <div className="sources__empty">
            <p className="sources__empty-title">Nothing retrieved yet</p>
            <p className="sources__empty-text">
              Ask a question and the excerpts behind the answer appear here, each with its page
              number and how strongly it matched.
            </p>
          </div>
        ) : (
          passages.map((passage, index) => {
            const match = Math.round(passage.score * 100)
            return (
              <article
                key={passage.id}
                data-passage={passage.id}
                className={`excerpt${highlightedId === passage.id ? ' excerpt--highlighted' : ''}`}
              >
                <header className="excerpt__head">
                  <span className="excerpt__marker">{index + 1}</span>
                  <span className="excerpt__page">p.{passage.page}</span>
                  <span className="excerpt__heading">
                    {passage.heading ?? passage.document_title}
                  </span>
                  <span
                    className="match"
                    title={`Match strength ${match} of 100${
                      passage.semantic_score === null ? ' (keyword search)' : ''
                    }`}
                  >
                    <span className="match__bar">
                      <span className="match__fill" style={{ width: `${match}%` }} />
                    </span>
                    <span className="match__value">{match}</span>
                  </span>
                </header>
                <div className="excerpt__body">{highlight(passage.text, terms)}</div>
              </article>
            )
          })
        )}
      </div>
    </aside>
  )
}
