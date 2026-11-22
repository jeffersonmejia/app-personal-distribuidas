import type { ReactNode } from 'react'
import { ApiError } from '../api/client'
import type { ResourceState } from '../api/useResource'

export function ResourceMessage<T>({ state, onRetry, children }: {
  state: ResourceState<T>
  onRetry: () => void
  children: (data: T) => ReactNode
}) {
  if (state.status === 'loading') return <p className="notice" role="status">Cargando información del servicio…</p>
  if (state.status === 'error') {
    const status = state.error instanceof ApiError ? state.error.status : null
    const message = status === 401
      ? 'La sesión venció o ya no está autorizada. Inicia sesión de nuevo.'
      : status === 403
        ? 'Tu rol no tiene permiso para consultar esta información.'
        : status === 404
          ? 'El recurso solicitado no existe o ya no está disponible.'
          : status !== null && status >= 500
            ? 'El servicio respondió con un error. La salud de sus dependencias queda desconocida.'
            : 'No se pudieron cargar los datos. El estado queda desconocido.'
    const details = state.error instanceof ApiError && state.error.correlationId
      ? ` Código ${state.error.code}. Correlación ${state.error.correlationId}.`
      : ''
    return <div className="notice notice-error" role="alert">
      <p>{message}{details}</p>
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
