import { NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getIncidents, getOverview, request } from '../../shared/api/client'
import type { ObservationState } from '../../shared/api/contracts'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  toggleColorSchemeWithCircle,
  type ColorScheme,
} from '../../shared/theme/initializeTheme'
import { attachLiquidSliders } from '../../shared/ui/liquidSlider'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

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
  { label: '3 s', seconds: 3 },
  { label: '1 min', seconds: 60 },
  { label: '5 min', seconds: 300 },
  { label: '15 min', seconds: 900 },
] as const

function formatIslandStatus(status: ObservationState): { label: string; tone: 'green' | 'amber' | 'red' | 'gray' } {
  if (status === 'UP') return { label: 'Saludable', tone: 'green' }
  if (status === 'DEGRADED') return { label: 'Degradado', tone: 'amber' }
  if (status === 'DOWN') return { label: 'Caído', tone: 'red' }
  return { label: 'Sin señal', tone: 'gray' }
}

function formatIslandInterval(seconds: number): string {
  if (seconds < 60) return `${seconds} s`
  if (seconds % 60 === 0) return `${seconds / 60} min`
  return `${seconds} s`
}

const destinations: Array<{ to: string; label: string; icon: SfIconName; end?: boolean }> = [
  { to: '/', label: 'Inicio', icon: 'house', end: true },
  { to: '/services', label: 'Topología', icon: 'server' },
  { to: '/incidents', label: 'Incidentes', icon: 'clock' },
  { to: '/settings', label: 'Ajustes', icon: 'gear' },
]

function ColorSchemeToggle() {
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

function NavbarAppSwitcher({ isAdmin }: { isAdmin: boolean }) {
  const navigate = useNavigate()
  const { apps, activeApp, savingColor, selectApp, setActiveAppAccentColor } = useActiveApplication()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  const handleSelect = (nextId: string, origin?: HTMLElement | null) => {
    const chosen = apps.find((a) => a.id === nextId)
    selectApp(nextId, origin)
    setOpen(false)
    if (chosen) {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `app-switch-${chosen.id}-${Date.now()}`,
          tone: 'accent',
          icon: 'server',
          title: chosen.name,
          detail: `Aplicación activa (${chosen.environment})`,
        },
      }))
    }
  }

  const handleAccentPick = async (hex: string, origin?: HTMLElement | null) => {
    const swatch = APP_ACCENT_COLORS.find((s) => s.hex === hex)
    await setActiveAppAccentColor(hex, origin)
    if (swatch) {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `accent-${hex}-${Date.now()}`,
          tone: 'accent',
          icon: 'sliders',
          title: `Tema ${swatch.label}`,
          detail: 'Color actualizado',
        },
      }))
    }
  }

  return (
    <div className="navbar-app-switcher aside-app-switcher" ref={wrapRef}>
      <button
        type="button"
        className="ios-app-trigger aside-app-icon-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Seleccionar aplicación supervisada"
        title={activeApp ? `Aplicación activa: ${activeApp.name}` : 'Seleccionar aplicación'}
        onClick={() => setOpen((value) => !value)}
      >
        <SfIcon name="server" size={15} className="aside-app-switcher-icon" />
      </button>

      {open && (
        <div className="ios-app-menu aside-app-menu" role="menu" aria-label="Aplicaciones supervisadas">
          <div className="ios-app-menu-list">
            {apps.length === 0 ? (
              <p className="ios-app-menu-empty">Sin aplicaciones configuradas</p>
            ) : (
              apps.map((app) => {
                const isSelected = app.id === activeApp?.id
                return (
                  <button
                    key={app.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isSelected}
                    className={`ios-app-menu-item${isSelected ? ' is-selected' : ''}`}
                    onClick={(event) => handleSelect(app.id, event.currentTarget)}
                  >
                    <span className="ios-app-menu-check" aria-hidden="true">
                      {isSelected && <SfIcon name="checkmark" size={14} />}
                    </span>
                    <span
                      className="app-color-dot"
                      style={{ background: app.accentColor || DEFAULT_ACCENT_COLOR }}
                      aria-hidden="true"
                    />
                    <span className="ios-app-menu-copy">
                      <strong>{app.name}</strong>
                      <small>{app.environment}</small>
                    </span>
                  </button>
                )
              })
            )}
          </div>

          {isAdmin && activeApp && (
            <>
              <div className="ios-app-menu-divider" role="separator" />
              <div className="ios-app-color-section">
                <span className="ios-app-color-label">Color de {activeApp.name}</span>
                <div className="app-color-swatches" role="group" aria-label="Color de la aplicación">
                  {APP_ACCENT_COLORS.map((swatch) => {
                    const active = (activeApp.accentColor || DEFAULT_ACCENT_COLOR).toUpperCase() === swatch.hex
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        className={`app-color-swatch${active ? ' is-active' : ''}`}
                        style={{ '--swatch-color': swatch.hex } as React.CSSProperties}
                        title={swatch.label}
                        aria-label={`Color ${swatch.label}`}
                        aria-pressed={active}
                        disabled={savingColor}
                        onClick={(event) => void handleAccentPick(swatch.hex, event.currentTarget)}
                      />
                    )
                  })}
                </div>
              </div>
            </>
          )}

          {isAdmin && (
            <>
              <div className="ios-app-menu-divider" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="ios-app-menu-item ios-app-menu-add"
                onClick={() => {
                  setOpen(false)
                  navigate('/settings?newApp=1')
                }}
              >
                <span className="ios-app-menu-check" aria-hidden="true">
                  <SfIcon name="plus" size={14} />
                </span>
                <strong>Agregar aplicación</strong>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()
  const { session, signOut } = useAuth()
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
  const { lastEvent, connection } = useLiveEvents()
  const [asideAvatarBroken, setAsideAvatarBroken] = useState(false)
  const { refreshSeconds, refreshMs, savingRefresh, setActiveAppRefreshSeconds } = useActiveApplication()
  const [appStatus, setAppStatus] = useState<ObservationState>('UNKNOWN')
  const [incidentBadgeCount, setIncidentBadgeCount] = useState<number>(0)
  const [unreadIncidentDot, setUnreadIncidentDot] = useState<boolean>(false)
  const [refreshOpen, setRefreshOpen] = useState(false)
  const islandRef = useRef<HTMLElement>(null)
  const isAdmin = session?.role === 'ADMIN'
  const islandStatus = formatIslandStatus(appStatus)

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

  useEffect(() => {
    if (!session) return
    let active = true
    const fetchStatus = () => {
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
        if (!active) return
        if (overview) setAppStatus(overview.collectionStatus)
        if (location.pathname.startsWith('/incidents')) {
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
    }
    fetchStatus()
    const id = window.setInterval(fetchStatus, Math.max(3000, Math.min(refreshMs, 10_000)))
    return () => {
      active = false
      window.clearInterval(id)
    }
  }, [session, refreshMs, lastEvent, location.pathname])

  useEffect(() => {
    const onStatusUpdated = (event: Event) => {
      const next = (event as CustomEvent<ObservationState>).detail
      if (next) setAppStatus(next)
    }
    window.addEventListener('healops:status-updated', onStatusUpdated)
    return () => window.removeEventListener('healops:status-updated', onStatusUpdated)
  }, [])

  useEffect(() => {
    if (!refreshOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRefreshOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (islandRef.current && !islandRef.current.contains(event.target as Node)) {
        setRefreshOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [refreshOpen])
  const [islandAlert, setIslandAlert] = useState<IslandAlert | null>(null)
  const [renderedIslandAlert, setRenderedIslandAlert] = useState<IslandAlert | null>(null)
  const islandTimerRef = useRef<number | null>(null)
  const islandExitRef = useRef<number | null>(null)
  const displayName = getDisplayFirstName(profile, session?.username)
  const fullName = [profile.firstNames, profile.lastNames].filter(Boolean).join(' ')
  const frameRef = useRef<HTMLDivElement>(null)

  const clearIslandAlert = () => {
    setIslandAlert(null)
    if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
    islandExitRef.current = window.setTimeout(() => {
      setRenderedIslandAlert(null)
      islandExitRef.current = null
    }, 440)
  }

  const showIslandAlert = (alert: IslandAlert, durationMs = 9000) => {
    if (islandExitRef.current !== null) {
      window.clearTimeout(islandExitRef.current)
      islandExitRef.current = null
    }
    setIslandAlert(alert)
    setRenderedIslandAlert(alert)
    if (islandTimerRef.current !== null) window.clearTimeout(islandTimerRef.current)
    if (!alert.sticky) {
      islandTimerRef.current = window.setTimeout(() => {
        setIslandAlert((current) => {
          if (current?.id === alert.id) {
            if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
            islandExitRef.current = window.setTimeout(() => {
              setRenderedIslandAlert((shown) => (shown?.id === alert.id ? null : shown))
              islandExitRef.current = null
            }, 440)
            return null
          }
          return current
        })
        islandTimerRef.current = null
      }, durationMs)
    }
  }

  useEffect(() => {
    return () => {
      if (islandTimerRef.current !== null) window.clearTimeout(islandTimerRef.current)
      if (islandExitRef.current !== null) window.clearTimeout(islandExitRef.current)
    }
  }, [])

  useEffect(() => {
    const onThemeChanged = (event: Event) => {
      const detail = (event as CustomEvent<ColorScheme>).detail
      if (detail === 'light' || detail === 'dark') {
        showIslandAlert({
          id: `scheme-${detail}-${Date.now()}`,
          tone: 'accent',
          icon: detail === 'dark' ? 'moon' : 'sun',
          title: detail === 'dark' ? 'Modo oscuro' : 'Modo claro',
          detail: 'Apariencia actualizada',
        }, 3200)
      }
    }
    window.addEventListener('srap:theme-changed', onThemeChanged)
    return () => window.removeEventListener('srap:theme-changed', onThemeChanged)
  }, [])

  useEffect(() => {
    const onIslandEvent = (event: Event) => {
      const detail = (event as CustomEvent<IslandAlert | null>).detail
      if (!detail) {
        setIslandAlert(null)
        return
      }
      showIslandAlert(detail)
    }
    window.addEventListener('healops:island', onIslandEvent)
    return () => window.removeEventListener('healops:island', onIslandEvent)
  }, [])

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
    if (connection === 'reconnecting') {
      showIslandAlert({
        id: 'ws-reconnecting',
        tone: 'amber',
        icon: 'waveform',
        title: 'Reconectando telemetría',
        detail: 'Restableciendo conexión',
        sticky: true,
      })
    } else if (connection === 'connected') {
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

  return (
    <div className="app-frame" ref={frameRef}>
      <div className="app-bg-image" aria-hidden="true" />
      <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
      <header
        ref={islandRef}
        className={`app-header dynamic-island${islandAlert ? ` is-expanded island-tone-${islandAlert.tone}` : ''}${refreshOpen ? ' is-refresh-open' : ''}`}
      >
        <ColorSchemeToggle />

        {session && (
          <span className={`island-status-pill tone-${islandStatus.tone}`} aria-label={`Estado actual: ${islandStatus.label}`}>
            <i className="traffic-dot" aria-hidden="true" />
            <span>{islandStatus.label}</span>
          </span>
        )}

        <div
          className={`island-activity-shell${islandAlert ? ' is-open' : ''}`}
          aria-hidden={!islandAlert}
        >
          {renderedIslandAlert && (
            <div key={renderedIslandAlert.id} className="island-activity" role="status" aria-live="polite">
              <button
                type="button"
                className="island-activity-trigger"
                tabIndex={islandAlert ? 0 : -1}
                onClick={() => {
                  if (renderedIslandAlert.route) navigate(renderedIslandAlert.route)
                  if (!renderedIslandAlert.sticky) clearIslandAlert()
                }}
              >
                <span className={`island-pulse-badge island-badge-${renderedIslandAlert.tone}`} aria-hidden="true">
                  <SfIcon name={renderedIslandAlert.icon} size={13} />
                </span>
                <span className="island-activity-copy">
                  <strong>{renderedIslandAlert.title}</strong>
                  <small>{renderedIslandAlert.detail}</small>
                </span>
                <span className={`island-wave island-wave-${renderedIslandAlert.tone}`} aria-hidden="true">
                  <i /><i /><i /><i />
                </span>
              </button>
              {!renderedIslandAlert.sticky && (
                <button
                  type="button"
                  className="island-dismiss-btn"
                  aria-label="Cerrar aviso"
                  tabIndex={islandAlert ? 0 : -1}
                  onClick={clearIslandAlert}
                >
                  ×
                </button>
              )}
            </div>
          )}
        </div>

        {session && (
          <>
            <button
              type="button"
              className={`island-clock-btn${refreshOpen ? ' is-open' : ''}`}
              aria-expanded={refreshOpen}
              aria-label={`Ajustar intervalo de actualización (${formatIslandInterval(refreshSeconds)})`}
              title={`Actualizar cada ${formatIslandInterval(refreshSeconds)}`}
              onClick={() => {
                setRefreshOpen((open) => !open)
                if (islandAlert && !islandAlert.sticky) clearIslandAlert()
              }}
            >
              <SfIcon name="clock" size={14} />
            </button>

            <div className={`island-refresh-shell${refreshOpen ? ' is-open' : ''}`} aria-hidden={!refreshOpen}>
              <div className="island-refresh-options" role="group" aria-label="Intervalo de actualización">
                {ISLAND_REFRESH_PRESETS.map((preset) => {
                  const selected = refreshSeconds === preset.seconds
                  return (
                    <button
                      key={preset.seconds}
                      type="button"
                      className={`island-refresh-option${selected ? ' is-active' : ''}`}
                      tabIndex={refreshOpen ? 0 : -1}
                      disabled={!isAdmin || savingRefresh}
                      onClick={() => {
                        void setActiveAppRefreshSeconds(preset.seconds)
                        setRefreshOpen(false)
                      }}
                    >
                      {preset.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </>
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
              {session && !sidebarCollapsed && <NavbarAppSwitcher isAdmin={session.role === 'ADMIN'} />}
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
            {destinations.map((item) => (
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
          {session && (
            <>
              <div className="aside-profile-divider aside-bottom-divider" role="separator" />
              <div className="aside-account-row">
                <NavLink
                  to="/profile"
                  data-tooltip={displayName}
                  className={({ isActive }) => `aside-profile-link${isActive ? ' nav-active' : ''}`}
                  aria-label={`${fullName || displayName} (${session.role === 'ADMIN' ? 'Administrador' : 'Operador'})`}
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
                    <small className="aside-profile-role">{session.role === 'ADMIN' ? 'Administrador' : 'Operador'}</small>
                  </span>
                </NavLink>
                <button
                  className="icon-button aside-logout-btn logout-btn"
                  type="button"
                  data-tooltip="Cerrar sesión"
                  aria-label="Salir"
                  onClick={() => void signOut()}
                >
                  <SfIcon name="logout" size={17} />
                </button>
              </div>
            </>
          )}
        </nav>
        <main id="main-content" className="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
