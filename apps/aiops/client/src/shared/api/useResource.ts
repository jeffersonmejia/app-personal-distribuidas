import { useCallback, useEffect, useState } from 'react'

export type ResourceState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: Error }

export function useResource<T>(load: () => Promise<T>, refreshKey?: unknown, intervalMs?: number) {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading', data: null, error: null })
  const [generation, setGeneration] = useState(0)
  const reload = useCallback(() => setGeneration((value) => value + 1), [])

  useEffect(() => {
    let current = true
    let inFlight = false
    const refresh = async () => {
      if (!current || inFlight) return
      inFlight = true
      if (current) setState((previous) => previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null })
      try {
        const data = await load()
        if (current) setState({ status: 'ready', data, error: null })
      } catch (error) {
        if (current) setState({ status: 'error', data: null, error: error instanceof Error ? error : new Error('Error desconocido') })
      } finally {
        inFlight = false
      }
    }
    void refresh()
    const timer = intervalMs ? window.setInterval(() => void refresh(), intervalMs) : undefined
    return () => {
      current = false
      if (timer) window.clearInterval(timer)
    }
  }, [load, refreshKey, generation, intervalMs])

  return { ...state, reload }
}
