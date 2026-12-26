import { NavLink, Outlet, useNavigate } from 'react-router'
import { useEffect, useRef, useState } from 'react'
import { NotificationCenter } from '../notifications/NotificationCenter'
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

const destinations: Array<{ to: string; label: string; icon: SfIconName; end?: boolean }> = [
  { to: '/', label: 'Inicio', icon: 'house', end: true },
  { to: '/services', label: 'Servicios', icon: 'server' },
  { to: '/incidents', label: 'Incidentes', icon: 'clock' },
  { to: '/rules', label: 'Reglas', icon: 'sliders' },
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
  const { session, signOut } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const { lastEvent, connection } = useLiveEvents()
  const [asideAvatarBroken, setAsideAvatarBroken] = useState(false)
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
    showIslandAlert({
      id: `${lastEvent.incidentId}-${lastEvent.occurredAt}`,
      tone: isResolved ? 'green' : isCritical ? 'red' : 'amber',
      icon: isResolved ? 'checkmarkCircle' : isCritical ? 'bolt' : 'exclamation',
      title: isResolved ? 'Incidente resuelto' : isCritical ? 'Incidente detectado' : 'Incidente actualizado',
      detail: `Estado ${status.toLowerCase().replace(/_/g, ' ')}`,
      route: `/incidents/${lastEvent.incidentId}`,
    })
  }, [lastEvent])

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
      <header className={`app-header dynamic-island${islandAlert ? ` is-expanded island-tone-${islandAlert.tone}` : ''}`}>
        <ColorSchemeToggle />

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

        {session && <NotificationCenter />}
      </header>
      <div className="workspace">
        <nav className="primary-nav" aria-label="Secciones principales">
          <div className="aside-brand-slot">
            <div className="aside-brand-left">
              <span className="brand-mark" aria-hidden="true">
                <SfIcon name="healopsMark" size={17} />
              </span>
              <h1 className="aside-brand-title">HealOps</h1>
            </div>
            {session && <NavbarAppSwitcher isAdmin={session.role === 'ADMIN'} />}
          </div>
          <div className="aside-profile-divider" role="separator" />
          {destinations.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link${isActive ? ' nav-active' : ''}`}
            >
              <span className="nav-icon" aria-hidden="true">
                <SfIcon name={item.icon} size={18} />
              </span>
              <span>{item.label}</span>
            </NavLink>
          ))}
          {session && (
            <>
              <div className="aside-profile-divider" role="separator" />
              <div className="aside-account-row">
                <NavLink
                  to="/profile"
                  className={({ isActive }) => `aside-profile-link${isActive ? ' nav-active' : ''}`}
                  title={`${fullName || displayName} (${session.role === 'ADMIN' ? 'Administrador' : 'Operador'})`}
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
                  aria-label="Salir"
                  title="Salir"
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
