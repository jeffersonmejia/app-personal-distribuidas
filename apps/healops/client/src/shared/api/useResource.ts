import { useCallback, useEffect, useRef, useState } from 'react'

export type ResourceState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: Error }

export function useResource<T>(load: () => Promise<T>, refreshKey?: unknown, intervalMs?: number) {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading', data: null, error: null })
  const [generation, setGeneration] = useState(0)
  const reload = useCallback(() => setGeneration((value) => value + 1), [])
  const refreshRef = useRef<(() => Promise<void>) | null>(null)

  useEffect(() => {
    let current = true
    let inFlight = false
    let firstLoad = true
    let revealTimer: number | undefined
    const refresh = async () => {
      if (!current || inFlight) return
      inFlight = true
      const started = performance.now()
      const publish = (next: ResourceState<T>) => {
        const delay = firstLoad ? Math.max(0, 450 - (performance.now() - started)) : 0
        firstLoad = false
        const reveal = () => { if (current) setState(next); inFlight = false }
        if (delay > 0) revealTimer = window.setTimeout(reveal, delay)
        else reveal()
      }
      if (current) setState((previous) => previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null })
      try {
        const data = await load()
        if (current) publish({ status: 'ready', data, error: null })
      } catch (error) {
        if (current) publish({ status: 'error', data: null, error: error instanceof Error ? error : new Error('Error desconocido') })
      }
    }
    refreshRef.current = refresh
    void refresh()
    const onForceRefresh = () => { void refresh() }
    window.addEventListener('healops:force-refresh', onForceRefresh)
    return () => {
      current = false
      refreshRef.current = null
      window.removeEventListener('healops:force-refresh', onForceRefresh)
      if (revealTimer) window.clearTimeout(revealTimer)
    }
  }, [load, refreshKey, generation])

  useEffect(() => {
    if (!intervalMs || intervalMs <= 0) return
    const timer = window.setInterval(() => {
      void refreshRef.current?.()
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [intervalMs])

  return { ...state, reload }
}
