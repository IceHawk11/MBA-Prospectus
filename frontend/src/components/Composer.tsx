import { useCallback, useEffect, useRef, useState } from 'react'

import { ArrowUp, Stop } from './Icons'

interface ComposerProps {
  onSubmit(question: string): void
  onStop(): void
  busy: boolean
  disabled: boolean
  placeholder: string
}

const MAX_LENGTH = 2000

export function Composer({ onSubmit, onStop, busy, disabled, placeholder }: ComposerProps) {
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Grow with the question, up to the max height the stylesheet allows. An
  // empty field keeps no inline height at all, so the CSS min-height governs
  // and a stale measurement can never leave the composer stretched open.
  const resize = useCallback(() => {
    const input = inputRef.current
    if (!input) return
    input.style.height = 'auto'
    if (input.value) input.style.height = `${input.scrollHeight}px`
  }, [])

  useEffect(resize, [resize, value])

  // Web fonts land after first paint and change the line box, so measure again
  // once they are ready.
  useEffect(() => {
    let cancelled = false
    void document.fonts?.ready.then(() => {
      if (!cancelled) resize()
    })
    return () => {
      cancelled = true
    }
  }, [resize])

  useEffect(() => {
    if (!busy) inputRef.current?.focus()
  }, [busy])

  const submit = () => {
    const question = value.trim()
    if (!question || busy || disabled) return
    onSubmit(question)
    setValue('')
  }

  return (
    <div className="composer">
      <form
        className="composer__inner"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="composer__field">
          <label className="visually-hidden" htmlFor="composer-input">
            Ask a question about the prospectus
          </label>
          <textarea
            id="composer-input"
            ref={inputRef}
            className="composer__input"
            rows={1}
            value={value}
            maxLength={MAX_LENGTH}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                submit()
              }
            }}
          />

          {busy ? (
            <button type="button" className="composer__send" onClick={onStop} aria-label="Stop answering">
              <Stop />
            </button>
          ) : (
            <button
              type="submit"
              className="composer__send"
              disabled={!value.trim() || disabled}
              aria-label="Ask"
            >
              <ArrowUp />
            </button>
          )}
        </div>

        <div className="composer__hint">
          <span>
            <kbd>Enter</kbd> to ask · <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
          </span>
          {value.length > MAX_LENGTH - 200 && (
            <span>
              {value.length}/{MAX_LENGTH}
            </span>
          )}
        </div>
      </form>
    </div>
  )
}
