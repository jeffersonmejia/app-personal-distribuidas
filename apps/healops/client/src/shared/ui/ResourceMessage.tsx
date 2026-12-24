import type { ReactNode } from 'react'
import { ApiError } from '../api/client'
import type { ResourceState } from '../api/useResource'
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

export function ResourceMessage<T>({ state, onRetry, loadingFallback, children }: {
  state: ResourceState<T>
  onRetry: () => void
  loadingFallback?: ReactNode
  children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <>{loadingFallback ?? <SectionSkeleton label="Cargando información del servicio…" />}</>
  if (state.status === 'error') {
    const message = getApiErrorMessage(state.error)
    return <div className="notice notice-error" role="alert">
      <p>{message}</p>
      <button className="button button-secondary" type="button" onClick={onRetry}>Reintentar</button>
    </div>
  }
  return <>{children(state.data)}</>
}

export function StatePill({ state }: { state: string }) {
  return <span className={`state-pill state-${state.toLowerCase()}`}>{state.replaceAll('_', ' ')}</span>
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="empty-state">{children}</div>
}
