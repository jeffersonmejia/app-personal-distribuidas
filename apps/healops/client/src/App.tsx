import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router'
import { AuthProvider, useAuth } from './features/auth/AuthContext'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'
import { getApiErrorMessage } from './shared/ui/ResourceMessage'

const OverviewPage = lazy(() => import('./features/dashboard/OverviewPage').then((module) => ({ default: module.OverviewPage })))
const ServicesPage = lazy(() => import('./features/services/ServicesPage').then((module) => ({ default: module.ServicesPage })))
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((module) => ({ default: module.IncidentsPage })))
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage').then((module) => ({ default: module.IncidentDetailPage })))
const RulesPage = lazy(() => import('./features/rules/RulesPage').then((module) => ({ default: module.RulesPage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })))

const resilienceFeatures = [
  { title: 'Monitorea', description: 'Consulta el estado de tus servicios, sigue sus métricas y explora las dependencias entre aplicaciones.' },
  { title: 'Diagnostica', description: 'Relaciona señales con incidentes, revisa qué ocurrió y encuentra evidencia del servicio afectado.' },
  { title: 'Recupera', description: 'Evalúa políticas y evidencia, pide aprobación cuando haga falta y verifica cada respuesta.' },
]

const loginSlides = [
  { src: '/images/devops-team.jpg', alt: 'Desarrollador revisando aplicaciones y varios monitores', feature: 0 },
  { src: '/images/devops-team-collaboration.jpg', alt: 'Equipo de profesionales colaborando para analizar incidentes', feature: 1 },
  { src: '/images/server-operator.jpg', alt: 'Ingeniera revisando servidores durante una recuperación', feature: 2 },
  { src: '/images/data-center-servers.jpg', alt: 'Detalle de servidores que mantienen la continuidad operativa', feature: 2 },
]

const REMEMBERED_USERNAME_KEY = 'srap.rememberedUsername'

function readRememberedUsername(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

function writeRememberedUsername(username: string | null) {
  try {
    if (username) {
      window.localStorage.setItem(REMEMBERED_USERNAME_KEY, username)
    } else {
      window.localStorage.removeItem(REMEMBERED_USERNAME_KEY)
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function LoginScreen() {
  const { signIn, restoreError } = useAuth()
  const [username, setUsername] = useState(() => readRememberedUsername())
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedUsername()))
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [activePhoto, setActivePhoto] = useState(0)
  const activeFeature = loginSlides[activePhoto]?.feature ?? 0
  const currentFeature = resilienceFeatures[activeFeature]
  const featureCopy = currentFeature ? [currentFeature.title, currentFeature.description].join('\n') : ''
  const [typedLength, setTypedLength] = useState(0)

  useEffect(() => {
    if (!featureCopy) return

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setTypedLength(featureCopy.length)
      return
    }

    setTypedLength(0)
    let character = 0
    const typing = window.setInterval(() => {
      character += 1
      setTypedLength(character)
      if (character >= featureCopy.length) {
        window.clearInterval(typing)
      }
    }, 28)

    return () => window.clearInterval(typing)
  }, [activePhoto, featureCopy])

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rotation = window.setInterval(() => setActivePhoto((current) => (current + 1) % loginSlides.length), 9000)
    return () => window.clearInterval(rotation)
  }, [activePhoto])

  const typedLines = featureCopy.split('\n')
  const visibleTitle = typedLines[0]?.slice(0, typedLength) ?? ''
  const visibleDescription = typedLines[1]?.slice(0, Math.max(0, typedLength - (typedLines[0]?.length ?? 0) - 1)) ?? ''

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    const trimmedUsername = username.trim()
    try {
      await signIn(trimmedUsername, password)
      writeRememberedUsername(rememberMe ? trimmedUsername : null)
      setPassword('')
    } catch (error) {
      setError(getApiErrorMessage(error, 'login'))
    } finally {
      setSubmitting(false)
    }
  }

  return <main className="login-layout"><section className="login-card">
    <header className="login-heading"><h2>Iniciar sesión</h2></header>
    <header className="login-brand"><h1>SRAP</h1><p>Sistema de recuperación de aplicaciones distribuidas</p></header>
    <form className="login-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="username">Usuario</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg><input className="login-input" id="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={64} /></span>
      <label htmlFor="password">Contraseña</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" /></svg><input className="login-input" id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={14} maxLength={72} /><button className="login-password-toggle" type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)}>{showPassword ? <svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.1A10.7 10.7 0 0 1 12 4.9c5.2 0 9.1 4.2 10 7.1a14.4 14.4 0 0 1-3.3 4.8" /><path d="M6.6 6.6A14.5 14.5 0 0 0 2 12c.9 2.9 4.8 7.1 10 7.1 1.6 0 3.1-.4 4.4-1" /></svg> : <svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12c.9-2.9 4.8-7.1 10-7.1s9.1 4.2 10 7.1c-.9 2.9-4.8 7.1-10 7.1S2.9 14.9 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>}</button></span>
      <label className="login-remember" htmlFor="remember-username"><input id="remember-username" type="checkbox" checked={rememberMe} onChange={(event) => { const checked = event.target.checked; setRememberMe(checked); if (!checked) writeRememberedUsername(null) }} /><span>Recordar usuario</span></label>
      {(error || restoreError) && <p className="field-error" role="alert">{error || getApiErrorMessage(restoreError)}</p>}
      <button className="button button-primary" disabled={submitting}>{submitting ? 'Validando…' : 'Entrar'}</button>
    </form>
  </section><aside className="login-illustration" aria-label="Resiliencia y continuidad operativa"><div className="login-carousel">
    <img key={loginSlides[activePhoto]?.src} className="login-photo" src={loginSlides[activePhoto]?.src} alt={loginSlides[activePhoto]?.alt} />
    <div className="login-info-copy">
      {currentFeature && <div className="login-feature-copy" aria-label={`${currentFeature.title}. ${currentFeature.description}`}>
        <strong>{visibleTitle}</strong>
        <p>{visibleDescription}</p>
      </div>}
    </div>
    <button className="login-carousel-progress" type="button" aria-label="Pasar a la siguiente foto" onClick={() => setActivePhoto((current) => (current + 1) % loginSlides.length)}>
      <span className="login-carousel-progress-track" aria-hidden="true">{loginSlides.map((slide, index) => <span className="login-carousel-progress-segment" key={slide.src}>
          <span key={`${activePhoto}-${index}`} className={index < activePhoto ? 'is-complete' : index === activePhoto ? 'is-current' : ''} />
        </span>)}</span>
    </button>
  </div></aside></main>
}

function LoadingScreen({ label }: { label: string }) {
  return <main className="loading-screen" role="status">
    <span className="loading-indicator" aria-hidden="true" />
    <span className="sr-only">{label}</span>
  </main>
}

function NotFoundScreen() {
  return <main className="not-found-screen">
    <section className="not-found-content" aria-labelledby="not-found-title">
      <p className="not-found-code">404</p>
      <h1 id="not-found-title">Página no encontrada</h1>
      <p>La dirección que abriste no corresponde a una página de SRAP.</p>
      <Link className="button button-primary" to="/">Volver al inicio</Link>
    </section>
  </main>
}

function AuthenticatedRoutes() {
  const { session, restoring } = useAuth()
  const { pathname } = useLocation()
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  const knownPath = ['/', '/services', '/incidents', '/rules', '/settings'].includes(normalizedPath) || /^\/incidents\/[^/]+$/.test(normalizedPath)
  if (!knownPath) return <NotFoundScreen />
  if (restoring) return <LoadingScreen label="Verificando sesión…" />
  if (!session) return <LoginScreen />
  return <LiveEventsProvider><Suspense fallback={<LoadingScreen label="Cargando sección…" />}><Routes>
    <Route element={<AppShell />}>
      <Route index element={<OverviewPage />} />
      <Route path="services" element={<ServicesPage />} />
      <Route path="incidents" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId" element={<IncidentDetailPage />} />
      <Route path="rules" element={<RulesPage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<NotFoundScreen />} />
    </Route>
  </Routes></Suspense></LiveEventsProvider>
}

export default function App() {
  return <AuthProvider><BrowserRouter><AuthenticatedRoutes /></BrowserRouter></AuthProvider>
}
