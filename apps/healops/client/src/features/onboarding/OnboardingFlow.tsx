import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ApiError, isAbortError } from '../../shared/api/client'
import type { OnboardingStateResponse } from '../../shared/api/contracts'
import {
  createBillingCheckout,
  createOnboardingWorkspace,
  getOnboardingState,
  selectFreePlan,
  slugifyWorkspaceName,
  verifyBillingSubscription,
} from '../../shared/api/onboarding'
import { ColorSchemeToggle } from '../../shared/theme/ColorSchemeToggle'
import { SfIcon } from '../../shared/ui/SfIcon'
import './onboarding.css'

export type OnboardingStepView = 'workspace' | 'plan' | 'billing-return'

export interface OnboardingFlowProps {
  step?: OnboardingStepView
  onSessionRefresh?: () => Promise<void>
  onSignOut?: () => Promise<void>
}

type BillingVerifyState = 'verifying' | 'confirmed' | 'cancelled' | 'rejected' | 'timeout'

const POLL_INTERVAL_MS = 2_500
const MAX_POLL_ATTEMPTS = 12

const FREE_PLAN_FEATURES = [
  '1 aplicación supervisada y hasta 4 servicios',
  'Métricas de salud y topología en tiempo real',
  'Hasta 5 reglas de alerta personalizadas',
  'Retención de historial por 7 días',
] as const

const PRO_PLAN_FEATURES = [
  'Hasta 10 aplicaciones supervisadas y 50 servicios',
  'Reglas personalizadas ilimitadas y diagnóstico ML',
  'Laboratorio de caos y pruebas de carga avanzadas',
  'Autorremediación asistida y alertas por Telegram',
  'Retención de historial extendida por 30 días',
] as const

function inferStepFromPath(pathname: string): OnboardingStepView {
  if (pathname.startsWith('/onboarding/billing/return')) return 'billing-return'
  if (pathname.startsWith('/onboarding/plan')) return 'plan'
  return 'workspace'
}

function getInitials(displayName: string, username: string): string {
  const source = (displayName || username || 'H').trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
  }
  return source.slice(0, 2).toUpperCase()
}

export function OnboardingFlow({
  step,
  onSessionRefresh,
  onSignOut,
}: OnboardingFlowProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { session, csrfToken, refreshSession, signOut } = useAuth()

  const activeStep: OnboardingStepView = step ?? inferStepFromPath(location.pathname)
  const accessToken = session?.accessToken ?? null

  const triggerSessionRefresh = useCallback(async () => {
    if (onSessionRefresh) {
      await onSessionRefresh()
      return
    }
    await refreshSession()
  }, [onSessionRefresh, refreshSession])

  const triggerSignOut = useCallback(async () => {
    if (onSignOut) {
      await onSignOut()
      return
    }
    await signOut()
  }, [onSignOut, signOut])

  // Step 2: Workspace state
  const [onboardingState, setOnboardingState] = useState<OnboardingStateResponse | null>(null)
  const [stateLoading, setStateLoading] = useState(activeStep === 'workspace')
  const [avatarFailed, setAvatarFailed] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [legalAccepted, setLegalAccepted] = useState(false)
  const [workspaceSubmitting, setWorkspaceSubmitting] = useState(false)
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)

  // Step 3: Plan state
  const [planAction, setPlanAction] = useState<'free' | 'pro' | null>(null)
  const [planError, setPlanError] = useState<string | null>(null)

  // Billing return state
  const isCancelledByUrl =
    searchParams.get('cancelled') === '1'
    || searchParams.get('cancelled') === 'true'
    || searchParams.get('cancel') === '1'
    || searchParams.get('cancel') === 'true'

  const [verifyState, setVerifyState] = useState<BillingVerifyState>('verifying')
  const [verifyMessage, setVerifyMessage] = useState<string>('')
  const [pollRunId, setPollRunId] = useState(0)
  const confirmedRef = useRef(false)

  const effectiveVerifyState: BillingVerifyState = isCancelledByUrl ? 'cancelled' : verifyState
  const effectiveVerifyMessage = isCancelledByUrl
    ? 'El proceso de pago en PayPal fue cancelado antes de completarse.'
    : verifyMessage

  const slugPreview = useMemo(() => slugifyWorkspaceName(workspaceName), [workspaceName])

  // Load verified OAuth profile for Step 2
  useEffect(() => {
    if (activeStep !== 'workspace' || !accessToken) return
    const controller = new AbortController()
    void getOnboardingState(accessToken, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return
        setOnboardingState(data)
        if (data.workspaceName) {
          setWorkspaceName((prev) => (prev ? prev : data.workspaceName ?? ''))
        }
      })
      .catch((error) => {
        if (isAbortError(error)) return
        setWorkspaceError(
          error instanceof ApiError
            ? error.message
            : 'No pudimos cargar los datos de tu cuenta.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setStateLoading(false)
      })
    return () => controller.abort()
  }, [activeStep, accessToken])

  // Poll PayPal subscription verification on /onboarding/billing/return
  useEffect(() => {
    if (activeStep !== 'billing-return' || !accessToken || isCancelledByUrl) return

    const subscriptionId = searchParams.get('subscription_id')
    const baToken = searchParams.get('ba_token')
    const tokenParam = searchParams.get('token')

    const controller = new AbortController()
    let active = true
    let timerId: number | undefined
    let attempts = 0
    confirmedRef.current = false

    const runCheck = async () => {
      if (!active || controller.signal.aborted) return
      attempts += 1

      try {
        const result = await verifyBillingSubscription(accessToken, {
          subscriptionId,
          baToken,
          tokenParam,
          signal: controller.signal,
        })
        if (!active || controller.signal.aborted) return

        const normalizedStatus = result.status.toUpperCase()
        if (result.verified || normalizedStatus === 'ACTIVE') {
          confirmedRef.current = true
          setVerifyState('confirmed')
          setVerifyMessage('Tu suscripción Pro fue confirmada. Preparando tu espacio de trabajo…')
          await triggerSessionRefresh()
          if (active) {
            navigate('/', { replace: true })
          }
          return
        }

        if (normalizedStatus === 'CANCELLED') {
          setVerifyState('cancelled')
          setVerifyMessage('La suscripción fue cancelada en PayPal. Puedes intentarlo de nuevo o usar el plan Gratis.')
          return
        }

        if (
          normalizedStatus === 'SUSPENDED'
          || normalizedStatus === 'EXPIRED'
          || normalizedStatus === 'REJECTED'
          || normalizedStatus === 'FAILED'
        ) {
          setVerifyState('rejected')
          setVerifyMessage('No se pudo aprobar el pago en PayPal. Revisa tu método de pago o continúa con el plan Gratis.')
          return
        }

        if (attempts >= MAX_POLL_ATTEMPTS) {
          setVerifyState('timeout')
          setVerifyMessage('PayPal aún está procesando la confirmación. Puedes volver a verificar en unos segundos.')
          return
        }

        timerId = window.setTimeout(() => {
          void runCheck()
        }, POLL_INTERVAL_MS)
      } catch (error) {
        if (isAbortError(error) || !active) return
        if (attempts >= MAX_POLL_ATTEMPTS) {
          setVerifyState('timeout')
          setVerifyMessage(
            error instanceof ApiError
              ? error.message
              : 'No pudimos confirmar tu suscripción a tiempo. Intenta verificar nuevamente.',
          )
          return
        }
        timerId = window.setTimeout(() => {
          void runCheck()
        }, POLL_INTERVAL_MS)
      }
    }

    void runCheck()

    return () => {
      active = false
      if (timerId !== undefined) window.clearTimeout(timerId)
      controller.abort()
    }
  }, [activeStep, accessToken, isCancelledByUrl, searchParams, pollRunId, triggerSessionRefresh, navigate])

  const handleWorkspaceSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!accessToken || workspaceSubmitting) return

    const trimmedName = workspaceName.trim()
    if (trimmedName.length < 2) {
      setWorkspaceError('Ingresa un nombre de al menos 2 caracteres para tu espacio de trabajo.')
      return
    }
    if (slugPreview.length < 2) {
      setWorkspaceError('El nombre debe incluir al menos 2 letras o números para generar el identificador.')
      return
    }
    if (!legalAccepted) {
      setWorkspaceError('Debes aceptar los Términos de servicio y la Política de privacidad para continuar.')
      return
    }

    setWorkspaceSubmitting(true)
    setWorkspaceError(null)
    try {
      await createOnboardingWorkspace(accessToken, csrfToken, {
        workspaceName: trimmedName,
        workspaceSlug: slugPreview,
        acceptLegal: true,
      })
      await triggerSessionRefresh()
      navigate('/onboarding/plan', { replace: true })
    } catch (error) {
      setWorkspaceError(
        error instanceof ApiError
          ? error.message
          : 'No pudimos crear tu espacio de trabajo. Inténtalo nuevamente.',
      )
    } finally {
      setWorkspaceSubmitting(false)
    }
  }

  const handleChooseFreePlan = async () => {
    if (!accessToken || planAction !== null) return
    setPlanAction('free')
    setPlanError(null)
    try {
      await selectFreePlan(accessToken, csrfToken)
      await triggerSessionRefresh()
      navigate('/', { replace: true })
    } catch (error) {
      setPlanError(
        error instanceof ApiError
          ? error.message
          : 'No pudimos activar el plan Gratis. Inténtalo nuevamente.',
      )
      setPlanAction(null)
    }
  }

  const handleChooseProPlan = async () => {
    if (!accessToken || planAction !== null) return
    setPlanAction('pro')
    setPlanError(null)
    try {
      const checkout = await createBillingCheckout(accessToken, csrfToken)
      if (!checkout.approvalUrl) {
        throw new Error('PayPal no devolvió una URL de aprobación válida.')
      }
      window.location.assign(checkout.approvalUrl)
    } catch (error) {
      setPlanError(
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : 'No pudimos iniciar el checkout de PayPal.',
      )
      setPlanAction(null)
    }
  }

  const displayName = onboardingState?.displayName || session?.username || 'Cuenta verificada'
  const displayEmail = onboardingState?.email || ''
  const emailVerified = onboardingState?.emailVerified ?? Boolean(displayEmail)
  const avatarUrl = onboardingState?.avatarUrl || ''

  const step2Done = activeStep === 'plan' || activeStep === 'billing-return'
  const step3Done = activeStep === 'billing-return' && effectiveVerifyState === 'confirmed'
  const showWorkspaceSkeleton = activeStep === 'workspace' && Boolean(accessToken) && stateLoading

  return (
    <main className="ob-page">
      <div className="ob-topbar-wrap">
        <header className="ob-topbar" aria-label="Progreso de registro">
          <div className="ob-brand">
            <span className="ob-brand-mark" aria-hidden="true">
              <SfIcon name="healopsMark" size={17} />
            </span>
            <span className="ob-brand-name">HealOps</span>
          </div>

          <ol className="ob-steps">
            <li className="ob-step-item is-done">
              <SfIcon name="checkmarkCircle" size={15} />
              <span>Acceso completado</span>
            </li>
            <li
              className={`ob-step-item${
                step2Done ? ' is-done' : activeStep === 'workspace' ? ' is-current' : ''
              }`}
              aria-current={activeStep === 'workspace' ? 'step' : undefined}
            >
              {step2Done ? (
                <SfIcon name="checkmarkCircle" size={15} />
              ) : (
                <span className="ob-step-num" aria-hidden="true">2</span>
              )}
              <span>Espacio de trabajo</span>
            </li>
            <li
              className={`ob-step-item${
                step3Done
                  ? ' is-done'
                  : activeStep === 'plan' || activeStep === 'billing-return'
                    ? ' is-current'
                    : ''
              }`}
              aria-current={activeStep === 'plan' || activeStep === 'billing-return' ? 'step' : undefined}
            >
              {step3Done ? (
                <SfIcon name="checkmarkCircle" size={15} />
              ) : (
                <span className="ob-step-num" aria-hidden="true">3</span>
              )}
              <span>Plan</span>
            </li>
          </ol>

          <div className="ob-topbar-actions">
            <ColorSchemeToggle />
            <button
              type="button"
              className="ob-signout-btn"
              onClick={() => void triggerSignOut()}
            >
              <SfIcon name="logout" size={14} />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </header>
      </div>

      {activeStep === 'workspace' && (
        <div className="ob-stage ob-stage-narrow">
          <div className="ob-heading">
            <h1>Crea tu espacio de trabajo</h1>
            <p>Organiza tus servicios supervisados, alertas e incidentes bajo un entorno dedicado.</p>
          </div>

          {showWorkspaceSkeleton ? (
            <div className="ob-skeleton-box" aria-busy="true" aria-label="Cargando perfil" />
          ) : (
            <section className="ob-card">
              <div className="ob-profile-card" aria-label="Cuenta verificada">
                {avatarUrl && !avatarFailed ? (
                  <img
                    className="ob-avatar"
                    src={avatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <span className="ob-avatar-fallback" aria-hidden="true">
                    {getInitials(displayName, session?.username ?? '')}
                  </span>
                )}

                <div className="ob-profile-info">
                  <span className="ob-profile-name">{displayName}</span>
                  {displayEmail && (
                    <span className="ob-profile-email">
                      {emailVerified && (
                        <SfIcon name="checkmarkCircle" size={14} className="ob-verified-icon" />
                      )}
                      <span>{displayEmail}</span>
                    </span>
                  )}
                </div>
              </div>

              <form className="ob-form" onSubmit={(event) => void handleWorkspaceSubmit(event)}>
                <div className="ob-field">
                  <label htmlFor="ob-workspace-name" className="ob-label">
                    Nombre del espacio de trabajo
                  </label>
                  <input
                    id="ob-workspace-name"
                    className="ob-input"
                    type="text"
                    placeholder="Ej. Plataforma Pagos"
                    value={workspaceName}
                    maxLength={120}
                    required
                    disabled={workspaceSubmitting}
                    onChange={(event) => {
                      setWorkspaceName(event.target.value)
                      if (workspaceError) setWorkspaceError(null)
                    }}
                  />
                  <div className="ob-slug-preview">
                    <span>Identificador:</span>
                    <code className="ob-slug-code">{slugPreview || 'mi-espacio'}</code>
                  </div>
                </div>

                <label className="ob-legal-check" htmlFor="ob-legal-accept">
                  <input
                    id="ob-legal-accept"
                    type="checkbox"
                    checked={legalAccepted}
                    disabled={workspaceSubmitting}
                    onChange={(event) => {
                      setLegalAccepted(event.target.checked)
                      if (workspaceError) setWorkspaceError(null)
                    }}
                  />
                  <span>
                    Acepto los Términos de servicio y la Política de privacidad de HealOps para
                    administrar este espacio de trabajo.
                  </span>
                </label>

                {workspaceError && (
                  <div className="ob-banner ob-banner-error" role="alert" aria-live="polite">
                    <SfIcon name="exclamation" size={16} />
                    <span>{workspaceError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="ob-btn ob-btn-primary ob-btn-full"
                  disabled={workspaceSubmitting || !workspaceName.trim() || !legalAccepted}
                >
                  {workspaceSubmitting && <span className="ob-spinner" aria-hidden="true" />}
                  <span>{workspaceSubmitting ? 'Guardando…' : 'Continuar al plan'}</span>
                </button>
              </form>
            </section>
          )}
        </div>
      )}

      {activeStep === 'plan' && (
        <div className="ob-stage">
          <div className="ob-heading">
            <h1>Elige tu plan</h1>
            <p>Empieza gratis o activa Pro para desbloquear diagnóstico ML, caos y autorremediación.</p>
          </div>

          {planError && (
            <div className="ob-banner ob-banner-error" role="alert" aria-live="polite">
              <SfIcon name="exclamation" size={16} />
              <span>{planError}</span>
            </div>
          )}

          <div className="ob-plans-grid">
            <article className="ob-plan-card">
              <div className="ob-plan-top">
                <div className="ob-plan-header">
                  <h2>Gratis</h2>
                </div>
                <div className="ob-plan-price">
                  <span className="ob-plan-amount">$0</span>
                  <span className="ob-plan-period">/ mes</span>
                </div>
                <p className="ob-plan-desc">
                  Ideal para evaluar HealOps y supervisar tus primeros servicios sin tarjeta.
                </p>
                <ul className="ob-plan-features">
                  {FREE_PLAN_FEATURES.map((feature) => (
                    <li key={feature}>
                      <SfIcon name="checkmark" size={15} />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                className="ob-btn ob-btn-full"
                disabled={planAction !== null}
                onClick={() => void handleChooseFreePlan()}
              >
                {planAction === 'free' && <span className="ob-spinner" aria-hidden="true" />}
                <span>{planAction === 'free' ? 'Activando…' : 'Comenzar gratis'}</span>
              </button>
            </article>

            <article className="ob-plan-card is-recommended">
              <div className="ob-plan-top">
                <div className="ob-plan-header">
                  <h2>Pro</h2>
                  <span className="ob-plan-badge">Recomendado</span>
                </div>
                <div className="ob-plan-price">
                  <span className="ob-plan-amount">$19</span>
                  <span className="ob-plan-period">/ mes</span>
                </div>
                <p className="ob-plan-desc">
                  Observabilidad completa, diagnóstico inteligente y recuperación automatizada.
                </p>
                <ul className="ob-plan-features">
                  {PRO_PLAN_FEATURES.map((feature) => (
                    <li key={feature}>
                      <SfIcon name="checkmark" size={15} />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                className="ob-btn ob-btn-primary ob-btn-full"
                disabled={planAction !== null}
                onClick={() => void handleChooseProPlan()}
              >
                {planAction === 'pro' && <span className="ob-spinner" aria-hidden="true" />}
                <span>{planAction === 'pro' ? 'Redirigiendo a PayPal…' : 'Continuar con Pro'}</span>
              </button>
            </article>
          </div>
        </div>
      )}

      {activeStep === 'billing-return' && (
        <div className="ob-stage ob-stage-narrow">
          <section className="ob-verify-card" role="status" aria-live="polite">
            {effectiveVerifyState === 'verifying' && (
              <>
                <span className="ob-verify-badge is-verifying" aria-hidden="true">
                  <span className="ob-verify-ring" />
                  <SfIcon name="shieldCheck" size={26} />
                </span>
                <h1>Verificando tu suscripción</h1>
                <p>{effectiveVerifyMessage || 'Confirmando el pago con PayPal. Esto toma solo unos segundos.'}</p>
              </>
            )}

            {effectiveVerifyState === 'confirmed' && (
              <>
                <span className="ob-verify-badge is-confirmed" aria-hidden="true">
                  <SfIcon name="checkmarkCircle" size={30} />
                </span>
                <h1>Suscripción confirmada</h1>
                <p>{effectiveVerifyMessage}</p>
                <div className="ob-verify-actions">
                  <button
                    type="button"
                    className="ob-btn ob-btn-primary ob-btn-full"
                    onClick={() => navigate('/', { replace: true })}
                  >
                    Entrar a HealOps
                  </button>
                </div>
              </>
            )}

            {effectiveVerifyState === 'timeout' && (
              <>
                <span className="ob-verify-badge is-warning" aria-hidden="true">
                  <SfIcon name="clock" size={28} />
                </span>
                <h1>Confirmación pendiente</h1>
                <p>{effectiveVerifyMessage}</p>
                <div className="ob-verify-actions">
                  <button
                    type="button"
                    className="ob-btn ob-btn-primary ob-btn-full"
                    onClick={() => {
                      setVerifyState('verifying')
                      setVerifyMessage('Confirmando el estado de tu suscripción con PayPal…')
                      setPollRunId((current) => current + 1)
                    }}
                  >
                    <SfIcon name="refresh" size={16} />
                    <span>Reintentar verificación</span>
                  </button>
                  <button
                    type="button"
                    className="ob-btn ob-btn-full"
                    disabled={planAction !== null}
                    onClick={() => void handleChooseFreePlan()}
                  >
                    {planAction === 'free' && <span className="ob-spinner" aria-hidden="true" />}
                    <span>Continuar con Gratis</span>
                  </button>
                </div>
              </>
            )}

            {(effectiveVerifyState === 'cancelled' || effectiveVerifyState === 'rejected') && (
              <>
                <span className="ob-verify-badge is-error" aria-hidden="true">
                  <SfIcon name="exclamation" size={28} />
                </span>
                <h1>
                  {effectiveVerifyState === 'cancelled' ? 'Pago cancelado' : 'Pago rechazado'}
                </h1>
                <p>{effectiveVerifyMessage}</p>

                {planError && (
                  <div className="ob-banner ob-banner-error" role="alert">
                    <SfIcon name="exclamation" size={16} />
                    <span>{planError}</span>
                  </div>
                )}

                <div className="ob-verify-actions">
                  <button
                    type="button"
                    className="ob-btn ob-btn-primary ob-btn-full"
                    disabled={planAction !== null}
                    onClick={() => void handleChooseProPlan()}
                  >
                    {planAction === 'pro' && <span className="ob-spinner" aria-hidden="true" />}
                    <span>{planAction === 'pro' ? 'Redirigiendo a PayPal…' : 'Reintentar con Pro'}</span>
                  </button>
                  <button
                    type="button"
                    className="ob-btn ob-btn-full"
                    disabled={planAction !== null}
                    onClick={() => void handleChooseFreePlan()}
                  >
                    {planAction === 'free' && <span className="ob-spinner" aria-hidden="true" />}
                    <span>{planAction === 'free' ? 'Activando…' : 'Continuar con Gratis'}</span>
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  )
}
