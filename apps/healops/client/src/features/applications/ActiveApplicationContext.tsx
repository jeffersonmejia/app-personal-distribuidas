import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  listApplications,
  loadCsrfToken,
  updateApplicationAccentColor,
  updateApplicationRefreshInterval,
} from '../../shared/api/client'
import type { SupervisedApplicationSummary } from '../../shared/api/contracts'
import {
  applyAccentColor,
  applyAccentColorWithCircle,
  DEFAULT_ACCENT_COLOR,
} from '../../shared/theme/initializeTheme'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'

const SELECTED_APP_KEY = 'srap.selectedAppId'
const POLLING_PAUSED_KEY = 'healops.pollingPaused'
const DEFAULT_REFRESH_SECONDS = 5

interface ActiveApplicationContextValue {
  apps: SupervisedApplicationSummary[]
  activeApp: SupervisedApplicationSummary | null
  refreshSeconds: number
  refreshMs: number
  pollingPaused: boolean
  savingColor: boolean
  savingRefresh: boolean
  setPollingPaused: (paused: boolean) => void
  togglePollingPaused: () => void
  selectApp: (id: string, origin?: HTMLElement | null) => void
  setActiveAppAccentColor: (hex: string, origin?: HTMLElement | null) => Promise<void>
  setActiveAppRefreshSeconds: (seconds: number) => Promise<void>
  reloadApps: () => Promise<void>
}

const ActiveApplicationContext = createContext<ActiveApplicationContextValue | null>(null)

export function ActiveApplicationProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const [apps, setApps] = useState<SupervisedApplicationSummary[]>([])
  const [pollingPaused, setPollingPausedState] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(POLLING_PAUSED_KEY) === '1'
    } catch {
      return false
    }
  })
  const setPollingPaused = useCallback((paused: boolean) => {
    setPollingPausedState(paused)
    try {
      if (paused) {
        window.sessionStorage.setItem(POLLING_PAUSED_KEY, '1')
      } else {
        window.sessionStorage.removeItem(POLLING_PAUSED_KEY)
      }
    } catch {
      // ignore storage errors
    }
  }, [])
  const [savingColor, setSavingColor] = useState(false)
  const [savingRefresh, setSavingRefresh] = useState(false)
  const togglePollingPaused = useCallback(() => {
    setPollingPausedState((paused) => {
      const next = !paused
      try {
        if (next) {
          window.sessionStorage.setItem(POLLING_PAUSED_KEY, '1')
        } else {
          window.sessionStorage.removeItem(POLLING_PAUSED_KEY)
        }
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])
  const [selectedId, setSelectedId] = useState<string>(() => {
    try {
      return window.localStorage.getItem(SELECTED_APP_KEY) ?? ''
    } catch {
      return ''
    }
  })

  const reloadApps = useCallback(async () => {
    if (!session) return
    try {
      const result = await listApplications(session.accessToken)
      setApps(result.items)
      setSelectedId((current) => {
        if (current && result.items.some((item) => item.id === current)) return current
        const fallback = result.items.find((item) => item.slug === 'microservices-lab') ?? result.items[0]
        if (fallback) {
          try { window.localStorage.setItem(SELECTED_APP_KEY, fallback.id) } catch { /* ignore */ }
          return fallback.id
        }
        return ''
      })
    } catch {
      // Non-blocking if applications endpoint is unavailable.
    }
  }, [session])

  useEffect(() => {
    void reloadApps()
  }, [reloadApps])

  useEffect(() => {
    const onAccentUpdated = (event: Event) => {
      const updated = (event as CustomEvent<SupervisedApplicationSummary>).detail
      if (!updated?.id) return
      setApps((prev) => prev.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))
    }
    window.addEventListener('srap:app-accent-updated', onAccentUpdated)
    return () => window.removeEventListener('srap:app-accent-updated', onAccentUpdated)
  }, [])

  const activeApp = useMemo(
    () => apps.find((item) => item.id === selectedId) ?? apps[0] ?? null,
    [apps, selectedId],
  )

  useEffect(() => {
    applyAccentColor(activeApp?.accentColor || DEFAULT_ACCENT_COLOR)
  }, [activeApp?.id, activeApp?.accentColor])

  const selectApp = useCallback((nextId: string, origin?: HTMLElement | null) => {
    const nextApp = apps.find((item) => item.id === nextId)
    setSelectedId(nextId)
    try { window.localStorage.setItem(SELECTED_APP_KEY, nextId) } catch { /* ignore */ }
    if (nextApp?.accentColor) {
      applyAccentColorWithCircle(nextApp.accentColor, origin)
    }
  }, [apps])

  const setActiveAppAccentColor = useCallback(async (hex: string, origin?: HTMLElement | null) => {
    if (!session || !isAdminOrDev(session.role) || !activeApp || savingColor) return
    const previousColor = activeApp.accentColor
    applyAccentColorWithCircle(hex, origin)
    setApps((prev) => prev.map((item) => (item.id === activeApp.id ? { ...item, accentColor: hex } : item)))
    setSavingColor(true)
    try {
      const csrf = await loadCsrfToken()
      const updated = await updateApplicationAccentColor(session.accessToken, csrf, activeApp.id, hex)
      setApps((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
      window.dispatchEvent(new CustomEvent('srap:app-accent-updated', { detail: updated }))
    } catch {
      applyAccentColor(previousColor)
      setApps((prev) => prev.map((item) => (item.id === activeApp.id ? { ...item, accentColor: previousColor } : item)))
    } finally {
      setSavingColor(false)
    }
  }, [session, activeApp, savingColor])

  const setActiveAppRefreshSeconds = useCallback(async (rawSeconds: number) => {
    const clamped = Math.min(Math.max(Math.round(rawSeconds), 1), 3600)
    if (!session || !isAdminOrDev(session.role) || !activeApp || savingRefresh) return
    if (activeApp.scrapeIntervalSeconds === clamped) return
    const previousSeconds = activeApp.scrapeIntervalSeconds
    setApps((prev) => prev.map((item) => (
      item.id === activeApp.id ? { ...item, scrapeIntervalSeconds: clamped } : item
    )))
    setSavingRefresh(true)
    try {
      const csrf = await loadCsrfToken()
      const updated = await updateApplicationRefreshInterval(session.accessToken, csrf, activeApp.id, clamped)
      setApps((prev) => prev.map((item) => (item.id === updated.id ? updated : item)))
    } catch {
      setApps((prev) => prev.map((item) => (
        item.id === activeApp.id ? { ...item, scrapeIntervalSeconds: previousSeconds } : item
      )))
    } finally {
      setSavingRefresh(false)
    }
  }, [session, activeApp, savingRefresh])

  const refreshSeconds = activeApp?.scrapeIntervalSeconds ?? DEFAULT_REFRESH_SECONDS
  const refreshMs = pollingPaused ? 0 : refreshSeconds * 1_000

  const value = useMemo<ActiveApplicationContextValue>(() => ({
    apps,
    activeApp,
    refreshSeconds,
    refreshMs,
    pollingPaused,
    savingColor,
    savingRefresh,
    setPollingPaused,
    togglePollingPaused,
    selectApp,
    setActiveAppAccentColor,
    setActiveAppRefreshSeconds,
    reloadApps,
  }), [
    apps,
    activeApp,
    refreshSeconds,
    refreshMs,
    pollingPaused,
    savingColor,
    savingRefresh,
    togglePollingPaused,
    selectApp,
    setActiveAppAccentColor,
    setActiveAppRefreshSeconds,
    reloadApps,
  ])

  return (
    <ActiveApplicationContext.Provider value={value}>
      {children}
    </ActiveApplicationContext.Provider>
  )
}

export function useActiveApplication(): ActiveApplicationContextValue {
  const ctx = useContext(ActiveApplicationContext)
  if (!ctx) {
    return {
      apps: [],
      activeApp: null,
      refreshSeconds: 3,
      refreshMs: 3_000,
      pollingPaused: false,
      savingColor: false,
      savingRefresh: false,
      setPollingPaused: () => {},
      togglePollingPaused: () => {},
      selectApp: () => {},
      setActiveAppAccentColor: async () => {},
      setActiveAppRefreshSeconds: async () => {},
      reloadApps: async () => {},
    }
  }
  return ctx
}
