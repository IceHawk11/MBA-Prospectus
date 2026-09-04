import { useCallback, useRef, useState } from 'react'

import { askStream } from '../lib/api'
import { uid } from '../lib/format'
import type { Message } from '../types'

const HISTORY_TURNS = 8

export function useConversation() {
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const patch = useCallback((id: string, changes: Partial<Message>) => {
    setMessages((current) =>
      current.map((message) => (message.id === id ? { ...message, ...changes } : message)),
    )
  }, [])

  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setMessages((current) =>
      current.map((message) => (message.streaming ? { ...message, streaming: false } : message)),
    )
  }, [])

  const ask = useCallback(
    (question: string) => {
      const trimmed = question.trim()
      if (!trimmed || abortRef.current) return

      const controller = new AbortController()
      abortRef.current = controller
      setBusy(true)

      const answerId = uid('a')

      // Snapshot the transcript before this turn so the model sees only
      // completed exchanges as context.
      let history: { role: 'user' | 'assistant'; content: string }[] = []
      setMessages((current) => {
        history = current
          .filter((message) => message.content && !message.error)
          .slice(-HISTORY_TURNS)
          .map((message) => ({ role: message.role, content: message.content }))

        return [
          ...current,
          { id: uid('q'), role: 'user', content: trimmed },
          { id: answerId, role: 'assistant', content: '', streaming: true },
        ]
      })

      void askStream(
        { question: trimmed, history, signal: controller.signal },
        {
          onSources: ({ passages, citations, retrievalMode }) => {
            patch(answerId, { passages, citations, retrievalMode })
          },
          onDelta: (text) => {
            setMessages((current) =>
              current.map((message) =>
                message.id === answerId ? { ...message, content: message.content + text } : message,
              ),
            )
          },
          onDone: ({ status, answer, notice, citations, model, latencyMs }) => {
            setMessages((current) =>
              current.map((message) =>
                message.id === answerId
                  ? {
                      ...message,
                      content: message.content || answer || '',
                      status,
                      notice: notice ?? null,
                      citations: citations ?? message.citations,
                      model: model ?? null,
                      latencyMs: latencyMs ?? 0,
                      streaming: false,
                    }
                  : message,
              ),
            )
          },
          onError: (error) => {
            patch(answerId, { error, streaming: false })
          },
        },
      ).finally(() => {
        abortRef.current = null
        setBusy(false)
        patch(answerId, { streaming: false })
      })
    },
    [patch],
  )

  const reset = useCallback(() => {
    stop()
    setMessages([])
  }, [stop])

  return { messages, busy, ask, stop, reset }
}
