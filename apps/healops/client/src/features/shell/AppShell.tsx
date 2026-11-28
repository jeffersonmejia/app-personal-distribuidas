import { NavLink, Outlet } from 'react-router'
import { useState } from 'react'
import { NotificationCenter } from '../notifications/NotificationCenter'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'
import { applyColorScheme, type ColorScheme } from '../../shared/theme/initializeTheme'

const destinations = [
  { to: '/', label: 'Inicio', icon: 'home', end: true },
  { to: '/services', label: 'Servicios', icon: 'services' },
  { to: '/incidents', label: 'Incidentes', icon: 'incidents' },
  { to: '/ai', label: 'IA', icon: 'intelligence' },
  { to: '/settings', label: 'Ajustes', icon: 'settings' },
]

function NavigationIcon({ name }: { name: string }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (name) {
    case 'home': return <svg viewBox="0 0 24 24" width="20" height="20" {...common}><path d="m3.5 10 8.5-7 8.5 7" /><path d="M5.5 9v11h13V9M9.5 20v-6h5v6" /></svg>
    case 'services': return <svg viewBox="0 0 24 24" width="20" height="20" {...common}><rect x="3.5" y="4" width="17" height="6" rx="2" /><rect x="3.5" y="14" width="17" height="6" rx="2" /><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6" /></svg>
    case 'incidents': return <svg viewBox="0 0 24 24" width="20" height="20" {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></svg>
    case 'intelligence': return <svg viewBox="0 0 24 24" width="20" height="20" {...common}><path d="m12 2 1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8L12 2Z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" /></svg>
    default: return <svg viewBox="0 0 24 24" width="20" height="20" {...common}><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="8" /></svg>
  }
}

function ColorSchemeToggle() {
  const [scheme, setScheme] = useState<ColorScheme>(
    document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light',
  )
  const toggle = () => {
    const next: ColorScheme = scheme === 'light' ? 'dark' : 'light'
    applyColorScheme(next)
    setScheme(next)
    try {
      localStorage.setItem('aiops.color-scheme', next)
    } catch {
      // Keep the active theme for this page even when preference storage is unavailable.
    }
  }
  return <button className="button button-secondary theme-toggle" type="button" aria-label="Tema oscuro"
    aria-pressed={scheme === 'dark'} onClick={toggle}>
    Oscuro
  </button>
}

export function AppShell() {
  const { session, signOut } = useAuth()
  const { connection } = useLiveEvents()
  return <div className="app-frame">
    <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
    <header className="app-header">
      <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">H</span><div><h1 className="brand-title">HealOps</h1><span>Operaciones distribuidas</span></div></div>
      <div className="header-actions"><ColorSchemeToggle /><span className={`connection-state connection-${connection}`} role="status" aria-live="polite" aria-atomic="true"><i aria-hidden="true" />{connection === 'connected' ? 'Eventos en vivo' : connection === 'offline' ? 'Sin sesión en vivo' : connection === 'connecting' ? 'Conectando' : 'Reconectando'}</span>
        {session && <><NotificationCenter /><span className="user-chip">{session.username}<small>{session.role}</small></span><button className="button button-quiet" onClick={() => void signOut()}>Salir</button></>}
      </div>
    </header>
    <div className="workspace"><nav className="primary-nav" aria-label="Secciones principales">
      {destinations.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? ' nav-active' : ''}`}><span className="nav-icon" aria-hidden="true"><NavigationIcon name={item.icon} /></span><span>{item.label}</span></NavLink>)}
    </nav>
      <main id="main-content" className="main-content" tabIndex={-1}><Outlet /></main>
    </div>
  </div>
}
