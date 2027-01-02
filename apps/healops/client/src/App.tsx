import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ActiveApplicationProvider } from './features/applications/ActiveApplicationContext'
import { AuthProvider, canAccessModule, useAuth } from './features/auth/AuthContext'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'
import { ApiError } from './shared/api/client'
import { GlobalErrorBoundary, HttpErrorScreen } from './shared/ui/ErrorState'
import { LiquidGlassDefs } from './shared/ui/LiquidGlassDefs'
import { useDeviceLocation } from './shared/security/useDeviceLocation'
import { getApiErrorMessage } from './shared/ui/ResourceMessage'
import { SfIcon } from './shared/ui/SfIcon'
import {
  AppShellSkeleton,
  IncidentsSkeleton,
  LabSkeleton,
  LoginSkeletonOverlay,
  ManagementSkeleton,
  ModelPageSkeleton,
  OverviewSkeleton,
  ProfilePageSkeleton,
  RulesSkeleton,
  ServicesSkeleton,
  SettingsSkeleton,
} from './shared/ui/Skeleton'

const OverviewPage = lazy(() => import('./features/dashboard/OverviewPage').then((module) => ({ default: module.OverviewPage })))
const ServicesPage = lazy(() => import('./features/services/ServicesPage').then((module) => ({ default: module.ServicesPage })))
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((module) => ({ default: module.IncidentsPage })))
const IncidentDetailPage = lazy(() => import('./features/incidents/IncidentDetailPage').then((module) => ({ default: module.IncidentDetailPage })))
const LogsPage = lazy(() => import('./features/logs/LogsPage').then((module) => ({ default: module.LogsPage })))
const AuditPage = lazy(() => import('./features/logs/AuditPage').then((module) => ({ default: module.AuditPage })))
const LabPage = lazy(() => import('./features/lab/LabPage').then((module) => ({ default: module.LabPage })))
const ManagementPage = lazy(() => import('./features/management/ManagementPage').then((module) => ({ default: module.ManagementPage })))
const ModelPage = lazy(() => import('./features/model/ModelPage').then((module) => ({ default: module.ModelPage })))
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

function isServerConnectivityError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 0 || error.status >= 500
  }
  return true
}

function LoginScreen({ restoring }: { restoring: boolean }) {
  const { signIn, restoreError } = useAuth()
  useDeviceLocation(!restoring)
  const [username, setUsername] = useState(() => readRememberedUsername())
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedUsername()))
  const [authError, setAuthError] = useState('')
  const [serviceOffline, setServiceOffline] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const probeBackend = useCallback(async (signal?: AbortSignal): Promise<boolean> => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 2500)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const response = await fetch('/api/v1/auth/session', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'include',
        signal: controller.signal,
      })
      return response.status < 500
    } catch {
      return false
    } finally {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }, [])

  useEffect(() => {
    if (restoring) return
    const controller = new AbortController()
    let active = true
    if (restoreError && isServerConnectivityError(restoreError)) {
      setServiceOffline(true)
    }
    void probeBackend(controller.signal).then((online) => {
      if (!active || controller.signal.aborted) return
      setServiceOffline(!online)
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [restoring, restoreError, probeBackend])

  useEffect(() => {
    if (restoring || !serviceOffline) return
    const controller = new AbortController()
    let active = true
    const id = window.setInterval(() => {
      void probeBackend(controller.signal).then((online) => {
        if (!active || controller.signal.aborted) return
        if (online) setServiceOffline(false)
      })
    }, 3000)
    return () => {
      active = false
      window.clearInterval(id)
      controller.abort()
    }
  }, [restoring, serviceOffline, probeBackend])

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (serviceOffline || submitting || restoring) return
    setSubmitting(true)
    setAuthError('')
    const trimmedUsername = username.trim()
    try {
      await signIn(trimmedUsername, password)
      writeRememberedUsername(rememberMe ? trimmedUsername : null)
      setPassword('')
    } catch (error) {
      if (isServerConnectivityError(error)) {
        setServiceOffline(true)
        setAuthError('')
      } else {
        setAuthError(getApiErrorMessage(error, 'login'))
      }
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
              <input
                className="login-input"
                id="username"
                placeholder="Tu usuario"
                autoComplete="username"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value)
                  if (authError) setAuthError('')
                }}
                required
                minLength={3}
                maxLength={64}
                tabIndex={restoring ? -1 : 0}
              />
            </span>
            <label htmlFor="password">Contraseña</label>
            <span className="login-input-wrap">
              <SfIcon name="lock" className="login-input-icon" size={18} />
              <input
                className="login-input"
                id="password"
                placeholder="••••••••••••••"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  if (authError) setAuthError('')
                }}
                required
                minLength={14}
                maxLength={72}
                tabIndex={restoring ? -1 : 0}
              />
              <button className="login-password-toggle" type="button" aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onClick={() => setShowPassword((current) => !current)} tabIndex={restoring ? -1 : 0}>
                <SfIcon name={showPassword ? 'eyeSlash' : 'eye'} className="login-input-icon" size={18} />
              </button>
            </span>
            <label className="login-remember" htmlFor="remember-username">
              <input id="remember-username" type="checkbox" checked={rememberMe} onChange={(event) => { const checked = event.target.checked; setRememberMe(checked); if (!checked) writeRememberedUsername(null) }} tabIndex={restoring ? -1 : 0} />
              <span>Recordar usuario</span>
            </label>
            <div
              className={`login-auth-feedback${authError && !serviceOffline ? ' is-visible' : ''}`}
              role="alert"
              aria-live="polite"
            >
              {authError && !serviceOffline && (
                <>
                  <SfIcon name="exclamation" size={14} className="login-auth-feedback-icon" />
                  <span>{authError}</span>
                </>
              )}
            </div>
            {serviceOffline ? (
              <div className="login-reconnecting-status" role="status" aria-live="polite">
                <SfIcon name="cloudSlash" size={16} className="login-submit-offline-icon" />
                <span>Reconectando con el servicio...</span>
                <span className="login-reconnect-spinner" aria-hidden="true" />
              </div>
            ) : (
              <button
                className="button button-primary login-submit"
                disabled={submitting || restoring}
                aria-busy={submitting}
                tabIndex={restoring ? -1 : 0}
              >
                {submitting ? 'Validando…' : 'Entrar'}
              </button>
            )}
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

function RouteSuspenseFallback() {
  const { pathname } = useLocation()
  if (pathname.startsWith('/model') || pathname.startsWith('/training')) return <ModelPageSkeleton />
  if (pathname.startsWith('/incidents')) return <IncidentsSkeleton />
  if (pathname.startsWith('/logs')) return <SettingsSkeleton />
  if (pathname.startsWith('/audit')) return <SettingsSkeleton />
  if (pathname.startsWith('/lab')) return <LabSkeleton />
  if (pathname.startsWith('/management')) return <ManagementSkeleton />
  if (pathname.startsWith('/services')) return <ServicesSkeleton />
  if (pathname.startsWith('/rules')) return <RulesSkeleton />
  if (pathname.startsWith('/settings')) return <SettingsSkeleton />
  if (pathname.startsWith('/profile')) return <ProfilePageSkeleton />
  return <OverviewSkeleton />
}

function AuthenticatedRoutes() {
  const { session, previewRole, restoring, expectingSession } = useAuth()
  const { pathname } = useLocation()
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (normalizedPath === '/error/403') return <StatusErrorRoute code="403" />
  if (normalizedPath === '/error/404') return <StatusErrorRoute code="404" />
  if (normalizedPath === '/error/500') return <StatusErrorRoute code="500" />
  if (normalizedPath === '/error/503') return <StatusErrorRoute code="503" />
  const knownPath = ['/', '/services', '/incidents', '/logs', '/audit', '/lab', '/management', '/model', '/rules', '/training', '/settings', '/profile'].includes(normalizedPath) || /^\/incidents\/[^/]+$/.test(normalizedPath)
  if (!knownPath) return <NotFoundScreen />
  if (restoring && expectingSession) return <AppShellSkeleton label="Restaurando sesión…" />
  if (restoring || !session) return <LoginScreen restoring={restoring} />
  const canOverview = canAccessModule(session, previewRole, 'overview')
  const canTopology = canAccessModule(session, previewRole, 'topology')
  const canIncidents = canAccessModule(session, previewRole, 'incidents')
  const canLogs = canAccessModule(session, previewRole, 'logs')
  const canAudit = canAccessModule(session, previewRole, 'audit')
  const canLab = canAccessModule(session, previewRole, 'lab')
  const canManagement = canAccessModule(session, previewRole, 'management')
  const canModel = canAccessModule(session, previewRole, 'model')
  const canSettings = canAccessModule(session, previewRole, 'settings')
  const fallbackRoute = canOverview
    ? '/'
    : canTopology
      ? '/services'
      : canIncidents
        ? '/incidents'
        : canLogs
          ? '/logs'
          : canAudit
            ? '/audit'
            : canLab
              ? '/lab'
              : canManagement
                ? '/management'
                : canModel
                  ? '/model'
                  : canSettings
                    ? '/settings'
                    : '/profile'
  return <ActiveApplicationProvider><LiveEventsProvider><Suspense fallback={<RouteSuspenseFallback />}><Routes>
    <Route element={<AppShell />}>
      <Route index element={canOverview ? <OverviewPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="services" element={canTopology ? <ServicesPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="incidents" element={canIncidents ? <IncidentsPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="incidents/:incidentId" element={canIncidents ? <IncidentDetailPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="logs" element={canLogs ? <LogsPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="audit" element={canAudit ? <AuditPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="lab" element={canLab ? <LabPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="management" element={canManagement ? <ManagementPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="model" element={canModel ? <ModelPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="rules" element={<Navigate to={canSettings ? '/settings?tab=rules' : fallbackRoute} replace />} />
      <Route path="training" element={<Navigate to={canModel ? '/model' : fallbackRoute} replace />} />
      <Route path="settings" element={canSettings ? <SettingsPage /> : <Navigate to={fallbackRoute} replace />} />
      <Route path="profile" element={<ProfilePage />} />
      <Route path="*" element={<NotFoundScreen />} />
    </Route>
  </Routes></Suspense></LiveEventsProvider></ActiveApplicationProvider>
}

export default function App() {
  return (
    <GlobalErrorBoundary>
      <AuthProvider>
        <LiquidGlassDefs />
        <BrowserRouter>
          <AuthenticatedRoutes />
        </BrowserRouter>
      </AuthProvider>
    </GlobalErrorBoundary>
  )
}
