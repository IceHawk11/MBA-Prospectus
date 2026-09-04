import { useMemo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

import type { Citation } from '../types'

/* --------------------------------------------------------- citation plugin */

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

const MARKER = /\[(\d{1,2})\]/g
const SKIP = new Set(['code', 'pre'])

/**
 * Rewrites the model's `[1]` markers into span elements the renderer turns
 * into clickable chips. Runs on the parsed tree rather than the raw string so
 * bracket digits inside code fences are left alone.
 */
function rehypeCitations() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (!node.children) return
      if (node.tagName && SKIP.has(node.tagName)) return

      const next: HastNode[] = []
      for (const child of node.children) {
        if (child.type !== 'text' || !child.value) {
          walk(child)
          next.push(child)
          continue
        }

        MARKER.lastIndex = 0
        let cursor = 0
        let match: RegExpExecArray | null
        let replaced = false

        while ((match = MARKER.exec(child.value)) !== null) {
          replaced = true
          if (match.index > cursor) {
            next.push({ type: 'text', value: child.value.slice(cursor, match.index) })
          }
          next.push({
            type: 'element',
            tagName: 'span',
            properties: { 'data-cite': match[1] },
            children: [{ type: 'text', value: match[1]! }],
          })
          cursor = match.index + match[0].length
        }

        if (!replaced) {
          next.push(child)
          continue
        }
        if (cursor < child.value.length) {
          next.push({ type: 'text', value: child.value.slice(cursor) })
        }
      }

      node.children = next
    }

    walk(tree)
  }
}

/* ----------------------------------------------------------------- answer */

interface AnswerProps {
  text: string
  citations: Citation[]
  onCitationSelect(citation: Citation): void
}

export function Answer({ text, citations, onCitationSelect }: AnswerProps) {
  const byMarker = useMemo(
    () => new Map(citations.map((citation) => [citation.marker, citation])),
    [citations],
  )

  const components = useMemo<Components>(
    () => ({
      // Wide tables scroll inside their own container instead of the page.
      table: ({ children }) => (
        <div className="prose__table-scroll">
          <table>{children}</table>
        </div>
      ),
      a: ({ children, href }) => (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {children}
        </a>
      ),
      span: ({ children, ...props }) => {
        const marker = (props as Record<string, unknown>)['data-cite']
        if (typeof marker !== 'string') return <span {...props}>{children}</span>

        const citation = byMarker.get(marker)
        if (!citation) return <span className="cite">{marker}</span>

        return (
          <button
            type="button"
            className="cite"
            onClick={() => onCitationSelect(citation)}
            title={`Page ${citation.page} — ${citation.snippet.slice(0, 120)}…`}
            aria-label={`Show excerpt ${marker}, page ${citation.page}`}
          >
            {marker}
          </button>
        )
      },
    }),
    [byMarker, onCitationSelect],
  )

  return (
    <div className="prose">
      <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeCitations]} components={components}>
        {text}
      </Markdown>
    </div>
  )
}
