import { NavLink, Outlet, useNavigate } from 'react-router'
import { useEffect, useRef, useState } from 'react'
import { NotificationCenter } from '../notifications/NotificationCenter'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import {
  APP_ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  toggleColorSchemeWithCircle,
  type ColorScheme,
} from '../../shared/theme/initializeTheme'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'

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
    selectApp(nextId, origin)
    setOpen(false)
  }

  const handleAccentPick = async (hex: string, origin?: HTMLElement | null) => {
    await setActiveAppAccentColor(hex, origin)
  }

  return (
    <div className="navbar-app-switcher" ref={wrapRef}>
      <button
        type="button"
        className="ios-app-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Seleccionar aplicación supervisada"
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className="app-color-dot"
          style={{ background: activeApp?.accentColor ?? DEFAULT_ACCENT_COLOR }}
          aria-hidden="true"
        />
        <span className="ios-app-trigger-label">{activeApp ? activeApp.name : 'Aplicaciones'}</span>
        <SfIcon name="chevronUpDown" size={13} className="ios-app-chevron" />
      </button>

      {open && (
        <div className="ios-app-menu" role="menu" aria-label="Aplicaciones supervisadas">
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
  const { session, signOut } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const displayName = getDisplayFirstName(profile, session?.username)
  const fullName = [profile.firstNames, profile.lastNames].filter(Boolean).join(' ')
  return (
    <div className="app-frame">
      <div className="app-bg-image" aria-hidden="true" />
      <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
      <header className="app-header">
        <div className="header-left">
          <div className="brand-lockup">
            <span className="brand-mark" aria-hidden="true">
              <SfIcon name="healopsMark" size={18} />
            </span>
            <h1 className="brand-title">HealOps</h1>
          </div>
        </div>
        <div className="header-actions">
          <ColorSchemeToggle />
          {session && (
            <>
              <NotificationCenter />
              <NavbarAppSwitcher isAdmin={session.role === 'ADMIN'} />
              <button
                className="icon-button header-icon-btn logout-btn"
                type="button"
                aria-label="Salir"
                title="Salir"
                onClick={() => void signOut()}
              >
                <SfIcon name="logout" size={17} />
              </button>
            </>
          )}
        </div>
      </header>
      <div className="workspace">
        <nav className="primary-nav" aria-label="Secciones principales">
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
              <NavLink
                to="/profile"
                className={({ isActive }) => `aside-profile-link${isActive ? ' nav-active' : ''}`}
                title={`${fullName || displayName} (${session.role === 'ADMIN' ? 'Admin' : 'Operador'})`}
              >
                <span className="aside-profile-avatar" aria-hidden="true">
                  <SfIcon name="personCircle" size={26} />
                </span>
                <span className="aside-profile-text">
                  <strong className="aside-profile-name">{displayName}</strong>
                  <small className="aside-profile-role">{session.role === 'ADMIN' ? 'Admin' : 'Operador'}</small>
                </span>
              </NavLink>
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
