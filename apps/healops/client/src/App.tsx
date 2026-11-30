import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router'
import { AuthProvider, useAuth } from './features/auth/AuthContext'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'
import { getApiErrorMessage } from './shared/ui/ResourceMessage'
import { ColorSchemeToggle } from './shared/theme/ColorSchemeToggle'

const OverviewPage = lazy(() => import('./features/dashboard/OverviewDashboard').then((module) => ({ default: module.OverviewDashboard })))
const ContainersPage = lazy(() => import('./features/dashboard/ContainerDashboard').then((module) => ({ default: module.ContainerDashboard })))
const ServicesPage = lazy(() => import('./features/services/ServicesPage').then((module) => ({ default: module.ServicesPage })))
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((module) => ({ default: module.IncidentsPage })))
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage').then((module) => ({ default: module.IncidentDetailPage })))
const IntelligencePage = lazy(() => import('./features/intelligence/IntelligencePage').then((module) => ({ default: module.IntelligencePage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })))
const SecurityPage = lazy(() => import('./features/shell/OperationsPages').then((module) => ({ default: module.SecurityPage })))
const RecoveryOverviewPage = lazy(() => import('./features/shell/OperationsPages').then((module) => ({ default: module.RecoveryOverviewPage })))

const resilienceFeatures = [
  { title: 'Monitorea', description: 'Consulta la disponibilidad de tus servicios y la base de datos de los microservicios.' },
  { title: 'Detecta', description: 'Identifica contenedores detenidos y la caída de la base de datos de los microservicios.' },
  { title: 'Visualiza', description: 'Recibe avisos y revisa qué servicios dependen del contenedor afectado.' },
]

const loginSlides = [
  { src: '/images/devops-team.jpg', alt: 'Desarrollador revisando aplicaciones y varios monitores', feature: 0 },
  { src: '/images/devops-team-collaboration.jpg', alt: 'Equipo de profesionales colaborando para analizar incidentes', feature: 1 },
  { src: '/images/server-operator.jpg', alt: 'Ingeniera revisando servidores durante una recuperación', feature: 2 },
  { src: '/images/data-center-servers.jpg', alt: 'Detalle de servidores que mantienen la continuidad operativa', feature: 2 },
]

function LoginScreen() {
  const { signIn, restoreError } = useAuth()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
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
    try {
      await signIn(username.trim(), password)
      setPassword('')
    } catch (error) {
      setError(getApiErrorMessage(error, 'login'))
    } finally {
      setSubmitting(false)
    }
  }

  return <main className="login-layout"><div className="login-theme"><ColorSchemeToggle /></div><section className="login-card">
    <header className="login-heading"><h2>Iniciar sesión</h2></header>
    <header className="login-brand"><h1>HealOps</h1><p>Monitoreo de contenedores</p></header>
    <form className="login-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="username">Usuario</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg><input className="login-input" id="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={64} /></span>
      <label htmlFor="password">Contraseña</label><span className="login-input-wrap"><svg className="login-input-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2.5" /><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" /></svg><input className="login-input" id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={14} maxLength={72} /></span>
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
    <button className="login-photo-control login-photo-previous" type="button" aria-label="Foto anterior" onClick={() => setActivePhoto(current => (current - 1 + loginSlides.length) % loginSlides.length)} />
    <button className="login-photo-control login-photo-next" type="button" aria-label="Foto siguiente" onClick={() => setActivePhoto(current => (current + 1) % loginSlides.length)} />
    <div className="login-carousel-progress" aria-hidden="true">
      <span className="login-carousel-progress-track" aria-hidden="true">{loginSlides.map((slide, index) => <span className="login-carousel-progress-segment" key={slide.src}>
          <span key={`${activePhoto}-${index}`} className={index < activePhoto ? 'is-complete' : index === activePhoto ? 'is-current' : ''} />
        </span>)}</span>
    </div>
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
  const knownPath = ['/', '/containers', '/services', '/incidents', '/ai', '/settings', '/security', '/recovery'].includes(normalizedPath) || /^\/incidents\/[^/]+$/.test(normalizedPath)
  if (!knownPath) return <NotFoundScreen />
  if (restoring) return <LoadingScreen label="Verificando sesión…" />
  if (!session) return <LoginScreen />
  return <LiveEventsProvider><Suspense fallback={<LoadingScreen label="Cargando sección…" />}><Routes>
    <Route element={<AppShell />}>
      <Route index element={<OverviewPage />} />
      <Route path="containers" element={<ContainersPage />} />
      <Route path="services" element={<ServicesPage />} />
      <Route path="incidents" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId" element={<IncidentDetailPage />} />
      <Route path="ai" element={<IntelligencePage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="security" element={<SecurityPage />} />
      <Route path="recovery" element={<RecoveryOverviewPage />} />
      <Route path="*" element={<NotFoundScreen />} />
    </Route>
  </Routes></Suspense></LiveEventsProvider>
}

export default function App() {
  return <AuthProvider><BrowserRouter><AuthenticatedRoutes /></BrowserRouter></AuthProvider>
}
