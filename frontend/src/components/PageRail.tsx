import { formatCount } from '../lib/format'

interface PageRailProps {
  /** Total pages in the indexed prospectus. */
  pageCount: number
  /** How many times each page has been cited across the conversation. */
  citedCounts: Map<number, number>
  /** Pages cited by the answer currently on screen. */
  activePages: Set<number>
  /** Page whose excerpt is highlighted in the source panel. */
  focusedPage: number | null
  onSelectPage(page: number): void
}

/**
 * The answer sheet.
 *
 * One cell per page of the prospectus, read top to bottom. Cells fill in as
 * answers cite them, so the rail is a running record of how much of the
 * document this conversation has actually covered.
 */
export function PageRail({
  pageCount,
  citedCounts,
  activePages,
  focusedPage,
  onSelectPage,
}: PageRailProps) {
  if (pageCount <= 0) {
    return (
      <nav className="rail" aria-label="Prospectus pages">
        <p className="rail__empty">No pages indexed yet</p>
      </nav>
    )
  }

  const pages = Array.from({ length: pageCount }, (_, index) => index + 1)
  const covered = citedCounts.size

  return (
    <nav className="rail" aria-label="Prospectus pages cited">
      <span className="rail__label">Pages</span>

      <ol className="rail__spine">
        {pages.map((page, index) => {
          const count = citedCounts.get(page) ?? 0
          const isActive = activePages.has(page)
          const classes = [
            'rail__cell',
            isActive ? 'rail__cell--active' : count > 0 ? 'rail__cell--seen' : '',
            focusedPage === page ? 'rail__cell--focused' : '',
          ]
            .filter(Boolean)
            .join(' ')

          const state = isActive
            ? 'cited by the latest answer'
            : count > 0
              ? `cited ${formatCount(count, 'time')}`
              : 'not cited yet'

          return (
            <li key={page}>
              <button
                type="button"
                className={classes}
                style={{ animationDelay: `${index * 22}ms` }}
                onClick={() => onSelectPage(page)}
                aria-label={`Page ${page}, ${state}`}
                title={`Page ${page} — ${state}`}
              >
                {page}
                {count > 1 && <span className="rail__count">{count}</span>}
              </button>
            </li>
          )
        })}
      </ol>

      <p className="rail__meta">
        {covered}/{pageCount}
        <br />
        used
      </p>
    </nav>
  )
}
