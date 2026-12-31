import { useCallback, useEffect, useState } from 'react'
import { fetchModels, type ModelEntry } from '@/lib/chat/providers/model-catalog'
import type { ProviderInfo } from '@/lib/chat/providers/meta'

export interface ChatModels {
  models: ModelEntry[]
  loading: boolean
  /** Why the list could not be fetched; the model can still be typed. */
  error: string | null
  refresh: () => void
}

/**
 * The provider's models right now, fetched when `provider`, `apiKey` or
 * `baseUrl` change and on `refresh`. Held in memory only. A provider that
 * needs a key is not asked until there is one.
 *
 * `apiKey` is null while the key is still being read, '' when there is none.
 */
export function useChatModels(
  provider: ProviderInfo | null | undefined,
  apiKey: string | null,
  baseUrl: string | undefined,
  enabled = true,
): ChatModels {
  const [models, setModels] = useState<ModelEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const id = provider?.id
  const needsKey = provider?.key === 'required'

  useEffect(() => {
    setModels([])
    setError(null)
    if (!enabled || !provider || apiKey === null) return
    if (needsKey && !apiKey) return
    let cancelled = false
    setLoading(true)
    fetchModels(provider, apiKey, baseUrl)
      .then((rows) => {
        if (!cancelled) setModels(rows)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // `provider` is described anew each render; what it is asked depends on these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, needsKey, apiKey, baseUrl, enabled, tick])

  const refresh = useCallback(() => setTick((n) => n + 1), [])
  return { models, loading, error, refresh }
}
