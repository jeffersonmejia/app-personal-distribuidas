import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { ObservationState } from '../../../shared/api/contracts'
import type { ColorScheme } from '../../../shared/theme/initializeTheme'
import { ISLAND_ACTIVITY_EVENT, type IslandActivityPayload } from '../islandActivity'
import type { BackendLinkState, IslandAlert } from './shellTypes'

export function useIslandNotifications(
  islandRef: RefObject<HTMLElement | null>,
  appStatus: ObservationState,
  backendLinkState: BackendLinkState,
) {
  const [islandAlert, setIslandAlert] = useState<IslandAlert | null>(null)
  const [renderedIslandAlert, setRenderedIslandAlert] = useState<IslandAlert | null>(null)
  const [liveActivity, setLiveActivity] = useState<IslandActivityPayload | null>(null)
  const [renderedLiveActivity, setRenderedLiveActivity] = useState<IslandActivityPayload | null>(null)
  const [isIslandBumping, setIsIslandBumping] = useState(false)

  const islandTimerRef = useRef<number | null>(null)
  const islandExitRef = useRef<number | null>(null)
  const liveActivityTimerRef = useRef<number | null>(null)
  const liveActivityExitRef = useRef<number | null>(null)
  const bumpTimerRef = useRef<number | null>(null)
  const bumpRafRef = useRef<number | null>(null)
  const prevIslandStateRef = useRef<{
    appStatus: ObservationState
    backendLinkState: BackendLinkState
  } | null>(null)

  const triggerIslandBump = useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return
    }
    const el = islandRef.current
    if (el && typeof el.animate === 'function') {
      el.getAnimations().forEach((anim) => {
        if (anim.id === 'island-elastic-bump') anim.cancel()
      })
      el.animate(
        [
          { transform: 'translateX(-50%) scale(1, 1)', offset: 0 },
          { transform: 'translateX(-50%) scale(1.08, 0.92)', offset: 0.28 },
          { transform: 'translateX(-50%) scale(0.975, 1.03)', offset: 0.62 },
          { transform: 'translateX(-50%) scale(1.015, 0.99)', offset: 0.84 },
          { transform: 'translateX(-50%) scale(1, 1)', offset: 1 },
        ],
        {
          id: 'island-elastic-bump',
          duration: 420,
          easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
        },
      )
      return
    }
    if (bumpTimerRef.current !== null) {
      window.clearTimeout(bumpTimerRef.current)
      bumpTimerRef.current = null
    }
    if (bumpRafRef.current !== null) {
      window.cancelAnimationFrame(bumpRafRef.current)
      bumpRafRef.current = null
    }
    setIsIslandBumping(false)
    bumpRafRef.current = window.requestAnimationFrame(() => {
      bumpRafRef.current = null
      setIsIslandBumping(true)
      bumpTimerRef.current = window.setTimeout(() => {
        setIsIslandBumping(false)
        bumpTimerRef.current = null
      }, 390)
    })
  }, [islandRef])

  const clearIslandAlert = useCallback(() => {
    setIslandAlert(null)
    if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
    islandExitRef.current = window.setTimeout(() => {
      setRenderedIslandAlert(null)
      islandExitRef.current = null
    }, 360)
  }, [])

  const showIslandAlert = useCallback((alert: IslandAlert, durationMs = 1500) => {
    if (islandExitRef.current !== null) {
      window.clearTimeout(islandExitRef.current)
      islandExitRef.current = null
    }
    setIslandAlert(alert)
    setRenderedIslandAlert(alert)
    triggerIslandBump()
    if (islandTimerRef.current !== null) window.clearTimeout(islandTimerRef.current)
    if (!alert.sticky) {
      islandTimerRef.current = window.setTimeout(() => {
        setIslandAlert((current) => {
          if (current?.id === alert.id) {
            if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
            islandExitRef.current = window.setTimeout(() => {
              setRenderedIslandAlert((shown) => (shown?.id === alert.id ? null : shown))
              islandExitRef.current = null
            }, 340)
            return null
          }
          return current
        })
        islandTimerRef.current = null
      }, durationMs)
    }
  }, [triggerIslandBump])

  useEffect(() => {
    return () => {
      if (islandTimerRef.current !== null) window.clearTimeout(islandTimerRef.current)
      if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
      if (liveActivityTimerRef.current !== null) window.clearTimeout(liveActivityTimerRef.current)
      if (liveActivityExitRef.current !== null) window.clearTimeout(liveActivityExitRef.current)
      if (bumpTimerRef.current !== null) window.clearTimeout(bumpTimerRef.current)
      if (bumpRafRef.current !== null) window.cancelAnimationFrame(bumpRafRef.current)
    }
  }, [])

  useEffect(() => {
    const prev = prevIslandStateRef.current
    prevIslandStateRef.current = { appStatus, backendLinkState }
    if (!prev) return
    if (prev.appStatus !== appStatus || prev.backendLinkState !== backendLinkState) {
      triggerIslandBump()
    }
  }, [appStatus, backendLinkState, triggerIslandBump])

  useEffect(() => {
    let wasAway = false
    let lastWakeBounceAt = 0
    let wakeRaf1: number | null = null
    let wakeRaf2: number | null = null

    const clearPending = () => {
      if (wakeRaf1 !== null) {
        window.cancelAnimationFrame(wakeRaf1)
        wakeRaf1 = null
      }
      if (wakeRaf2 !== null) {
        window.cancelAnimationFrame(wakeRaf2)
        wakeRaf2 = null
      }
    }

    const markAway = () => {
      wasAway = true
    }

    const scheduleWakeBounce = () => {
      if (!wasAway || document.visibilityState !== 'visible') return
      wasAway = false
      const now = Date.now()
      if (now - lastWakeBounceAt < 250) return
      lastWakeBounceAt = now
      clearPending()
      wakeRaf1 = window.requestAnimationFrame(() => {
        wakeRaf1 = null
        wakeRaf2 = window.requestAnimationFrame(() => {
          wakeRaf2 = null
          triggerIslandBump()
        })
      })
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        markAway()
      } else if (document.visibilityState === 'visible') {
        scheduleWakeBounce()
      }
    }

    window.addEventListener('blur', markAway)
    window.addEventListener('focus', scheduleWakeBounce)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearPending()
      window.removeEventListener('blur', markAway)
      window.removeEventListener('focus', scheduleWakeBounce)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [triggerIslandBump])

  useEffect(() => {
    const onLiveActivity = (event: Event) => {
      const detail = (event as CustomEvent<IslandActivityPayload | null>).detail
      if (!detail || detail.state === 'clear') {
        if (liveActivityTimerRef.current !== null) {
          window.clearTimeout(liveActivityTimerRef.current)
          liveActivityTimerRef.current = null
        }
        setLiveActivity((current) => {
          if (!detail || !detail.id || current?.id === detail.id) {
            if (liveActivityExitRef.current !== null) window.clearTimeout(liveActivityExitRef.current)
            liveActivityExitRef.current = window.setTimeout(() => {
              setRenderedLiveActivity(null)
              liveActivityExitRef.current = null
            }, 340)
            return null
          }
          return current
        })
        return
      }

      if (liveActivityExitRef.current !== null) {
        window.clearTimeout(liveActivityExitRef.current)
        liveActivityExitRef.current = null
      }
      if (liveActivityTimerRef.current !== null) {
        window.clearTimeout(liveActivityTimerRef.current)
        liveActivityTimerRef.current = null
      }

      const normalizedProgress =
        typeof detail.progress === 'number' && Number.isFinite(detail.progress)
          ? Math.max(0, Math.min(100, detail.progress))
          : null
      const nextPayload: IslandActivityPayload = {
        ...detail,
        progress: normalizedProgress,
      }

      setLiveActivity((prev) => {
        const shouldBump = !prev || prev.id !== nextPayload.id || prev.state !== nextPayload.state
        if (shouldBump) triggerIslandBump()
        return nextPayload
      })
      setRenderedLiveActivity(nextPayload)

      if (nextPayload.state === 'success' || nextPayload.state === 'error') {
        liveActivityTimerRef.current = window.setTimeout(() => {
          setLiveActivity((current) => {
            if (current?.id === nextPayload.id && current.state === nextPayload.state) {
              if (liveActivityExitRef.current !== null) window.clearTimeout(liveActivityExitRef.current)
              liveActivityExitRef.current = window.setTimeout(() => {
                setRenderedLiveActivity((shown) =>
                  shown?.id === nextPayload.id && shown.state === nextPayload.state ? null : shown,
                )
                liveActivityExitRef.current = null
              }, 340)
              return null
            }
            return current
          })
          liveActivityTimerRef.current = null
        }, 2400)
      }
    }

    window.addEventListener(ISLAND_ACTIVITY_EVENT, onLiveActivity)
    return () => window.removeEventListener(ISLAND_ACTIVITY_EVENT, onLiveActivity)
  }, [triggerIslandBump])

  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const detail = (event as CustomEvent<ColorScheme>).detail
      if (detail === 'light' || detail === 'dark') {
        showIslandAlert({
          id: `scheme-${detail}-${Date.now()}`,
          tone: 'accent',
          icon: detail === 'dark' ? 'moon' : 'sun',
          title: detail === 'dark' ? 'Modo oscuro' : 'Modo claro',
          detail: '',
        }, 1500)
      }
    }
    window.addEventListener('srap:theme-changed', onThemeChanged)
    return () => window.removeEventListener('srap:theme-changed', onThemeChanged)
  }, [showIslandAlert])

  useEffect(() => {
    const onIslandEvent = (event: Event) => {
      const detail = (event as CustomEvent<IslandAlert | null>).detail
      if (!detail) {
        setIslandAlert(null)
        return
      }
      showIslandAlert(detail, 1500)
    }
    window.addEventListener('healops:island', onIslandEvent)
    return () => window.removeEventListener('healops:island', onIslandEvent)
  }, [showIslandAlert])

  return {
    islandAlert,
    setIslandAlert,
    renderedIslandAlert,
    liveActivity,
    renderedLiveActivity,
    isIslandBumping,
    clearIslandAlert,
    showIslandAlert,
  }
}
