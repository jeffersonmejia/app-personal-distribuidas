import { useCallback, useEffect, useRef, useState } from 'react'
import { isAbortError } from './client'

export type ResourceState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'ready'; data: T; error: null }
  | { status: 'error'; data: null; error: Error }

export function useResource<T>(
  load: (signal?: AbortSignal) => Promise<T>,
  refreshKey?: unknown,
  intervalMs?: number,
) {
  const [state, setState] = useState<ResourceState<T>>({ status: 'loading', data: null, error: null })
  const [generation, setGeneration] = useState(0)
  const reload = useCallback(() => setGeneration((value) => value + 1), [])
  const refreshRef = useRef<(() => Promise<void>) | null>(null)

  useEffect(() => {
    let current = true
    let inFlight = false
    let firstLoad = true
    let revealTimer: number | undefined
    let activeController: AbortController | null = null

    const clearRevealTimer = () => {
      if (revealTimer !== undefined) {
        window.clearTimeout(revealTimer)
        revealTimer = undefined
      }
    }

    const publish = (next: ResourceState<T>, started: number) => {
      clearRevealTimer()
      const delay = firstLoad ? Math.max(0, 450 - (performance.now() - started)) : 0
      firstLoad = false
      if (delay > 0) {
        revealTimer = window.setTimeout(() => {
          revealTimer = undefined
          if (current) setState(next)
        }, delay)
      } else if (current) {
        setState(next)
      }
    }

    const refresh = async () => {
      if (!current || inFlight) return
      inFlight = true
      const controller = new AbortController()
      activeController = controller
      const started = performance.now()

      setState((previous) =>
        previous.status === 'ready' ? previous : { status: 'loading', data: null, error: null },
      )

      try {
        const data = await load(controller.signal)
        if (current && !controller.signal.aborted) {
          publish({ status: 'ready', data, error: null }, started)
        }
      } catch (error) {
        if (!current) return
        if (controller.signal.aborted && isAbortError(error)) return
        publish(
          {
            status: 'error',
            data: null,
            error: error instanceof Error ? error : new Error('Error desconocido'),
          },
          started,
        )
      } finally {
        inFlight = false
        if (activeController === controller) {
          activeController = null
        }
      }
    }

    refreshRef.current = refresh
    void refresh()
    const onForceRefresh = () => { void refresh() }
    window.addEventListener('healops:force-refresh', onForceRefresh)

    return () => {
      current = false
      refreshRef.current = null
      if (activeController) {
        activeController.abort()
        activeController = null
      }
      window.removeEventListener('healops:force-refresh', onForceRefresh)
      clearRevealTimer()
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
