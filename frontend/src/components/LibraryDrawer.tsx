import { useEffect, useRef, useState } from 'react'

import { ApiError, deleteDocument, uploadDocument } from '../lib/api'
import { formatDate } from '../lib/format'
import type { DocumentSummary } from '../types'
import { Close, Trash, Upload } from './Icons'

interface LibraryDrawerProps {
  documents: DocumentSummary[]
  loading: boolean
  error: string | null
  onClose(): void
  onChanged(): void
}

export function LibraryDrawer({
  documents,
  loading,
  error,
  onClose,
  onChanged,
}: LibraryDrawerProps) {
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const ingest = async (file: File) => {
    setBusy(true)
    setMessage({ tone: 'info', text: `Reading ${file.name}…` })
    try {
      const result = await uploadDocument(file)
      setMessage({
        tone: 'info',
        text: `Indexed ${result.document.pages} pages into ${result.document.chunks} excerpts.`,
      })
      onChanged()
    } catch (uploadError) {
      setMessage({
        tone: 'error',
        text: uploadError instanceof ApiError ? uploadError.message : 'The upload failed.',
      })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (document: DocumentSummary) => {
    setBusy(true)
    try {
      await deleteDocument(document.id)
      setMessage({ tone: 'info', text: `Removed ${document.title}.` })
      onChanged()
    } catch (deleteError) {
      setMessage({
        tone: 'error',
        text: deleteError instanceof ApiError ? deleteError.message : 'Could not remove it.',
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Indexed documents">
        <header className="drawer__head">
          <h2 className="drawer__title">Indexed documents</h2>
          <button type="button" className="btn btn--ghost" onClick={onClose} aria-label="Close">
            <Close />
          </button>
        </header>

        <div className="drawer__body">
          <div>
            <p className="field-label">Add a PDF</p>
            <button
              type="button"
              className={`dropzone${dragOver ? ' dropzone--over' : ''}${busy ? ' dropzone--busy' : ''}`}
              style={{ marginTop: '0.625rem' }}
              disabled={busy}
              onClick={() => fileRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault()
                setDragOver(true)
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault()
                setDragOver(false)
                const file = event.dataTransfer.files[0]
                if (file) void ingest(file)
              }}
            >
              <Upload size={18} />
              <span className="dropzone__title">Drop a PDF here, or choose a file</span>
              <span className="dropzone__hint">Text-based PDFs · up to 25 MB</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              className="visually-hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void ingest(file)
                event.target.value = ''
              }}
            />
          </div>

          {message && (
            <div className={`notice notice--${message.tone === 'error' ? 'error' : 'info'}`}>
              <span className="notice__tag">{message.tone === 'error' ? 'failed' : 'index'}</span>
              <div>{message.text}</div>
            </div>
          )}

          {error && (
            <div className="notice notice--error">
              <span className="notice__tag">error</span>
              <div>{error}</div>
            </div>
          )}

          <div>
            <p className="field-label">
              In the index {documents.length > 0 && `· ${documents.length}`}
            </p>

            {loading && documents.length === 0 ? (
              <p className="sources__empty-text" style={{ marginTop: '0.75rem' }}>
                Loading…
              </p>
            ) : documents.length === 0 ? (
              <p className="sources__empty-text" style={{ marginTop: '0.75rem' }}>
                Nothing indexed yet. Add a PDF above to make it answerable.
              </p>
            ) : (
              <ul className="doc-list" style={{ marginTop: '0.625rem' }}>
                {documents.map((document) => (
                  <li key={document.id} className="doc">
                    <div className="doc__main">
                      <p className="doc__title">
                        {document.title}
                        {document.source === 'seed' && <span className="doc__badge">seed</span>}
                      </p>
                      <p className="doc__meta">
                        {document.pages} pages · {document.chunks} excerpts ·{' '}
                        {formatDate(document.ingested_at)}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--danger"
                      disabled={busy}
                      onClick={() => void remove(document)}
                      aria-label={`Remove ${document.title}`}
                      title={`Remove ${document.title}`}
                    >
                      <Trash />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
