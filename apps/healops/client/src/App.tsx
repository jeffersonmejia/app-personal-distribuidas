import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { ActiveApplicationProvider } from './features/applications/ActiveApplicationContext'
import { AuthProvider, canAccessModule, useAuth } from './features/auth/AuthContext'
import { LoginPage } from './features/auth/LoginPage'
import { LiveEventsProvider } from './features/events/LiveEventsContext'
import { AppShell } from './features/shell/AppShell'
import { GlobalErrorBoundary, HttpErrorScreen } from './shared/ui/ErrorState'
import { LiquidGlassDefs } from './shared/ui/LiquidGlassDefs'
import {
  AppShellSkeleton,
  IncidentsSkeleton,
  LabSkeleton,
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
const SetupWizardPage = lazy(() => import('./features/setup/SetupWizardPage').then((module) => ({ default: module.SetupWizardPage })))
const OnboardingFlow = lazy(() => import('./features/onboarding/OnboardingFlow').then((module) => ({ default: module.OnboardingFlow })))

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
  const { session, previewRole, restoring, expectingSession, refreshSession, signOut } = useAuth()
  const { pathname } = useLocation()
  const normalizedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  if (normalizedPath === '/setup') {
    return (
      <Suspense fallback={<AppShellSkeleton label="Cargando configuración…" />}>
        <SetupWizardPage />
      </Suspense>
    )
  }
  if (normalizedPath === '/error/403') return <StatusErrorRoute code="403" />
  if (normalizedPath === '/error/404') return <StatusErrorRoute code="404" />
  if (normalizedPath === '/error/500') return <StatusErrorRoute code="500" />
  if (normalizedPath === '/error/503') return <StatusErrorRoute code="503" />
  const isOnboardingRoute = [
    '/onboarding/workspace',
    '/onboarding/plan',
    '/onboarding/billing/return',
  ].includes(normalizedPath)
  const knownPath = isOnboardingRoute || ['/', '/login', '/services', '/incidents', '/logs', '/audit', '/lab', '/management', '/model', '/rules', '/training', '/settings', '/profile'].includes(normalizedPath) || /^\/incidents\/[^/]+$/.test(normalizedPath)
  if (!knownPath) return <NotFoundScreen />
  if (restoring && expectingSession) return <AppShellSkeleton label="Restaurando sesión…" />
  if (restoring || !session) return <LoginPage restoring={restoring} />
  if (session.onboardingStatus === 'PENDING_WORKSPACE') {
    if (normalizedPath !== '/onboarding/workspace') {
      return <Navigate to="/onboarding/workspace" replace />
    }
    return (
      <Suspense fallback={<AppShellSkeleton label="Cargando espacio de trabajo…" />}>
        <OnboardingFlow step="workspace" onSessionRefresh={refreshSession} onSignOut={signOut} />
      </Suspense>
    )
  }
  if (session.onboardingStatus === 'PENDING_PLAN') {
    if (normalizedPath !== '/onboarding/plan' && normalizedPath !== '/onboarding/billing/return') {
      return <Navigate to="/onboarding/plan" replace />
    }
    return (
      <Suspense fallback={<AppShellSkeleton label="Cargando plan…" />}>
        <OnboardingFlow
          step={normalizedPath === '/onboarding/billing/return' ? 'billing-return' : 'plan'}
          onSessionRefresh={refreshSession}
          onSignOut={signOut}
        />
      </Suspense>
    )
  }
  if (isOnboardingRoute || normalizedPath === '/login') {
    return <Navigate to="/" replace />
  }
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
