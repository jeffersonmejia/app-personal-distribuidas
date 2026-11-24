import { NavLink, Outlet } from 'react-router'
import { NotificationCenter } from '../notifications/NotificationCenter'
import { useAuth } from '../auth/AuthContext'
import { useLiveEvents } from '../events/LiveEventsContext'

const destinations = [
  { to: '/', label: 'Inicio', icon: '⌂', end: true },
  { to: '/services', label: 'Servicios', icon: '◈' },
  { to: '/incidents', label: 'Incidentes', icon: '◷' },
  { to: '/ai', label: 'IA', icon: '✳' },
  { to: '/settings', label: 'Ajustes', icon: '⚙' },
]

export function AppShell() {
  const { session, signOut } = useAuth()
  const { connection } = useLiveEvents()
  return <div className="app-frame">
    <header className="app-header">
      <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">A</span><div><h1 className="brand-title">AIOps</h1><span>Operaciones distribuidas</span></div></div>
      <div className="header-actions"><span className={`connection-state connection-${connection}`} role="status" aria-live="polite" aria-atomic="true"><i aria-hidden="true" />{connection === 'connected' ? 'Eventos en vivo' : connection === 'offline' ? 'Sin sesión en vivo' : connection === 'connecting' ? 'Conectando' : 'Reconectando'}</span>
        {session && <><NotificationCenter /><span className="user-chip">{session.username}<small>{session.role}</small></span><button className="button button-quiet" onClick={() => void signOut()}>Salir</button></>}
      </div>
    </header>
    <div className="workspace"><nav className="primary-nav" aria-label="Secciones principales">
      {destinations.map((item) => <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link${isActive ? ' nav-active' : ''}`}><span className="nav-icon" aria-hidden="true">{item.icon}</span><span>{item.label}</span></NavLink>)}
    </nav>
      <main className="main-content"><Outlet /></main>
    </div>
  </div>
}
