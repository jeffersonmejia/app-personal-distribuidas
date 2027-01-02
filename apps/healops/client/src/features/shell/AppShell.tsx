import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getApplication, getIncidents, getOverview, request } from '../../shared/api/client'
import type { AppModuleKey, ObservationState, WarmupEstimate } from '../../shared/api/contracts'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { canAccessModule, formatRoleLabel, isAdminOrDev, useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  VISION_THEMES,
  getDifferentiateWithoutColor,
  getVisionTheme,
  resolveAccentEntry,
  setDifferentiateWithoutColor,
  setVisionTheme,
  toggleColorSchemeWithCircle,
  type ColorScheme,
} from '../../shared/theme/initializeTheme'
import { domToJpeg } from 'modern-screenshot'
import { attachLiquidSliders } from '../../shared/ui/liquidSlider'
import { useSyncPulse } from '../../shared/ui/RefreshIntervalPicker'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { FeedbackModal } from './FeedbackModal'
import { dispatchIslandActivity, ISLAND_ACTIVITY_EVENT, type IslandActivityPayload } from './islandActivity'
import './dynamic-island.css'

interface IslandTelemetrySnapshot {
  p95Ms: number | null
  http5xxRate: number | null
  activeIncidentCount: number | null
  metricsAgeSeconds: number | null
}

interface IslandAlert {
  id: string
  tone: 'red' | 'amber' | 'green' | 'accent'
  icon: SfIconName
  title: string
  detail: string
  route?: string
  sticky?: boolean
}

const ISLAND_REFRESH_PRESETS = [
  { label: '5 s', seconds: 5 },
  { label: '15 s', seconds: 15 },
  { label: '30 s', seconds: 30 },
  { label: '1 min', seconds: 60 },
] as const

function formatIslandStatus(status: ObservationState): { label: string; tone: 'green' | 'amber' | 'red' | 'gray' } {
  if (status === 'UP') return { label: 'Saludable', tone: 'green' }
  if (status === 'DEGRADED') return { label: 'Degradado', tone: 'amber' }
  if (status === 'DOWN') return { label: 'Caído', tone: 'red' }
  return { label: 'Esperando métricas…', tone: 'gray' }
}

type GaugeTone = 'ok' | 'warn' | 'crit'

function computeTelemetryGauge(value: number | null, threshold: number, warnRatio = 0.7): { pct: number; tone: GaugeTone } {
  if (value === null || !Number.isFinite(value) || threshold <= 0) {
    return { pct: 0, tone: 'ok' }
  }
  const ratio = value / threshold
  if (ratio >= 1) return { pct: 100, tone: 'crit' }
  if (ratio >= warnRatio) return { pct: Math.min(96, Math.max(22, Math.round(ratio * 100))), tone: 'warn' }
  if (value <= 0) return { pct: 10, tone: 'ok' }
  return { pct: Math.min(92, Math.max(14, Math.round(ratio * 100))), tone: 'ok' }
}

function computeIncidentGauge(count: number | null): { pct: number; tone: GaugeTone } {
  if (count === null) return { pct: 0, tone: 'ok' }
  if (count <= 0) return { pct: 10, tone: 'ok' }
  if (count === 1) return { pct: 48, tone: 'warn' }
  return { pct: Math.min(100, Math.round((count / 3) * 100)), tone: 'crit' }
}

function formatWsStatus(connection: 'offline' | 'connecting' | 'connected' | 'reconnecting'): { label: string; tone: 'green' | 'amber' | 'gray' } {
  if (connection === 'connected') return { label: 'En vivo', tone: 'green' }
  if (connection === 'connecting') return { label: 'Conectando', tone: 'amber' }
  if (connection === 'reconnecting') return { label: 'Reconectando', tone: 'amber' }
  return { label: 'Sin conexión', tone: 'gray' }
}

function getIslandIconAnimClass(icon: SfIconName): string {
  if (icon === 'sun' || icon === 'moon') return 'island-anim-theme'
  if (icon === 'refresh') return 'island-anim-spin'
  if (icon === 'sliders' || icon === 'eye') return 'island-anim-pulse'
  return 'island-anim-pop'
}

function formatFreshness(lastPolledAt: number | null, nowMs: number): string {
  if (lastPolledAt === null) return 'Sin datos'
  const elapsed = Math.max(0, Math.floor((nowMs - lastPolledAt) / 1000))
  if (elapsed < 5) return 'Ahora'
  if (elapsed < 60) return `hace ${elapsed}s`
  const mins = Math.floor(elapsed / 60)
  if (mins < 60) return `hace ${mins}m`
  return `hace ${Math.floor(mins / 60)}h`
}

function detectMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  const platform = nav.userAgentData?.platform ?? navigator.platform ?? ''
  return /mac/i.test(platform)
}

const IS_MAC_PLATFORM = detectMacPlatform()
const ISLAND_SHORTCUT_LABEL = IS_MAC_PLATFORM ? '⌘K' : 'Ctrl K'

type NavGroupKey = 'observability' | 'control' | 'admin'

const NAV_GROUPS: ReadonlyArray<{ key: NavGroupKey; label: string }> = [
  { key: 'observability', label: 'Observabilidad' },
  { key: 'control', label: 'Control' },
  { key: 'admin', label: 'Administración' },
]

const destinations: Array<{
  moduleKey: AppModuleKey
  to: string
  label: string
  icon: SfIconName
  group: NavGroupKey
  end?: boolean
}> = [
  { moduleKey: 'overview', to: '/', label: 'Resumen', icon: 'waveform', group: 'observability', end: true },
  { moduleKey: 'topology', to: '/services', label: 'Topología', icon: 'server', group: 'observability' },
  { moduleKey: 'incidents', to: '/incidents', label: 'Incidentes', icon: 'clock', group: 'observability' },
  { moduleKey: 'logs', to: '/logs', label: 'Registros', icon: 'docText', group: 'observability' },
  { moduleKey: 'lab', to: '/lab', label: 'Laboratorio', icon: 'flask', group: 'control' },
  { moduleKey: 'audit', to: '/audit', label: 'Auditoría', icon: 'lock', group: 'control' },
  { moduleKey: 'management', to: '/management', label: 'Gestión', icon: 'shieldCheck', group: 'admin' },
  { moduleKey: 'model', to: '/model', label: 'Modelo', icon: 'cpu', group: 'admin' },
  { moduleKey: 'settings', to: '/settings', label: 'Ajustes', icon: 'gear', group: 'admin' },
]

function ColorSchemeToggle({ tabIndex = 0 }: { tabIndex?: number }) {
  const [scheme, setScheme] = useState<ColorScheme>(
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )

  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const detail = (event as CustomEvent<ColorScheme>).detail
      if (detail === 'light' || detail === 'dark') {
        setScheme(detail)
      }
    }
    window.addEventListener('srap:theme-changed', onThemeChanged)
    return () => window.removeEventListener('srap:theme-changed', onThemeChanged)
  }, [])

  const toggle = (button: HTMLButtonElement) => {
    const next: ColorScheme = scheme === 'light' ? 'dark' : 'light'
    setScheme(next)
    toggleColorSchemeWithCircle(next, button)
  }
  const isDark = scheme === 'dark'
  return (
    <button
      className={`ios-theme-switch${isDark ? ' is-dark' : ''}`}
      type="button"
      tabIndex={tabIndex}
      aria-label="Tema oscuro"
      aria-pressed={isDark}
      title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      onClick={(event) => toggle(event.currentTarget)}
    >
      <span className="ios-theme-thumb" aria-hidden="true">
        <SfIcon name={isDark ? 'moon' : 'sun'} size={13} />
      </span>
    </button>
  )
}

export function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, actualRole, previewRole, setPreviewRole, signOut } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('healops.sidebar.collapsed')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('healops.sidebar.collapsed', next ? '1' : '0')
      } catch {
        // ignore storage restrictions
      }
      return next
    })
  }, [])

  useEffect(() => {
    const p = location.pathname
    const section =
      p === '/' || p === ''
        ? null
        : p.startsWith('/services')
          ? 'Topología'
          : p.startsWith('/incidents')
            ? 'Incidentes'
            : p.startsWith('/logs')
              ? 'Registros'
              : p.startsWith('/audit')
                ? 'Auditoría'
                : p.startsWith('/management')
                  ? 'Gestión'
                  : p.startsWith('/model')
                    ? 'Modelo'
                    : p.startsWith('/settings')
                    ? 'Ajustes'
                    : p.startsWith('/rules')
                      ? 'Reglas'
                      : p.startsWith('/profile')
                        ? 'Perfil'
                        : null
    document.title = section ? `${section} · HealOps` : 'HealOps'
  }, [location.pathname])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (event.key.toLowerCase() === 'b') {
        event.preventDefault()
        toggleSidebar()
      } else if (event.key === ',') {
        event.preventDefault()
        navigate('/settings')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggleSidebar, navigate])
  const { lastEvent, lastTrainingEvent, connection } = useLiveEvents()
  const [asideAvatarBroken, setAsideAvatarBroken] = useState(false)
  const {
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
  } = useActiveApplication()
  const { triggerSync } = useSyncPulse()
  const [appStatus, setAppStatus] = useState<ObservationState>('UNKNOWN')
  const [warmupEstimate, setWarmupEstimate] = useState<WarmupEstimate | null>(null)
  const [pollFailures, setPollFailures] = useState(0)
  const [lastPolledAt, setLastPolledAt] = useState<number | null>(null)
  const [freshnessNow, setFreshnessNow] = useState<number>(() => Date.now())
  const [islandTelemetry, setIslandTelemetry] = useState<IslandTelemetrySnapshot>({
    p95Ms: null,
    http5xxRate: null,
    activeIncidentCount: null,
    metricsAgeSeconds: null,
  })
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState<number>(0)
  const [incidentBadgeCount, setIncidentBadgeCount] = useState<number>(0)
  const [unreadIncidentDot, setUnreadIncidentDot] = useState<boolean>(false)
  const [controlCenterOpen, setControlCenterOpen] = useState(false)
  const [a11yPanelOpen, setA11yPanelOpen] = useState(false)
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false)
  const [capturingFeedback, setCapturingFeedback] = useState(false)
  const [feedbackScreenshot, setFeedbackScreenshot] = useState<string | null>(null)
  const [profileMenuOpen, setProfileMenuOpen] = useState(false)
  const [reloadingNow, setReloadingNow] = useState(false)
  const [a11yIndicators, setA11yIndicators] = useState(() => ({
    visionTheme: getVisionTheme(),
    differentiateWithoutColor: getDifferentiateWithoutColor(),
    audioActive: false,
  }))
  useEffect(() => {
    const syncA11y = () => {
      setA11yIndicators((prev) => ({
        ...prev,
        visionTheme: getVisionTheme(),
        differentiateWithoutColor: getDifferentiateWithoutColor(),
      }))
    }
    window.addEventListener('healops:a11y-changed', syncA11y)
    return () => window.removeEventListener('healops:a11y-changed', syncA11y)
  }, [])
  const hasCustomVisionTheme = a11yIndicators.visionTheme !== 'default'
  const activeVisionMeta =
    VISION_THEMES.find((theme) => theme.id === a11yIndicators.visionTheme) ?? VISION_THEMES[0]
  const visionA11yActive = hasCustomVisionTheme || a11yIndicators.differentiateWithoutColor
  const visionA11yTooltip = hasCustomVisionTheme && a11yIndicators.differentiateWithoutColor
    ? `Accesibilidad visual: Tema ${activeVisionMeta.label} y Diferenciar sin color`
    : hasCustomVisionTheme
      ? `Accesibilidad visual: Tema ${activeVisionMeta.label}`
      : 'Accesibilidad visual: Diferenciar sin color'
  const [appThresholds, setAppThresholds] = useState<{ p95Ms: number; http5xxRate: number }>({
    p95Ms: 500,
    http5xxRate: 0.01,
  })
  const islandRef = useRef<HTMLElement>(null)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const isAdmin = isAdminOrDev(session?.role)
  const visibleDestinations = destinations.filter((item) =>
    canAccessModule(session, previewRole, item.moduleKey),
  )
  const canSwitchPreviewRole = actualRole === 'DESARROLLADOR'
  const roleDisplayName = formatRoleLabel(previewRole ?? session?.role)
  const previewRoleLabel = previewRole ? formatRoleLabel(previewRole) : null
  const islandStatus = formatIslandStatus(appStatus)
  const wsStatus = formatWsStatus(connection)
  const backendLinkState: 'online' | 'reconnecting' | 'offline' =
    pollFailures >= 3 || (connection === 'offline' && pollFailures >= 2)
      ? 'offline'
      : connection === 'reconnecting' || pollFailures > 0
        ? 'reconnecting'
        : 'online'
  const freshnessLabel = pollingPaused ? 'Pausado' : formatFreshness(lastPolledAt, freshnessNow)
  const p95Gauge = computeTelemetryGauge(islandTelemetry.p95Ms, appThresholds.p95Ms, 0.7)
  const errGauge = computeTelemetryGauge(islandTelemetry.http5xxRate, appThresholds.http5xxRate, 0.5)
  const incGauge = computeIncidentGauge(islandTelemetry.activeIncidentCount)

  useEffect(() => {
    if (!controlCenterOpen || pollingPaused) return
    setFreshnessNow(Date.now())
    const id = window.setInterval(() => setFreshnessNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [controlCenterOpen, pollingPaused])

  useEffect(() => {
    if (!session || !activeApp?.id) return
    let active = true
    getApplication(session.accessToken, activeApp.id)
      .then((detail) => {
        if (!active || !detail?.thresholds) return
        setAppThresholds({
          p95Ms: detail.thresholds.latencyP95MsThreshold || 500,
          http5xxRate: detail.thresholds.http5xxRateThreshold || 0.01,
        })
      })
      .catch(() => {
        // Keep defaults if detail endpoint is unavailable.
      })
    return () => { active = false }
  }, [session, activeApp?.id])

  useEffect(() => {
    if (!location.pathname.startsWith('/incidents')) return
    const timer = window.setTimeout(() => {
      const now = Date.now()
      try {
        window.localStorage.setItem('healops.incidents.lastSeenAtMs', String(now))
      } catch {
        // ignore storage errors
      }
      setUnreadIncidentDot(false)
      setIncidentBadgeCount(0)
    }, 1_800)
    return () => window.clearTimeout(timer)
  }, [location.pathname])

  useEffect(() => {
    const onSeen = () => {
      setUnreadIncidentDot(false)
      setIncidentBadgeCount(0)
    }
    window.addEventListener('healops:incidents-seen', onSeen)
    return () => window.removeEventListener('healops:incidents-seen', onSeen)
  }, [])

  const pathnameRef = useRef(location.pathname)
  pathnameRef.current = location.pathname

  const fetchStatus = useCallback(() => {
    if (!session) return
    let lastSeenMs = 0
    try {
      lastSeenMs = Number(window.localStorage.getItem('healops.incidents.lastSeenAtMs') ?? '0') || 0
    } catch {
      lastSeenMs = 0
    }
    Promise.all([
      getOverview(session.accessToken).catch(() => null),
      getIncidents(session.accessToken, 0).catch(() => null),
      request<{ decisions: Array<{ status: string; createdAt?: string; updatedAt?: string }> }>('/api/v1/training/model/live', {
        token: session.accessToken,
      }).catch(() => null),
    ]).then(([overview, incidentsRes, live]) => {
      if (overview) {
        const now = Date.now()
        setPollFailures(0)
        setLastPolledAt(now)
        setFreshnessNow(now)
        setAppStatus(overview.collectionStatus)
        setWarmupEstimate(overview.collectionStatus === 'UNKNOWN' ? (overview.warmupEstimate ?? null) : null)
        setIslandTelemetry({
          p95Ms: overview.httpP95Milliseconds,
          http5xxRate: overview.http5xxRate,
          activeIncidentCount: overview.activeIncidentCount,
          metricsAgeSeconds: overview.metricsAgeSeconds,
        })
      } else {
        setPollFailures((count) => Math.min(count + 1, 10))
      }
      if (live) {
        const pendingCount = live.decisions.filter((d) => d.status === 'pending_approval').length
        setPendingApprovalsCount(pendingCount)
      }
      if (pathnameRef.current.startsWith('/incidents')) {
        setIncidentBadgeCount(0)
        setUnreadIncidentDot(false)
        return
      }
      const unseenIncidents = incidentsRes?.items.filter((inc) => {
        const ts = new Date(inc.lastObservedAt || inc.firstObservedAt).getTime()
        return inc.status !== 'RESUELTO' && (!lastSeenMs || ts > lastSeenMs)
      }).length ?? 0
      const unseenDecisions = live?.decisions.filter((d) => {
        const ts = new Date(d.updatedAt || d.createdAt || 0).getTime()
        return d.status === 'pending_approval' || (lastSeenMs > 0 && ts > lastSeenMs)
      }).length ?? 0
      setIncidentBadgeCount(Math.max(unseenIncidents, unseenDecisions))
    })
  }, [session])

  useEffect(() => {
    if (!session || pollingPaused) return
    fetchStatus()
  }, [session, pollingPaused, fetchStatus, lastEvent])

  useEffect(() => {
    if (!session || pollingPaused || refreshMs <= 0) return
    const id = window.setInterval(fetchStatus, Math.max(3000, refreshMs))
    return () => {
      window.clearInterval(id)
    }
  }, [session, pollingPaused, refreshMs, fetchStatus])

  useEffect(() => {
    const onStatusUpdated = (event: Event) => {
      const next = (event as CustomEvent<ObservationState>).detail
      if (next) setAppStatus(next)
    }
    window.addEventListener('healops:status-updated', onStatusUpdated)
    return () => window.removeEventListener('healops:status-updated', onStatusUpdated)
  }, [])

  useEffect(() => {
    if (!controlCenterOpen) setA11yPanelOpen(false)
  }, [controlCenterOpen])

  useEffect(() => {
    if (!session) return
    const isEditableElement = (el: HTMLElement | null): boolean =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable),
      )

    const onKeyDown = (event: KeyboardEvent) => {
      const hasPrimaryModifier = IS_MAC_PLATFORM
        ? event.metaKey && !event.ctrlKey
        : event.ctrlKey && !event.metaKey
      if (!hasPrimaryModifier || event.shiftKey || event.altKey) return
      if (event.key.toLowerCase() !== 'k') return
      if (
        isEditableElement(event.target as HTMLElement | null) ||
        isEditableElement(document.activeElement as HTMLElement | null)
      ) {
        return
      }
      event.preventDefault()
      setControlCenterOpen((open) => !open)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [session])

  useEffect(() => {
    if (!controlCenterOpen && !profileMenuOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setControlCenterOpen(false)
        setProfileMenuOpen(false)
      }
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (controlCenterOpen && islandRef.current && !islandRef.current.contains(target)) {
        setControlCenterOpen(false)
      }
      if (profileMenuOpen && profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenuOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [controlCenterOpen, profileMenuOpen])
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
  const prevIslandStateRef = useRef<{ appStatus: ObservationState; backendLinkState: 'online' | 'reconnecting' | 'offline' } | null>(null)
  const displayName = getDisplayFirstName(profile, session?.username)
  const fullName = [profile.firstNames, profile.lastNames].filter(Boolean).join(' ')
  const frameRef = useRef<HTMLDivElement>(null)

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
  }, [])

  const clearIslandAlert = () => {
    setIslandAlert(null)
    if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
    islandExitRef.current = window.setTimeout(() => {
      setRenderedIslandAlert(null)
      islandExitRef.current = null
    }, 360)
  }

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

  useEffect(() => {
    if (!lastTrainingEvent) return
    const tone =
      lastTrainingEvent.state === 'error'
        ? 'red'
        : lastTrainingEvent.state === 'success'
          ? 'green'
          : 'accent'
    const fallbackTitle =
      lastTrainingEvent.state === 'error'
        ? 'Error al entrenar'
        : lastTrainingEvent.state === 'success'
          ? 'Modelo actualizado'
          : 'Entrenando modelo'
    const title = lastTrainingEvent.title?.trim() || fallbackTitle
    const detail =
      lastTrainingEvent.detail?.trim() ||
      `Fase ${lastTrainingEvent.phaseIndex} de ${lastTrainingEvent.totalPhases}`
    dispatchIslandActivity({
      id: `training-${lastTrainingEvent.runId}`,
      icon: 'cpu',
      title,
      detail,
      progress: lastTrainingEvent.progress,
      tone,
      state: lastTrainingEvent.state,
    })
  }, [lastTrainingEvent])

  useEffect(() => {
    if (!lastEvent) return
    const status = lastEvent.payload.status
    const isResolved = status === 'RESUELTO'
    const isCritical = status === 'DETECTADO' || status === 'FALLIDO'
    if (isCritical || !isResolved) {
      setIncidentBadgeCount((count) => Math.max(1, count))
      if (!location.pathname.startsWith('/incidents')) {
        setUnreadIncidentDot(true)
      }
    }
    const fallbackAlert: IslandAlert = {
      id: `${lastEvent.incidentId}-${lastEvent.occurredAt}`,
      tone: isResolved ? 'green' : isCritical ? 'red' : 'amber',
      icon: isResolved ? 'checkmarkCircle' : isCritical ? 'bolt' : 'exclamation',
      title: isResolved ? 'Incidente resuelto' : isCritical ? 'Incidente detectado' : 'Incidente actualizado',
      detail: isCritical ? 'Revisar y aprobar en Incidentes' : `Estado ${status.toLowerCase().replace(/_/g, ' ')}`,
      route: isCritical ? '/incidents' : `/incidents/${lastEvent.incidentId}`,
    }

    if (!isCritical || !session) {
      showIslandAlert(fallbackAlert)
      return
    }

    let active = true
    request<{
      decisions: Array<{
        id: string
        serviceName: string
        diagnosisLabel: string
        proposedAction: string
        status: string
      }>
    }>('/api/v1/training/model/live', { token: session.accessToken })
      .then((res) => {
        if (!active) return
        const pending = res.decisions.find((item) => item.status === 'pending_approval')
        if (pending) {
          const faultTitle = pending.diagnosisLabel === 'elevated_latency'
            ? 'Latencia crítica'
            : pending.diagnosisLabel === 'http_5xx'
              ? 'Errores 5xx críticos'
              : pending.diagnosisLabel === 'resource_saturation'
                ? 'Recursos saturados'
                : pending.diagnosisLabel === 'db_pool_exhaustion'
                  ? 'Pool de BD agotado'
                  : pending.diagnosisLabel === 'grpc_cascade_failure'
                    ? 'Cascada gRPC'
                    : pending.diagnosisLabel === 'traffic_anomaly_abuse'
                      ? 'Tráfico anómalo'
                      : 'Fallo crítico'
          showIslandAlert({
            id: `${lastEvent.incidentId}-${pending.id}`,
            tone: 'red',
            icon: 'bolt',
            title: `${faultTitle} (${pending.serviceName})`,
            detail: `${pending.proposedAction} — Ir a Incidentes`,
            route: '/incidents',
          }, 12000)
          return
        }
        showIslandAlert(fallbackAlert)
      })
      .catch(() => {
        if (active) showIslandAlert(fallbackAlert)
      })
    return () => { active = false }
  }, [lastEvent, session])

  useEffect(() => {
    if (connection === 'connected') {
      setPollFailures(0)
      setIslandAlert((current) => (current?.id === 'ws-reconnecting' ? null : current))
    }
  }, [connection])

  useEffect(() => {
    setAsideAvatarBroken(false)
  }, [profile.avatarUrl])

  useEffect(() => {
    if (!frameRef.current) return
    return attachLiquidSliders(frameRef.current)
  }, [])

  const handleForceRefreshNow = () => {
    setReloadingNow(true)
    window.dispatchEvent(new CustomEvent('healops:force-refresh'))
    fetchStatus()
    triggerSync()
    showIslandAlert({
      id: `reload-${Date.now()}`,
      tone: 'accent',
      icon: 'refresh',
      title: 'Recargado',
      detail: '',
    }, 1500)
    window.setTimeout(() => setReloadingNow(false), 600)
  }

  const handleOpenFeedback = () => {
    if (capturingFeedback) return
    setCapturingFeedback(true)
    setControlCenterOpen(false)
    setA11yPanelOpen(false)
    window.setTimeout(() => {
      const target = frameRef.current ?? document.body
      const capturePromise = domToJpeg(target, {
        quality: 0.78,
        scale: Math.min(window.devicePixelRatio || 1, 1.25),
        filter: (node) => !(node instanceof HTMLElement && node.classList.contains('dynamic-island')),
        fetch: {
          bypassingCache: false,
        },
      }).catch(() => null)
      const timeoutPromise = new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 2500)
      })
      void Promise.race([capturePromise, timeoutPromise])
        .then((dataUrl) => {
          setFeedbackScreenshot(typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : null)
        })
        .catch(() => {
          setFeedbackScreenshot(null)
        })
        .finally(() => {
          setCapturingFeedback(false)
          setFeedbackModalOpen(true)
        })
    }, 250)
  }

  const showingAlert = Boolean(islandAlert)
  const showingLiveActivity = Boolean(liveActivity) && !showingAlert

  return (
    <div className="app-frame" ref={frameRef}>
      <div className="app-bg-image" aria-hidden="true" />
      <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
      <header
        ref={islandRef}
        className={`app-header dynamic-island${
          showingAlert ? ` is-expanded island-tone-${islandAlert!.tone}` : ''
        }${showingLiveActivity ? ' is-live-activity' : ''}${
          controlCenterOpen ? ' is-control-open' : ''
        }${isIslandBumping ? ' is-bumping' : ''}`}
      >
        {session && (
          <div
            className={`island-base-shell${showingAlert || showingLiveActivity ? ' is-hidden' : ''}`}
            aria-hidden={showingAlert || showingLiveActivity}
          >
            <div className="island-base-inner">
              <button
                type="button"
                className={`island-status-pill tone-${islandStatus.tone}${controlCenterOpen ? ' is-open' : ''}`}
                aria-expanded={controlCenterOpen}
                aria-controls="island-control-center"
                aria-label={`Centro de Control (${islandStatus.label})`}
                aria-keyshortcuts={IS_MAC_PLATFORM ? 'Meta+K' : 'Control+K'}
                tabIndex={showingAlert || showingLiveActivity ? -1 : 0}
                onClick={() => {
                  setControlCenterOpen((open) => !open)
                  if (islandAlert && !islandAlert.sticky) clearIslandAlert()
                }}
              >
                <span
                  key={`${backendLinkState}-${appStatus}-${showingAlert ? 'alert' : 'base'}`}
                  className="island-status-content"
                >
                  {backendLinkState === 'offline' ? (
                    <>
                      <SfIcon name="cloudSlash" size={14} className="island-net-icon tone-red" />
                      <span>Sin conexión</span>
                    </>
                  ) : backendLinkState === 'reconnecting' ? (
                    <>
                      <SfIcon name="cloudSlash" size={14} className="island-net-icon tone-amber" />
                      <span>Reconectando…</span>
                    </>
                  ) : appStatus === 'UNKNOWN' ? (
                    <>
                      <span className="island-warmup-spinner" aria-hidden="true" />
                      <span>{islandStatus.label}</span>
                    </>
                  ) : (
                    <>
                      <i className="traffic-dot" aria-hidden="true" />
                      <span>{islandStatus.label}</span>
                    </>
                  )}
                </span>
              </button>

              {(visionA11yActive || a11yIndicators.audioActive) && (
                <span className="island-a11y-cluster" aria-label="Accesibilidad activa">
                  {visionA11yActive && (
                    <span
                      className="island-a11y-icon"
                      title={visionA11yTooltip}
                      aria-label={visionA11yTooltip}
                    >
                      <SfIcon name="eye" size={13} />
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>
        )}

        <div
          className={`island-live-shell${showingLiveActivity ? ' is-open' : ''}`}
          aria-hidden={!showingLiveActivity}
        >
          {renderedLiveActivity && (
            <button
              type="button"
              key={`${renderedLiveActivity.id}-${renderedLiveActivity.state}`}
              className="island-live-trigger"
              aria-expanded={controlCenterOpen}
              aria-controls="island-control-center"
              tabIndex={showingLiveActivity ? 0 : -1}
              onClick={() => setControlCenterOpen((open) => !open)}
            >
              <span
                className={`island-live-icon-wrap tone-${
                  renderedLiveActivity.tone ??
                  (renderedLiveActivity.state === 'success'
                    ? 'green'
                    : renderedLiveActivity.state === 'error'
                      ? 'red'
                      : 'accent')
                }${renderedLiveActivity.state === 'running' ? ' is-running' : ''}`}
                aria-hidden="true"
              >
                <SfIcon name={renderedLiveActivity.icon} size={13} />
              </span>
              <span className="island-live-copy">
                <strong className="island-live-title">{renderedLiveActivity.title}</strong>
                {renderedLiveActivity.detail && (
                  <small className="island-live-detail">{renderedLiveActivity.detail}</small>
                )}
              </span>
              {renderedLiveActivity.state === 'running' && (
                <span className="island-live-trailing" aria-hidden="true">
                  {typeof renderedLiveActivity.progress === 'number' ? (
                    <span className="island-live-pct">
                      {Math.round(renderedLiveActivity.progress)}%
                    </span>
                  ) : (
                    <span className={`island-wave island-wave-${renderedLiveActivity.tone ?? 'accent'}`}>
                      <i /><i /><i />
                    </span>
                  )}
                </span>
              )}
            </button>
          )}
        </div>

        {showingLiveActivity && renderedLiveActivity?.state === 'running' && (
          <div
            className="island-live-progress-track"
            role="progressbar"
            aria-label={renderedLiveActivity.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
              typeof renderedLiveActivity.progress === 'number'
                ? Math.round(renderedLiveActivity.progress)
                : undefined
            }
          >
            <span
              className={`island-live-progress-fill tone-${renderedLiveActivity.tone ?? 'accent'}${
                typeof renderedLiveActivity.progress !== 'number' ? ' is-indeterminate' : ''
              }`}
              style={
                typeof renderedLiveActivity.progress === 'number'
                  ? { width: `${Math.max(2, renderedLiveActivity.progress)}%` }
                  : undefined
              }
            />
          </div>
        )}

        <div
          className={`island-activity-shell${showingAlert ? ' is-open' : ''}`}
          aria-hidden={!showingAlert}
        >
          {renderedIslandAlert && (
            <div key={renderedIslandAlert.id} className="island-activity" role="status" aria-live="polite">
              <button
                type="button"
                className="island-activity-trigger"
                tabIndex={showingAlert ? 0 : -1}
                onClick={() => {
                  if (renderedIslandAlert.route) navigate(renderedIslandAlert.route)
                  if (!renderedIslandAlert.sticky) clearIslandAlert()
                }}
              >
                <span
                  className={`island-pulse-badge island-badge-${renderedIslandAlert.tone} ${getIslandIconAnimClass(renderedIslandAlert.icon)}`}
                  aria-hidden="true"
                >
                  <SfIcon name={renderedIslandAlert.icon} size={13} />
                </span>
                <strong className="island-activity-label">{renderedIslandAlert.title}</strong>
              </button>
            </div>
          )}
        </div>

        {session && !controlCenterOpen && !showingAlert && !showingLiveActivity && (
          <span className="island-shortcut-tooltip" aria-hidden="true">
            <kbd>{ISLAND_SHORTCUT_LABEL}</kbd>
          </span>
        )}

        {session && (
          <section
            id="island-control-center"
            className={`island-control-center${controlCenterOpen ? ' is-open' : ''}`}
            aria-label="Centro de Control"
            aria-hidden={!controlCenterOpen}
          >
            {a11yPanelOpen ? (
              <div className="icc-subview" key="a11y-view">
                <button
                  type="button"
                  className="icc-subview-back"
                  tabIndex={controlCenterOpen ? 0 : -1}
                  onClick={() => setA11yPanelOpen(false)}
                >
                  <SfIcon name="chevronLeft" size={13} />
                  <span>Accesibilidad</span>
                </button>

                <div className="icc-a11y-subpanel" role="group" aria-label="Accesibilidad visual">
                  <span className="icc-a11y-title">Visión</span>

                  <div className="icc-vision-section">
                    <span className="icc-vision-label" id="icc-vision-theme-label">
                      Tema de visión
                    </span>
                    <div
                      className="icc-vision-grid"
                      role="radiogroup"
                      aria-labelledby="icc-vision-theme-label"
                    >
                      {VISION_THEMES.map((theme) => {
                        const isSelected = a11yIndicators.visionTheme === theme.id
                        return (
                          <button
                            key={theme.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            tabIndex={controlCenterOpen ? 0 : -1}
                            title={theme.description}
                            className={`icc-vision-option${isSelected ? ' is-active' : ''}`}
                            onClick={() => {
                              if (a11yIndicators.visionTheme === theme.id) return
                              setVisionTheme(theme.id)
                              showIslandAlert({
                                id: `vision-${Date.now()}`,
                                tone: 'accent',
                                icon: 'eye',
                                title: `Tema: ${theme.shortLabel}`,
                                detail: '',
                              }, 1500)
                            }}
                          >
                            <span className="icc-vision-head">
                              <span className="icc-vision-swatches" aria-hidden="true">
                                {theme.swatches.map((hex) => (
                                  <i
                                    key={hex}
                                    className="icc-vision-dot"
                                    style={{ background: hex }}
                                  />
                                ))}
                              </span>
                              <span className="icc-vision-name">{theme.label}</span>
                            </span>
                            <span className="icc-vision-hint">{theme.hint}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="icc-a11y-divider" aria-hidden="true" />

                  <div
                    className="icc-a11y-row"
                    title="Muestra formas distintas según el estado: ● Saludable, ▲ Degradado, ■ Caído y ○ Sin señal"
                  >
                    <label htmlFor="icc-a11y-shapes">Diferenciar sin color</label>
                    <button
                      id="icc-a11y-shapes"
                      type="button"
                      role="switch"
                      aria-checked={a11yIndicators.differentiateWithoutColor}
                      tabIndex={controlCenterOpen ? 0 : -1}
                      title="Muestra formas distintas según el estado: ● Saludable, ▲ Degradado, ■ Caído y ○ Sin señal"
                      className={`ios-toggle-switch${a11yIndicators.differentiateWithoutColor ? ' is-on' : ''}`}
                      onClick={() => {
                        const next = !a11yIndicators.differentiateWithoutColor
                        setDifferentiateWithoutColor(next)
                        showIslandAlert({
                          id: `shapes-${Date.now()}`,
                          tone: 'accent',
                          icon: 'eye',
                          title: next ? 'Formas' : 'Sin formas',
                          detail: '',
                        }, 1500)
                      }}
                    >
                      <span className="ios-toggle-knob" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="icc-main-view" key="main-view">
                <div className="icc-header">
                  <div className="icc-app-picker">
                    <span
                      className="icc-app-dot"
                      style={{ background: resolveAccentEntry(activeApp?.accentColor || DEFAULT_ACCENT_COLOR).darkHex }}
                      aria-hidden="true"
                    />
                    {apps.length > 1 ? (
                      <select
                        className="icc-app-select"
                        aria-label="Aplicación activa"
                        tabIndex={controlCenterOpen ? 0 : -1}
                        value={activeApp?.id ?? ''}
                        onChange={(event) => selectApp(event.target.value, event.currentTarget)}
                      >
                        {apps.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.name} · {app.environment}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="icc-app-static">
                        <strong>{activeApp?.name ?? 'HealOps'}</strong>
                        {activeApp?.environment && <small>{activeApp.environment}</small>}
                      </span>
                    )}
                  </div>

                  <div className="icc-header-meta">
                    <div className="icc-live-meta" title={pollingPaused ? 'Polling en pausa' : `WebSocket: ${wsStatus.label}`}>
                      <span className={`icc-ws-dot tone-${pollingPaused ? 'amber' : wsStatus.tone}`} aria-hidden="true" />
                      <span>{freshnessLabel}</span>
                    </div>
                    <kbd className="icc-shortcut-hint" title={`Atajo de teclado: ${ISLAND_SHORTCUT_LABEL}`}>
                      {ISLAND_SHORTCUT_LABEL}
                    </kbd>
                  </div>
                </div>

                {backendLinkState !== 'online' ? (
                  <div
                    className={`icc-offline-strip tone-${backendLinkState === 'offline' ? 'red' : 'amber'}`}
                    role="status"
                    aria-live="polite"
                  >
                    <div className="icc-offline-copy">
                      <SfIcon
                        name="cloudSlash"
                        size={14}
                        className={`island-net-icon tone-${backendLinkState === 'offline' ? 'red' : 'amber'}`}
                      />
                      <span>
                        {backendLinkState === 'offline'
                          ? 'Sin conexión con el servidor'
                          : 'Reconectando…'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="icc-retry-btn"
                      tabIndex={controlCenterOpen ? 0 : -1}
                      disabled={reloadingNow}
                      onClick={handleForceRefreshNow}
                    >
                      {reloadingNow ? 'Intentando…' : 'Reintentar'}
                    </button>
                  </div>
                ) : appStatus === 'UNKNOWN' ? (() => {
                  const totalSec = Math.max(5, Math.round(warmupEstimate?.estimatedTotalSeconds ?? 45))
                  const elapsedSec = Math.max(0, Math.round(warmupEstimate?.elapsedSeconds ?? 0))
                  const remainingSec = Math.max(
                    0,
                    Math.round(warmupEstimate?.remainingSeconds ?? Math.max(0, totalSec - elapsedSec)),
                  )
                  const pct = Math.min(
                    96,
                    Math.max(4, warmupEstimate?.progressPercent ?? Math.round((elapsedSec / totalSec) * 100)),
                  )
                  const samples = warmupEstimate?.historicalSamples ?? 0
                  const etaText = remainingSec > 0
                    ? `Primera muestra en ~${remainingSec} s`
                    : 'Recibiendo primera muestra…'
                  const detailTitle = samples > 0
                    ? `Basado en ${samples} ${samples === 1 ? 'arranque previo' : 'arranques previos'} (promedio ${totalSec} s)`
                    : `Estimación inicial (~${totalSec} s)`

                  return (
                    <div className="icc-warmup-strip" role="status" aria-live="polite" title={detailTitle}>
                      <div className="icc-warmup-row">
                        <span className="island-warmup-spinner" aria-hidden="true" />
                        <span className="icc-warmup-label">{etaText}</span>
                      </div>
                      <div
                        className="icc-warmup-progress-bar"
                        role="progressbar"
                        aria-label="Progreso estimado de primera muestra"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(pct)}
                      >
                        <span className="icc-warmup-progress-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  )
                })() : (
                  <div className="icc-telemetry-row" aria-label="Telemetría actual">
                    <div className="icc-metric-cell" title={`Umbral p95: ${appThresholds.p95Ms} ms`}>
                      <span className="icc-metric-label">p95</span>
                      <strong className={`icc-metric-value${p95Gauge.tone !== 'ok' ? ` tone-${p95Gauge.tone}` : ''}`}>
                        {islandTelemetry.p95Ms !== null ? `${Math.round(islandTelemetry.p95Ms)} ms` : '--'}
                      </strong>
                      <div className="icc-gauge-track" aria-hidden="true">
                        <span className={`icc-gauge-fill tone-${p95Gauge.tone}`} style={{ width: `${p95Gauge.pct}%` }} />
                      </div>
                    </div>

                    <div className="icc-metric-cell" title={`Umbral 5xx: ${(appThresholds.http5xxRate * 100).toFixed(1)}%`}>
                      <span className="icc-metric-label">5xx</span>
                      <strong
                        className={`icc-metric-value${errGauge.tone !== 'ok' ? ` tone-${errGauge.tone}` : ''}`}
                      >
                        {islandTelemetry.http5xxRate !== null
                          ? islandTelemetry.http5xxRate === 0
                            ? '0%'
                            : `${(islandTelemetry.http5xxRate * 100).toFixed(2)}%`
                          : '--'}
                      </strong>
                      <div className="icc-gauge-track" aria-hidden="true">
                        <span className={`icc-gauge-fill tone-${errGauge.tone}`} style={{ width: `${errGauge.pct}%` }} />
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`icc-metric-cell icc-metric-btn${
                        (islandTelemetry.activeIncidentCount ?? 0) > 0 ? ' has-alert' : ''
                      }`}
                      title="Ver incidentes"
                      tabIndex={controlCenterOpen ? 0 : -1}
                      onClick={() => {
                        setControlCenterOpen(false)
                        navigate('/incidents')
                      }}
                    >
                      <span className="icc-metric-label">Incidentes</span>
                      <strong className="icc-metric-value">
                        {islandTelemetry.activeIncidentCount !== null ? islandTelemetry.activeIncidentCount : '--'}
                      </strong>
                      <div className="icc-gauge-track" aria-hidden="true">
                        <span className={`icc-gauge-fill tone-${incGauge.tone}`} style={{ width: `${incGauge.pct}%` }} />
                      </div>
                    </button>
                  </div>
                )}

                {pendingApprovalsCount > 0 && (
                  <button
                    type="button"
                    className="icc-pending-alert"
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={() => {
                      setControlCenterOpen(false)
                      navigate('/incidents')
                    }}
                  >
                    <span className="icc-pending-icon" aria-hidden="true">
                      <SfIcon name="bolt" size={13} />
                    </span>
                    <span className="icc-pending-copy">
                      {pendingApprovalsCount}{' '}
                      {pendingApprovalsCount === 1
                        ? 'aprobación pendiente del modelo'
                        : 'aprobaciones pendientes del modelo'}
                    </span>
                    <SfIcon name="chevronLeft" size={12} className="icc-pending-chevron" />
                  </button>
                )}

                <div className="icc-monitoring-group" role="group" aria-label="Controles de monitoreo">
                  <div className="icc-tiles" role="group" aria-label="Controles rápidos">
                    <button
                      type="button"
                      className={`icc-tile${pollingPaused ? ' is-paused' : ''}`}
                      aria-pressed={pollingPaused}
                      tabIndex={controlCenterOpen ? 0 : -1}
                      onClick={() => {
                        const willPause = !pollingPaused
                        togglePollingPaused()
                        showIslandAlert({
                          id: `poll-${Date.now()}`,
                          tone: willPause ? 'amber' : 'green',
                          icon: willPause ? 'pause' : 'play',
                          title: willPause ? 'Pausado' : 'Reanudado',
                          detail: '',
                        }, 1500)
                      }}
                    >
                      <span className="icc-tile-icon" aria-hidden="true">
                        <SfIcon name={pollingPaused ? 'play' : 'pause'} size={16} />
                      </span>
                      <span className="icc-tile-label">{pollingPaused ? 'Reanudar' : 'Pausar'}</span>
                    </button>

                    <button
                      type="button"
                      className={`icc-tile${reloadingNow ? ' is-syncing' : ''}`}
                      tabIndex={controlCenterOpen ? 0 : -1}
                      onClick={handleForceRefreshNow}
                    >
                      <span className="icc-tile-icon" aria-hidden="true">
                        <SfIcon name="refresh" size={16} />
                      </span>
                      <span className="icc-tile-label">Recargar</span>
                    </button>

                    <button
                      type="button"
                      className="icc-tile"
                      disabled={!isAdmin}
                      tabIndex={controlCenterOpen ? 0 : -1}
                      onClick={() => {
                        setControlCenterOpen(false)
                        showIslandAlert({
                          id: `new-app-${Date.now()}`,
                          tone: 'accent',
                          icon: 'plus',
                          title: 'Nueva app',
                          detail: '',
                        }, 1500)
                        navigate('/settings?newApp=1')
                      }}
                    >
                      <span className="icc-tile-icon" aria-hidden="true">
                        <SfIcon name="plus" size={16} />
                      </span>
                      <span className="icc-tile-label">Nueva app</span>
                    </button>
                  </div>

                  <div className="icc-interval-row" role="group" aria-label="Intervalo de actualización">
                    {ISLAND_REFRESH_PRESETS.map((preset) => {
                      const selected = refreshSeconds === preset.seconds
                      return (
                        <button
                          key={preset.seconds}
                          type="button"
                          className={`icc-interval-pill${selected ? ' is-active' : ''}`}
                          tabIndex={controlCenterOpen ? 0 : -1}
                          disabled={!isAdmin || savingRefresh}
                          onClick={() => {
                            void setActiveAppRefreshSeconds(preset.seconds)
                            showIslandAlert({
                              id: `interval-${preset.seconds}-${Date.now()}`,
                              tone: 'accent',
                              icon: 'clock',
                              title: preset.label,
                              detail: '',
                            }, 1500)
                          }}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="icc-appearance-footer" role="group" aria-label="Interfaz">
              <span className="icc-section-label">Interfaz</span>
              <div className="icc-appearance-controls">
                <div className="icc-appearance-left">
                  <ColorSchemeToggle tabIndex={controlCenterOpen ? 0 : -1} />
                  <button
                    type="button"
                    className={`icc-a11y-btn${a11yPanelOpen || visionA11yActive ? ' is-active' : ''}`}
                    aria-label="Accesibilidad"
                    title="Accesibilidad"
                    aria-expanded={a11yPanelOpen}
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={() => setA11yPanelOpen((open) => !open)}
                  >
                    <SfIcon name="accessibility" size={14} />
                  </button>
                  <button
                    type="button"
                    className={`icc-a11y-btn${capturingFeedback ? ' is-active' : ''}`}
                    aria-label="Feedback de HealOps"
                    title="Feedback de HealOps"
                    disabled={capturingFeedback}
                    tabIndex={controlCenterOpen ? 0 : -1}
                    onClick={handleOpenFeedback}
                  >
                    <SfIcon name="bubble" size={14} />
                  </button>
                </div>
                {isAdmin && activeApp && (
                  <div className="icc-accent-swatches" role="group" aria-label="Color de acento">
                    {APP_ACCENT_COLORS.map((swatch) => {
                      const selected = resolveAccentEntry(activeApp.accentColor || DEFAULT_ACCENT_COLOR).hex === swatch.hex
                      return (
                        <button
                          key={swatch.hex}
                          type="button"
                          className={`icc-accent-dot${selected ? ' is-selected' : ''}`}
                          style={{ background: swatch.darkHex }}
                          disabled={savingColor}
                          tabIndex={controlCenterOpen ? 0 : -1}
                          aria-label={`Color ${swatch.label}`}
                          title={swatch.label}
                          onClick={(event) => {
                            void setActiveAppAccentColor(swatch.hex, event.currentTarget)
                            showIslandAlert({
                              id: `accent-${swatch.hex}-${Date.now()}`,
                              tone: 'accent',
                              icon: 'sliders',
                              title: swatch.label,
                              detail: '',
                            }, 1500)
                          }}
                        />
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </header>
      <div className={`workspace${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}>
        <nav
          className={`primary-nav${sidebarCollapsed ? ' is-collapsed' : ''}`}
          aria-label="Secciones principales"
        >
          <div className="aside-brand-slot">
            <div className="aside-brand-left">
              <span className="brand-mark" aria-hidden="true">
                <SfIcon name="healopsMark" size={17} />
              </span>
              <h1 className="aside-brand-title">HealOps</h1>
            </div>
            <div className="aside-brand-actions">
              <button
                type="button"
                className="aside-collapse-btn"
                data-tooltip={sidebarCollapsed ? 'Expandir' : 'Contraer'}
                title={sidebarCollapsed ? 'Expandir (Ctrl+B)' : 'Contraer (Ctrl+B)'}
                aria-label={sidebarCollapsed ? 'Expandir barra lateral' : 'Contraer barra lateral'}
                aria-expanded={!sidebarCollapsed}
                onClick={toggleSidebar}
              >
                <SfIcon
                  name="chevronLeft"
                  size={13}
                  className={sidebarCollapsed ? 'is-flipped' : undefined}
                />
              </button>
            </div>
          </div>
          <div className="aside-profile-divider" role="separator" />
          <div className="aside-nav-group">
            {NAV_GROUPS.map((group) => {
              const items = visibleDestinations.filter((item) => item.group === group.key)
              if (items.length === 0) return null
              return { group, items }
            })
              .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
              .map(({ group, items }, groupIndex) => (
                <div key={group.key} className="aside-nav-section">
                  {groupIndex > 0 && (
                    <div className="aside-section-divider" role="separator" />
                  )}
                  <span className="aside-section-label" aria-hidden={sidebarCollapsed}>
                    {group.label}
                  </span>
                  {items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.end}
                      data-tooltip={item.label}
                      aria-label={item.label}
                      className={({ isActive }) => `nav-link${isActive ? ' nav-active' : ''}`}
                    >
                      <span className="nav-icon" aria-hidden="true">
                        <SfIcon name={item.icon} size={18} />
                      </span>
                      <span className="nav-link-label">{item.label}</span>
                      {item.to === '/incidents' && !location.pathname.startsWith('/incidents') && (incidentBadgeCount > 0 || unreadIncidentDot || appStatus === 'DEGRADED' || appStatus === 'DOWN') && (
                        incidentBadgeCount > 0 && !sidebarCollapsed ? (
                          <span
                            className="nav-incident-badge"
                            aria-label={`${incidentBadgeCount} incidentes activos`}
                            title={`${incidentBadgeCount} incidentes activos`}
                          >
                            {incidentBadgeCount > 99 ? '99+' : incidentBadgeCount}
                          </span>
                        ) : (
                          <span
                            className="nav-incident-dot"
                            aria-label="Incidente detectado"
                            title="Incidente detectado"
                          />
                        )
                      )}
                    </NavLink>
                  ))}
                </div>
              ))}
          </div>
          {session && (
            <>
              <div className="aside-profile-divider aside-bottom-divider" role="separator" />
              <div className="aside-account-row" ref={profileMenuRef}>
                <button
                  type="button"
                  data-tooltip={displayName}
                  className={`aside-profile-link${location.pathname === '/profile' ? ' nav-active' : ''}${profileMenuOpen ? ' is-open' : ''}`}
                  aria-haspopup="dialog"
                  aria-expanded={profileMenuOpen}
                  aria-label={`${fullName || displayName} (${roleDisplayName})`}
                  onClick={() => setProfileMenuOpen((open) => !open)}
                >
                  <span className="aside-profile-avatar" aria-hidden="true">
                    {profile.avatarUrl && !asideAvatarBroken ? (
                      <img
                        src={profile.avatarUrl}
                        alt=""
                        className="aside-avatar-img"
                        onError={() => setAsideAvatarBroken(true)}
                      />
                    ) : (
                      <SfIcon name="personCircle" size={21} />
                    )}
                  </span>
                  <span className="aside-profile-text">
                    <strong className="aside-profile-name">{displayName}</strong>
                    <small className="aside-profile-role">{roleDisplayName}</small>
                  </span>
                  {canSwitchPreviewRole && previewRole && (
                    <span
                      className="aside-viewas-eye is-previewing"
                      title={`Como ${previewRoleLabel} (clic para cambiar)`}
                      aria-hidden="true"
                    >
                      <SfIcon name="eye" size={14} />
                    </span>
                  )}
                </button>

                {profileMenuOpen && (
                  <div className="aside-profile-popover" role="dialog" aria-label="Cuenta">
                    <button
                      type="button"
                      className="aside-popover-profile-btn"
                      onClick={() => {
                        setProfileMenuOpen(false)
                        navigate('/profile')
                      }}
                    >
                      <span className="aside-popover-profile-copy">
                        <strong>{fullName || displayName}</strong>
                        <small>Ver perfil</small>
                      </span>
                      <SfIcon name="chevronLeft" size={13} className="aside-popover-chevron" />
                    </button>

                    {canSwitchPreviewRole && (
                      <>
                        <div className="aside-popover-divider" role="separator" />
                        <div className="aside-viewas-section" role="group" aria-label="Ver como">
                          <span className="aside-viewas-label">Ver como</span>
                          <div className="aside-viewas-pills">
                            {([
                              { role: null, label: formatRoleLabel('DESARROLLADOR'), reaction: formatRoleLabel('DESARROLLADOR') },
                              { role: 'ADMIN' as const, label: formatRoleLabel('ADMIN'), reaction: `Como ${formatRoleLabel('ADMIN')}` },
                              { role: 'OPERADOR' as const, label: formatRoleLabel('OPERADOR'), reaction: `Como ${formatRoleLabel('OPERADOR')}` },
                            ]).map((opt) => {
                              const active = (previewRole ?? null) === opt.role
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  className={`aside-viewas-pill${active ? ' is-active' : ''}`}
                                  aria-pressed={active}
                                  onClick={() => {
                                    setPreviewRole(opt.role)
                                    setProfileMenuOpen(false)
                                    showIslandAlert({
                                      id: `viewas-${opt.label}-${Date.now()}`,
                                      tone: 'accent',
                                      icon: 'eye',
                                      title: opt.reaction,
                                      detail: '',
                                    }, 1500)
                                  }}
                                >
                                  <span>{opt.label}</span>
                                  {active && (
                                    <SfIcon name="checkmark" size={13} className="aside-viewas-check" />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      </>
                    )}

                    <div className="aside-popover-divider" role="separator" />

                    <button
                      type="button"
                      className="aside-popover-logout-btn"
                      onClick={() => {
                        setProfileMenuOpen(false)
                        void signOut()
                      }}
                    >
                      <SfIcon name="logout" size={15} />
                      <span>Cerrar sesión</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </nav>
        <main id="main-content" className="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>

      <FeedbackModal
        open={feedbackModalOpen}
        screenshotDataUrl={feedbackScreenshot}
        accentColor={resolveAccentEntry(activeApp?.accentColor || DEFAULT_ACCENT_COLOR).hex}
        onRemoveScreenshot={() => setFeedbackScreenshot(null)}
        onClose={() => {
          setFeedbackModalOpen(false)
          setFeedbackScreenshot(null)
        }}
        onSubmitted={() => {
          setFeedbackModalOpen(false)
          setFeedbackScreenshot(null)
          showIslandAlert({
            id: `feedback-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Enviado',
            detail: '',
          }, 1500)
        }}
      />
    </div>
  )
}
