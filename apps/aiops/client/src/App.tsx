import { lazy, Suspense, useState, type FormEvent } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { AuthProvider, useAuth } from './features/auth/AuthContext'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'

const OverviewPage = lazy(() => import('./features/dashboard/OverviewPage').then((module) => ({ default: module.OverviewPage })))
const ServicesPage = lazy(() => import('./features/services/ServicesPage').then((module) => ({ default: module.ServicesPage })))
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((module) => ({ default: module.IncidentsPage })))
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage').then((module) => ({ default: module.IncidentDetailPage })))
const IntelligencePage = lazy(() => import('./features/intelligence/IntelligencePage').then((module) => ({ default: module.IntelligencePage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })))

function LoginScreen() {
  const { signIn } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      await signIn(username.trim(), password)
      setPassword('')
    } catch {
      setError('No se pudo iniciar sesión. Verifica tus credenciales y vuelve a intentar.')
    } finally {
      setSubmitting(false)
    }
  }

  return <main className="login-layout"><section className="login-card">
    <header className="login-heading"><h2>Iniciar sesión</h2></header>
    <header className="login-brand"><h1>SRAP</h1><p>Sistema de recuperación de aplicaciones distribuidas</p></header>
    <form className="login-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="username">Usuario</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg><input className="login-input" id="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={64} /></span>
      <label htmlFor="password">Contraseña</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" /></svg><input className="login-input" id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={14} maxLength={72} /></span>
      {error && <p className="field-error" role="alert">{error}</p>}
      <button className="button button-primary" disabled={submitting}>{submitting ? 'Validando…' : 'Entrar'}</button>
    </form>
  </section><aside className="login-illustration" aria-label="Aplicaciones distribuidas y recuperación del sistema"><div className="login-info">
    <div className="login-info-copy"><h2>Tu sistema resiliente</h2><ul className="login-feature-list">
      <li><span><strong>Monitorea</strong><ul><li>Consulta el estado de tus servicios.</li><li>Sigue métricas y eventos relacionados.</li><li>Explora las dependencias entre aplicaciones.</li></ul></span></li>
      <li><span><strong>Diagnostica</strong><ul><li>Relaciona señales con incidentes.</li><li>Revisa la secuencia de eventos.</li><li>Ubica evidencia por servicio afectado.</li></ul></span></li>
      <li><span><strong>Recupera</strong><ul><li>Evalúa políticas y evidencia antes de actuar.</li><li>Solicita aprobación humana cuando corresponda.</li><li>Verifica el resultado de cada respuesta.</li></ul></span></li>
    </ul></div>
    <div className="login-photo-strip" aria-hidden="true"><img src="/images/devops-team.jpg" alt="" /><img src="/images/devops-team.jpg" alt="" /><img src="/images/devops-team.jpg" alt="" /></div>
  </div></aside></main>
}

function LoadingScreen({ label }: { label: string }) {
  return <main className="loading-screen" role="status">
    <span className="loading-indicator" aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </main>
}

function AuthenticatedRoutes() {
  const { session, restoring } = useAuth()
  if (restoring) return <LoadingScreen label="Verificando sesión…" />
  if (!session) return <LoginScreen />
  return <LiveEventsProvider><Suspense fallback={<LoadingScreen label="Cargando sección…" />}><Routes>
    <Route element={<AppShell />}>
      <Route index element={<OverviewPage />} />
      <Route path="services" element={<ServicesPage />} />
      <Route path="incidents" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId" element={<IncidentDetailPage />} />
      <Route path="ai" element={<IntelligencePage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<section className="empty-state"><h2>Página no encontrada</h2><Navigate to="/" replace /></section>} />
    </Route>
  </Routes></Suspense></LiveEventsProvider>
}

export default function App() {
  return <AuthProvider><BrowserRouter><AuthenticatedRoutes /></BrowserRouter></AuthProvider>
}
