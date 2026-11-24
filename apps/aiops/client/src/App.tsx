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
    <div className="login-info-copy"><h2>Operación de aplicaciones distribuidas</h2><p className="login-info-description">Una plataforma para observar servicios, analizar incidentes y orientar una respuesta controlada.</p><ul><li><span><strong>Monitoreo</strong><small>Estado y señales de servicios y dependencias.</small></span></li><li><span><strong>Diagnóstico</strong><small>Contexto para relacionar incidentes con las señales observadas.</small></span></li><li><span><strong>Recuperación</strong><small>Respuesta guiada por políticas, evidencia y verificación.</small></span></li></ul></div>
    <svg viewBox="0 0 560 440" role="img" aria-labelledby="recovery-art-title">
      <title id="recovery-art-title">Personas y computadoras conectadas a servicios en recuperación</title>
      <circle cx="280" cy="220" r="194" fill="#E6F2F6" />
      <circle cx="280" cy="220" r="154" fill="#F4F9FA" />
      <path d="M157 142c47 12 63 34 87 78m160-81c-40 10-61 31-79 73M171 302c32-10 53-29 73-63m145 60c-33-10-53-29-73-58" fill="none" stroke="#8CBACB" strokeWidth="3" strokeDasharray="7 9" strokeLinecap="round" />
      <g fill="#fff" stroke="#B7D3DC" strokeWidth="2">
        <rect x="68" y="91" width="146" height="94" rx="20" />
        <rect x="348" y="87" width="146" height="94" rx="20" />
        <rect x="74" y="260" width="146" height="94" rx="20" />
        <rect x="340" y="260" width="146" height="94" rx="20" />
      </g>
      <g fill="#D9EEF3">
        <rect x="85" y="108" width="48" height="48" rx="14" />
        <rect x="365" y="104" width="48" height="48" rx="14" />
        <rect x="91" y="277" width="48" height="48" rx="14" />
        <rect x="357" y="277" width="48" height="48" rx="14" />
      </g>
      <g fill="none" stroke="#0870A2" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="109" cy="121" r="6" /><path d="M98 146c1-9 21-9 22 0" />
        <circle cx="389" cy="117" r="6" /><path d="M378 142c1-9 21-9 22 0" />
        <path d="M104 291h21v19h-21zm4 25h13m-6-6v6" />
        <path d="M369 292h27v19h-27zm-4 24h35l-4 5h-27z" />
      </g>
      <g fill="#0870A2">
        <circle cx="151" cy="122" r="4" /><circle cx="151" cy="139" r="4" /><circle cx="151" cy="156" r="4" />
        <circle cx="431" cy="118" r="4" /><circle cx="431" cy="135" r="4" /><circle cx="431" cy="152" r="4" />
        <circle cx="158" cy="291" r="4" /><circle cx="158" cy="308" r="4" /><circle cx="158" cy="325" r="4" />
      </g>
      <rect x="185" y="157" width="190" height="150" rx="30" fill="#fff" stroke="#9FC8D4" strokeWidth="2.5" />
      <rect x="205" y="177" width="150" height="19" rx="9.5" fill="#E8F3F6" />
      <circle cx="221" cy="186.5" r="3.5" fill="#0870A2" />
      <circle cx="234" cy="186.5" r="3.5" fill="#9FC8D4" />
      <circle cx="247" cy="186.5" r="3.5" fill="#9FC8D4" />
      <g fill="#F4F9FA" stroke="#B7D3DC" strokeWidth="2">
        <rect x="208" y="211" width="144" height="25" rx="8" />
        <rect x="208" y="245" width="144" height="25" rx="8" />
      </g>
      <g fill="#0870A2"><circle cx="224" cy="223.5" r="4" /><circle cx="224" cy="257.5" r="4" /></g>
      <g fill="none" stroke="#0870A2" strokeWidth="2.5" strokeLinecap="round"><path d="M239 223.5h88m-88 34h88" /></g>
      <circle cx="365" cy="308" r="34" fill="#0870A2" stroke="#fff" strokeWidth="7" />
      <path d="M349 307l11 11 21-22" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="280" cy="130" r="15" fill="#fff" stroke="#8CBACB" strokeWidth="2" />
      <path d="M280 121v9l6 4" fill="none" stroke="#0870A2" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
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
