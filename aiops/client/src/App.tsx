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
    <div className="brand-lockup"><span className="brand-mark" aria-hidden="true">A</span><div><strong>AIOps</strong><span>Operaciones distribuidas</span></div></div>
    <div><p className="eyebrow">Acceso seguro</p><h1>Iniciar sesión</h1><p>Tu sesión y token de acceso se mantienen solo en memoria.</p></div>
    <form className="login-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="username">Usuario</label><input id="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={64} />
      <label htmlFor="password">Contraseña</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={14} maxLength={72} />
      {error && <p className="field-error" role="alert">{error}</p>}
      <button className="button button-primary" disabled={submitting}>{submitting ? 'Validando…' : 'Entrar'}</button>
    </form>
    <p className="login-footnote">No guardamos el token en almacenamiento del navegador.</p>
  </section></main>
}

function AuthenticatedRoutes() {
  const { session, restoring } = useAuth()
  if (restoring) return <main className="loading-screen" role="status">Verificando sesión…</main>
  if (!session) return <LoginScreen />
  return <LiveEventsProvider><Suspense fallback={<main className="loading-screen" role="status">Cargando sección…</main>}><Routes>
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
