import type { ApiHealth } from '../types'

/** Starter questions, labelled with the prospectus section each one lands in. */
const STARTERS = [
  {
    topic: 'Know the CAT',
    question: 'What is the CAT paper pattern and marking scheme?',
  },
  {
    topic: 'Selection process',
    question: 'How do the IIMs weight academics, diversity and work experience?',
  },
  {
    topic: 'Dream B-schools',
    question: 'Which B-schools accept CAT, and what are their average packages?',
  },
  {
    topic: 'Program features',
    question: 'How do CATapult Classroom, Live Online and Self-Learning differ?',
  },
] as const

interface OpeningProps {
  health: ApiHealth | null
  onAsk(question: string): void
  disabled: boolean
}

export function Opening({ health, onAsk, disabled }: OpeningProps) {
  const index = health?.ai.detail?.index
  const documents = index?.documents ?? 0
  const title = documents === 1 ? 'the prospectus' : `${documents} documents`

  return (
    <section className="opening">
      <p className="opening__eyebrow">IMS Learning Resources · CAT 2026/27</p>

      <h1 className="opening__headline">
        Every answer carries <em>the page</em> it came from.
      </h1>

      <p className="opening__lede">
        Ask anything about the CAT e-Prospectus — the paper pattern, percentile grid, B-school
        table, program variants — and the matching excerpts are pulled from {title} and shown
        alongside, so you can check the answer against the print.
      </p>

      <dl className="ledger" aria-label="Index status">
        <div className="ledger__item">
          <dd className="ledger__value">{index?.pages ?? '—'}</dd>
          <dt className="ledger__key">Pages indexed</dt>
        </div>
        <div className="ledger__item">
          <dd className="ledger__value">{index?.chunks ?? '—'}</dd>
          <dt className="ledger__key">Excerpts</dt>
        </div>
        <div className="ledger__item">
          <dd className="ledger__value">
            {health?.ai.detail?.retrieval_mode === 'hybrid' ? 'Hybrid' : 'Keyword'}
          </dd>
          <dt className="ledger__key">Retrieval</dt>
        </div>
        <div className="ledger__item">
          <dd
            className={`ledger__value${health?.ai.detail?.chat_ready ? '' : ' ledger__value--muted'}`}
          >
            {health?.ai.detail?.chat_ready ? 'On' : 'Off'}
          </dd>
          <dt className="ledger__key">Generation</dt>
        </div>
      </dl>

      <div className="starters">
        <p className="starters__label">Start here</p>
        <ul className="starters__grid">
          {STARTERS.map((starter) => (
            <li key={starter.question}>
              <button
                type="button"
                className="starter"
                onClick={() => onAsk(starter.question)}
                disabled={disabled}
              >
                <span className="starter__topic">{starter.topic}</span>
                <span className="starter__text">{starter.question}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
