import { Component, useState, type ErrorInfo, type ReactNode } from 'react'
import { ApiError } from '../api/client'
import { SfIcon } from './SfIcon'

export type ErrorFamily = '4xx' | '5xx' | 'offline'

export interface ErrorDescriptor {
  family: ErrorFamily
  title: string
  detail: string
  referenceId: string
}

function generateReferenceId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `ref-${Date.now().toString(36)}`
  }
}

export function describeError(error: unknown): ErrorDescriptor {
  const referenceId = (error instanceof ApiError && error.correlationId)
    ? error.correlationId
    : generateReferenceId()

  if (error instanceof ApiError) {
    const s = error.status
    if (s === 408 || error.code === 'REQUEST_TIMEOUT') {
      return {
        family: 'offline',
        title: 'La solicitud tardó demasiado',
        detail: 'El servidor no respondió dentro del tiempo esperado. Verifica tu conexión e inténtalo nuevamente.',
        referenceId,
      }
    }
    if (s === 401 || s === 403) {
      return {
        family: '4xx',
        title: 'No pudimos validar tu acceso',
        detail: 'No tienes acceso a este recurso o tu sesión expiró. Inicia sesión nuevamente o contacta al administrador con el identificador de referencia.',
        referenceId,
      }
    }
    if (s === 404) {
      return {
        family: '4xx',
        title: 'Contenido no disponible',
        detail: 'No encontramos el recurso que buscabas. Verifica la dirección o vuelve a la pantalla principal.',
        referenceId,
      }
    }
    if (s >= 400 && s < 500) {
      return {
        family: '4xx',
        title: 'No pudimos completar tu solicitud',
        detail: 'Ocurrió un inconveniente al procesar tu petición. Revisa los datos e inténtalo de nuevo.',
        referenceId,
      }
    }
    return {
      family: '5xx',
      title: 'Tuvimos un inconveniente temporal',
      detail: 'No pudimos completar esta operación en este momento. Inténtalo nuevamente en unos instantes o comparte la referencia con soporte.',
      referenceId,
    }
  }

  return {
    family: 'offline',
    title: 'Tuvimos un inconveniente de conexión',
    detail: 'No pudimos comunicarnos con la plataforma en este momento. Inténtalo nuevamente en unos instantes.',
    referenceId,
  }
}

export function ErrorVector({ family }: { family: ErrorFamily }) {
  if (family === '4xx') {
    return (
      <svg className="glass-error-vector" viewBox="0 0 120 96" fill="none" aria-hidden="true">
        <rect x="16" y="14" width="88" height="64" rx="18" className="ev-surface" />
        <circle cx="56" cy="46" r="18" className="ev-accent-soft" />
        <circle cx="56" cy="46" r="11" className="ev-stroke-accent" strokeWidth="2.6" />
        <path d="M64.5 54.5L74 64" className="ev-stroke-accent" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="88" cy="28" r="6" className="ev-dot-warn" />
        <path d="M28 28H42" className="ev-stroke-muted" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M28 35H36" className="ev-stroke-muted" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    )
  }

  return (
    <svg className="glass-error-vector" viewBox="0 0 120 96" fill="none" aria-hidden="true">
      <rect x="18" y="16" width="84" height="24" rx="10" className="ev-surface" />
      <rect x="18" y="48" width="84" height="24" rx="10" className="ev-surface" />
      <circle cx="32" cy="28" r="3.5" className="ev-dot-accent" />
      <circle cx="32" cy="60" r="3.5" className="ev-dot-error" />
      <path d="M44 28H72" className="ev-stroke-muted" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M44 60H64" className="ev-stroke-muted" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="88" cy="60" r="12" className="ev-error-soft" />
      <path d="M88 54.5V61" className="ev-stroke-error" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="88" cy="65.5" r="1.5" className="ev-dot-error" />
    </svg>
  )
}

export function GlassErrorCard({
  family,
  title,
  detail,
  referenceId,
  actionLabel,
  onAction,
  secondaryAction,
}: {
  family: ErrorFamily
  title: string
  detail: string
  referenceId: string
  actionLabel?: string
  onAction?: () => void
  secondaryAction?: ReactNode
}) {
  const [copied, setCopied] = useState(false)

  const handleCopyRef = async () => {
    try {
      await navigator.clipboard.writeText(referenceId)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  const resolvedActionLabel = actionLabel ?? 'Reintentar'
  const actionIcon = resolvedActionLabel.toLowerCase().includes('inicio') ? 'house' : 'refresh'

  return (
    <div className="glass-error-card" role="alert">
      <ErrorVector family={family} />
      <div className="glass-error-copy">
        <h3>{title}</h3>
        <p>{detail}</p>
        <div className="glass-error-ref-box">
          <span className="glass-error-ref-meta">
            <SfIcon name="shieldCheck" size={14} />
            <span className="glass-error-ref-label">ID</span>
            <code className="glass-error-ref-code">{referenceId}</code>
          </span>
          <span className="glass-error-ref-actions">
            <button
              type="button"
              className={`glass-error-copy-icon-btn${copied ? ' is-copied' : ''}`}
              aria-label={copied ? 'Identificador copiado' : 'Copiar identificador'}
              title={copied ? 'Copiado' : 'Copiar identificador'}
              onClick={() => void handleCopyRef()}
            >
              <SfIcon name={copied ? 'checkmark' : 'copy'} size={14} />
            </button>
            {onAction && (
              <button
                type="button"
                className="glass-error-copy-icon-btn is-retry"
                aria-label={resolvedActionLabel}
                title={resolvedActionLabel}
                onClick={onAction}
              >
                <SfIcon name={actionIcon} size={14} />
              </button>
            )}
          </span>
        </div>
        {secondaryAction && (
          <div className="glass-error-actions">
            {secondaryAction}
          </div>
        )}
      </div>
    </div>
  )
}

export function HttpErrorScreen({
  title,
  detail,
  family,
  referenceId,
  onPrimary,
  primaryLabel = 'Volver al inicio',
}: {
  title: string
  detail: string
  family: ErrorFamily
  referenceId?: string
  onPrimary?: () => void
  primaryLabel?: string
}) {
  const [stableRef] = useState(() => referenceId ?? generateReferenceId())
  return (
    <main className="not-found-screen">
      <div className="app-bg-image" aria-hidden="true" />
      <div className="not-found-wrap">
        <GlassErrorCard
          family={family}
          title={title}
          detail={detail}
          referenceId={stableRef}
          actionLabel={primaryLabel}
          onAction={onPrimary ?? (() => { window.location.assign('/') })}
        />
      </div>
    </main>
  )
}

interface BoundaryState {
  hasError: boolean
  referenceId: string
}

export class GlobalErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { hasError: false, referenceId: '' }

  static getDerivedStateFromError(): BoundaryState {
    return { hasError: true, referenceId: generateReferenceId() }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Handled gracefully by the generic global fallback UI with a unique correlation ID.
  }

  render() {
    if (this.state.hasError) {
      return (
        <HttpErrorScreen
          family="5xx"
          title="Tuvimos un inconveniente inesperado"
          detail="No pudimos mostrar esta vista en este momento. Puedes recargar la plataforma o compartir el identificador con soporte."
          referenceId={this.state.referenceId}
          primaryLabel="Recargar HealOps"
          onPrimary={() => window.location.assign('/')}
        />
      )
    }
    return this.props.children
  }
}
