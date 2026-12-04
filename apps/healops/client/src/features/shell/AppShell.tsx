import { Link, NavLink, Outlet, useLocation, useSearchParams } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { SystemIcon } from '../../shared/ui/SystemIcon'
import { ColorSchemeToggle } from '../../shared/theme/ColorSchemeToggle'
import { Suspense } from 'react'
import { LoadingSkeleton } from '../../shared/ui/LoadingSkeleton'
import './sidebar.css'

const destinations = [
  { to: '/', label: 'Dashboard', icon: 'bars' as const },
  { to: '/containers', label: 'Servicios', icon: 'server' as const },
  { to: '/security', label: 'Red', icon: 'shield' as const },
  { to: '/recovery', label: 'Autorrecuperación', icon: 'workflow' as const },
]

const sections: Record<string, { id: string; label: string }[]> = {
  '/containers': [{ id: 'summary', label: 'Resumen' }, { id: 'inventory', label: 'Inventario' }],
  '/security': [{ id: 'traffic', label: 'Tráfico' }, { id: 'ips', label: 'IPs' }],
  '/recovery': [{ id: 'analysis', label: 'Análisis' }, { id: 'policies', label: 'Políticas' }, { id: 'incidents', label: 'Incidentes' }, { id: 'history', label: 'Historial' }],
}

function SectionNavigation() {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const items = sections[pathname]
  if (!items) return null
  const view = items.find(item => item.id === params.get('view'))?.id ?? items[0].id
  return <nav className="section-navigation" aria-label="Subsecciones">{items.map(item => <Link key={item.id} to={{ pathname, search: `?view=${item.id}` }} aria-current={view === item.id ? 'page' : undefined}>{item.label}</Link>)}</nav>
}

export function AppShell() {
  const { session, signOut } = useAuth()
  const { pathname } = useLocation()
  const layout = pathname === '/' ? 'dashboard' : pathname === '/recovery' ? 'recovery' : pathname === '/security' ? 'network' : 'services'
  return <div className="app-frame">
    <a className="skip-link" href="#main-content">Saltar al contenido principal</a>
    <div className="workspace operations-workspace"><aside className="app-sidebar" aria-label="Secciones de HealOps">
      <div className="brand-lockup sidebar-brand"><span className="brand-mark" aria-hidden="true"><SystemIcon name="workflow" /></span><h1 className="brand-title">HealOps</h1></div>
      <nav className="sidebar-links" aria-label="Navegación principal">{destinations.map((item) => <NavLink key={item.to} to={item.to} end={item.to === '/'} className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}><SystemIcon name={item.icon} size={18} /><span>{item.label}</span></NavLink>)}</nav>
    </aside>
    <div className="app-content"><header className="app-header">
      <SectionNavigation />
      <div className="header-actions"><ColorSchemeToggle />
        {session && <><button className="account-trigger" type="button" popoverTarget="account-menu" aria-label="Cuenta"><span className="account-avatar"><SystemIcon name="person" size={23} /></span></button>
          <div id="account-menu" className="account-menu" popover="auto"><header><span className="account-avatar"><SystemIcon name="person" size={26} /></span><div><strong>{session.username}</strong><span>{session.role === 'ADMIN' ? 'Administrador' : 'Usuario'}</span></div></header><button className="button" type="button" onClick={() => void signOut()}><SystemIcon name="exit" size={18} />Salir</button></div></>}
      </div>
    </header>
      <main id="main-content" className="main-content" tabIndex={-1}><Suspense fallback={<LoadingSkeleton section layout={layout} />}><Outlet /></Suspense></main>
    </div>
    </div>
    <footer className="app-footer">HealOps 2026</footer>
  </div>
}
