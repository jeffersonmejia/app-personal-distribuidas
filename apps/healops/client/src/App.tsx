import { lazy, Suspense, useState, type FormEvent } from 'react'
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ActiveApplicationProvider } from './features/applications/ActiveApplicationContext'
import { AuthProvider, useAuth } from './features/auth/AuthContext'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'
import { GlobalErrorBoundary, HttpErrorScreen } from './shared/ui/ErrorState'
import { useDeviceLocation } from './shared/security/useDeviceLocation'
import { getApiErrorMessage } from './shared/ui/ResourceMessage'
import { SfIcon } from './shared/ui/SfIcon'
import { AppShellSkeleton, LoginSkeletonOverlay, SectionSkeleton } from './shared/ui/Skeleton'

const OverviewPage = lazy(() => import('./features/dashboard/OverviewPage').then((module) => ({ default: module.OverviewPage })))
const ServicesPage = lazy(() => import('./features/services/ServicesPage').then((module) => ({ default: module.ServicesPage })))
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((module) => ({ default: module.IncidentsPage })))
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage').then((module) => ({ default: module.IncidentDetailPage })))
const RulesPage = lazy(() => import('./features/rules/RulesPage').then((module) => ({ default: module.RulesPage })))
const TrainingPage = lazy(() => import('./features/training/TrainingPage').then((module) => ({ default: module.TrainingPage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })))
const ProfilePage = lazy(() => import('./features/profile/ProfilePage').then((module) => ({ default: module.ProfilePage })))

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

function LoginScreen({ restoring }: { restoring: boolean }) {
  const { signIn, restoreError } = useAuth()
  useDeviceLocation(!restoring)
  const [username, setUsername] = useState(() => readRememberedUsername())
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedUsername()))
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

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

  return <main className="login-layout">
    <div className="login-bg-image" aria-hidden="true" />
    <section className="login-card">
      <div className="login-crossfade">
        <div className={`login-layer login-layer-skeleton ${restoring ? 'is-visible' : ''}`} aria-hidden={!restoring}>
          <LoginSkeletonOverlay label="Verificando sesión…" active={restoring} />
        </div>
        <div className={`login-layer login-layer-content ${!restoring ? 'is-visible' : ''}`} aria-hidden={restoring}>
          <div className="icloud-cluster" aria-hidden="true">
            <span className="icloud-orb icloud-orb-top">
              <SfIcon name="waveform" size={22} />
            </span>
            <span className="icloud-orb icloud-orb-top-right">
              <SfIcon name="bolt" size={16} />
            </span>
            <span className="icloud-orb icloud-orb-right">
              <SfIcon name="server" size={24} />
            </span>
            <span className="icloud-orb icloud-orb-left">
              <SfIcon name="sliders" size={23} />
            </span>
            <span className="icloud-orb icloud-orb-bottom-left">
              <SfIcon name="lock" size={16} />
            </span>
            <span className="icloud-orb icloud-orb-bottom-right">
              <SfIcon name="person" size={18} />
            </span>
            <span className="icloud-orb icloud-orb-center">
              <SfIcon name="shieldCheck" size={34} />
            </span>
          </div>

          <header className="login-header">
            <h2>Iniciar sesión</h2>
            <p className="login-subtitle">Sistema de recuperación de aplicaciones distribuidas</p>
          </header>
          <form className="login-form" onSubmit={(event) => void submit(event)}>
            <label htmlFor="username">Usuario</label>
            <span className="login-input-wrap">
              <SfIcon name="person" className="login-input-icon" size={18} />
              <input className="login-input" id="username" placeholder="Tu usuario" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required minLength={3} maxLength={64} tabIndex={restoring ? -1 : 0} />
            </span>
            <label htmlFor="password">Contraseña</label>
            <span className="login-input-wrap">
              <SfIcon name="lock" className="login-input-icon" size={18} />
              <input className="login-input" id="password" placeholder="••••••••••••••" type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={14} maxLength={72} tabIndex={restoring ? -1 : 0} />
              <button className="login-password-toggle" type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)} tabIndex={restoring ? -1 : 0}>
                <SfIcon name={showPassword ? 'eyeSlash' : 'eye'} className="login-input-icon" size={18} />
              </button>
            </span>
            <label className="login-remember" htmlFor="remember-username">
              <input id="remember-username" type="checkbox" checked={rememberMe} onChange={(event) => { const checked = event.target.checked; setRememberMe(checked); if (!checked) writeRememberedUsername(null) }} tabIndex={restoring ? -1 : 0} />
              <span>Recordar usuario</span>
            </label>
            {(error || restoreError) && <p className="field-error" role="alert">{error || getApiErrorMessage(restoreError)}</p>}
            <button className="button button-primary login-submit" disabled={submitting || restoring} tabIndex={restoring ? -1 : 0}>
              {submitting ? 'Validando…' : 'Entrar'}
            </button>
          </form>
        </div>
      </div>
    </section>
  </main>
}

function NotFoundScreen() {
  const navigate = useNavigate()
  return (
    <HttpErrorScreen
      family="4xx"
      title="Contenido no disponible"
      detail="No encontramos la página que buscabas. Verifica la dirección o vuelve al inicio."
      primaryLabel="Volver al inicio"
      onPrimary={() => navigate('/')}
    />
  )
}

function StatusErrorRoute({ code }: { code: '403' | '404' | '500' | '503' }) {
  const navigate = useNavigate()
  if (code === '403') {
    return (
      <HttpErrorScreen
        family="4xx"
        title="No pudimos validar tu acceso"
        detail="No tienes permisos suficientes para abrir esta vista. Si necesitas acceso, comparte el identificador con un administrador."
        onPrimary={() => navigate('/')}
      />
    )
  }
  if (code === '500' || code === '503') {
    return (
      <HttpErrorScreen
        family="5xx"
        title="Tuvimos un inconveniente temporal"
        detail="No pudimos completar esta operación en este momento. Inténtalo nuevamente en unos instantes o comparte el identificador con soporte."
        onPrimary={() => navigate('/')}
      />
    )
  }
  return <NotFoundScreen />
}

function AuthenticatedRoutes() {
  const { session, restoring, expectingSession } = useAuth()
  const { pathname } = useLocation()
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (normalizedPath === '/error/403') return <StatusErrorRoute code="403" />
  if (normalizedPath === '/error/404') return <StatusErrorRoute code="404" />
  if (normalizedPath === '/error/500') return <StatusErrorRoute code="500" />
  if (normalizedPath === '/error/503') return <StatusErrorRoute code="503" />
  const knownPath = ['/', '/services', '/incidents', '/rules', '/training', '/settings', '/profile'].includes(normalizedPath) || /^\/incidents\/[^/]+$/.test(normalizedPath)
  if (!knownPath) return <NotFoundScreen />
  if (restoring && expectingSession) return <AppShellSkeleton label="Restaurando sesión…" />
  if (restoring || !session) return <LoginScreen restoring={restoring} />
  return <ActiveApplicationProvider><LiveEventsProvider><Suspense fallback={<div className="page-stack"><SectionSkeleton label="Cargando sección…" /></div>}><Routes>
    <Route element={<AppShell />}>
      <Route index element={<OverviewPage />} />
      <Route path="services" element={<ServicesPage />} />
      <Route path="incidents" element={<IncidentsPage />} />
      <Route path="incidents/:incidentId" element={<IncidentDetailPage />} />
      <Route path="rules" element={<RulesPage />} />
      <Route path="training" element={<TrainingPage />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="profile" element={<ProfilePage />} />
      <Route path="*" element={<NotFoundScreen />} />
    </Route>
  </Routes></Suspense></LiveEventsProvider></ActiveApplicationProvider>
}

export default function App() {
  return (
    <GlobalErrorBoundary>
      <AuthProvider>
        <svg className="liquid-svg-defs" aria-hidden="true" focusable="false">
          <defs>
            <filter id="ios-liquid-glass" x="-10%" y="-10%" width="120%" height="120%">
              <feTurbulence type="fractalNoise" baseFrequency="0.009 0.009" numOctaves="2" seed="7" result="noise" />
              <feGaussianBlur in="noise" stdDeviation="4" result="smoothNoise" />
              <feDisplacementMap in="SourceGraphic" in2="smoothNoise" scale="10" xChannelSelector="R" yChannelSelector="G" />
            </filter>
            <filter id="ios-liquid-lens" x="-10%" y="-10%" width="120%" height="120%">
              <feTurbulence type="fractalNoise" baseFrequency="0.007 0.007" numOctaves="2" seed="3" result="lensNoise" />
              <feGaussianBlur in="lensNoise" stdDeviation="5" result="smoothLens" />
              <feDisplacementMap in="SourceGraphic" in2="smoothLens" scale="16" xChannelSelector="R" yChannelSelector="G" />
            </filter>
          </defs>
        </svg>
        <BrowserRouter>
          <AuthenticatedRoutes />
        </BrowserRouter>
      </AuthProvider>
    </GlobalErrorBoundary>
  )
}
