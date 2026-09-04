import { useCallback, useEffect, useState } from 'react'

import { ApiError, getDocuments, getHealth } from '../lib/api'
import type { ApiHealth, DocumentSummary } from '../types'

/** Index status plus the document list, refreshed together after any change. */
export function useWorkspace() {
  const [health, setHealth] = useState<ApiHealth | null>(null)
  const [documents, setDocuments] = useState<DocumentSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const nextHealth = await getHealth()
      setHealth(nextHealth)

      if (nextHealth.ai.reachable) {
        setDocuments(await getDocuments())
        setError(null)
      } else {
        setDocuments([])
        setError(nextHealth.ai.error)
      }
    } catch (caught) {
      setHealth(null)
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the API.')
    } finally {
      setLoading(false)
    }
  }, [])

  /** Re-read status on demand; shows the loading state, unlike the first load. */
  const refresh = useCallback(async () => {
    setLoading(true)
    await load()
  }, [load])

  // `loading` already starts true, so the first pass has nothing to set up front.
  // Reading the API on mount is the external-system synchronisation this rule
  // carves out; every setState inside `load` happens after an await.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    void load()
  }, [load])

  return { health, documents, loading, error, refresh }
}
