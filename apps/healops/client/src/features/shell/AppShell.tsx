import { NavLink, Outlet } from 'react-router'
import { useState } from 'react'
import { useAuth } from '../auth/AuthContext'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { applyColorScheme, type ColorScheme } from '../../shared/theme/initializeTheme'
import './sidebar.css'

const destinations = [
  { to: '/', label: 'Contenedores', icon: 'server' as const, section: 'Monitoreo' },
  { to: '/security', label: 'Firewall y tráfico', icon: 'shield' as const, section: 'Seguridad' },
  { to: '/recovery', label: 'Autorrecuperación', icon: 'workflow' as const, section: 'Disponibilidad' },
]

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
    <SystemIcon name="moon" size={18} /><span>Tema</span>
  </button>
}

export function AppShell() {
  const { session, signOut } = useAuth()
  return <div className="app-frame">
    <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
    <header className="app-header">
      <div className="brand-lockup"><span className="brand-mark" aria-hidden="true"><SystemIcon name="workflow" /></span><h1 className="brand-title">HealOps</h1></div>
      <div className="header-actions"><ColorSchemeToggle />
        {session && <><span className="user-chip">{session.username}</span><button className="button button-quiet" onClick={() => void signOut()}><SystemIcon name="exit" size={18} />Salir</button></>}
      </div>
    </header>
    <div className="workspace operations-workspace"><aside className="app-sidebar" aria-label="Secciones de HealOps">
      {destinations.map((item) => <nav className="sidebar-group" key={item.to} aria-label={item.section}><h2>{item.section}</h2><NavLink to={item.to} end={item.to === '/'} className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}><SystemIcon name={item.icon} size={21} /><span>{item.label}</span></NavLink></nav>)}
    </aside>
      <main id="main-content" className="main-content" tabIndex={-1}><Outlet /></main>
    </div>
  </div>
}
