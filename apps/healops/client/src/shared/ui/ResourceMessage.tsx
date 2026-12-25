import type { ReactNode } from 'react'
import { ApiError } from '../api/client'
import type { ResourceState } from '../api/useResource'
import { describeError, GlassErrorCard } from './ErrorState'
import { SectionSkeleton } from './Skeleton'

export function getApiErrorMessage(error: unknown, context: 'resource' | 'login' = 'resource'): string {
  if (!(error instanceof ApiError)) return 'No se pudo completar la solicitud. Inténtalo de nuevo.'

  if (error.status === 401) {
    return context === 'login'
      ? 'No se pudo iniciar sesión. Revisa tus datos e inténtalo nuevamente.'
      : 'Tu sesión no está activa. Inicia sesión para continuar.'
  }
  if (error.status === 403) return 'No tienes acceso a esta función.'
  if (error.status === 404) return 'La información solicitada no está disponible.'
  if (error.status === 409) return 'No se pudo completar la solicitud. Actualiza la información e inténtalo de nuevo.'
  if (error.status === 429) return 'Espera un momento antes de volver a intentarlo.'
  if (error.status >= 500) return 'El servicio no está disponible en este momento. Inténtalo más tarde.'
  return 'No se pudo completar la solicitud. Inténtalo de nuevo.'
}

export function ResourceMessage<T>({ state, onRetry, loadingFallback, skeleton, children }: {
  state: ResourceState<T>
  onRetry: () => void
  loadingFallback?: ReactNode
  skeleton?: ReactNode
  children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <>{loadingFallback ?? skeleton ?? <SectionSkeleton label="Cargando información del servicio…" />}</>
  if (state.status === 'error') {
    const info = describeError(state.error)
    return (
      <GlassErrorCard
        family={info.family}
        title={info.title}
        detail={info.detail}
        referenceId={info.referenceId}
        actionLabel="Reintentar"
        onAction={onRetry}
      />
    )
  }
  return <>{children(state.data)}</>
}

const OPERATIONAL_LABELS: Record<string, string> = {
  CRITICAL: 'Crítico',
  WARNING: 'Advertencia',
  INFO: 'Informativo',
  LOW: 'Bajo',
  MEDIUM: 'Medio',
  HIGH: 'Alto',
  DEGRADED: 'Degradado',
  AVAILABLE: 'Disponible',
  UNAVAILABLE: 'No disponible',
  UP: 'Saludable',
  DOWN: 'Caído',
  UNKNOWN: 'Sin señal',
  HEALTHY: 'Saludable',
  ELEVATED_LATENCY: 'Latencia elevada',
  HTTP_5XX_SPIKE: 'Pico de errores 5xx',
  CONTAINER_DOWN: 'Servicio caído',
  DEPENDENCY_CASCADE: 'Fallo de dependencia',
  RESOURCE_SATURATION: 'Saturación de recursos',
  STALE_TELEMETRY: 'Telemetría obsoleta',
}

export function localizeOperationalLabel(raw: string): string {
  const normalized = raw.trim().toUpperCase()
  return OPERATIONAL_LABELS[normalized] ?? raw.replaceAll('_', ' ')
}

export function localizeAssessmentSummary(summary: string): string {
  return summary
    .replace(/\bDegraded\b/g, 'degradado')
    .replace(/\bDown\b/g, 'caído')
    .replace(/\bUnknown\b/g, 'sin señal')
    .replace(/\bUp\b/g, 'saludable')
    .replace(/\bELEVATED_LATENCY\b/g, 'latencia elevada')
    .replace(/\bHTTP_5XX_SPIKE\b/g, 'pico de errores 5xx')
    .replace(/\bCONTAINER_DOWN\b/g, 'servicio caído')
    .replace(/\bDEPENDENCY_CASCADE\b/g, 'fallo de dependencia')
    .replace(/\bRESOURCE_SATURATION\b/g, 'saturación de recursos')
    .replace(/\bSTALE_TELEMETRY\b/g, 'telemetría obsoleta')
    .replace(/\bHEALTHY\b/g, 'saludable')
}

export function StatePill({ state }: { state: string }) {
  return <span className={`state-pill state-${state.toLowerCase()}`}>{localizeOperationalLabel(state)}</span>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>
}
