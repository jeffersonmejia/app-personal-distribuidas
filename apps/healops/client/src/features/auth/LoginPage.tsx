import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router'
import { ApiError } from '../../shared/api/client'
import type { OAuthProvidersResponse } from '../../shared/api/contracts'
import { getOAuthProviders } from '../../shared/api/onboarding'
import { useDeviceLocation } from '../../shared/security/useDeviceLocation'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { LoginSkeletonOverlay } from '../../shared/ui/Skeleton'
import { useAuth } from './AuthContext'
import { FederatedLoginPanel } from './FederatedLoginPanel'
import './login.css'

const REMEMBERED_USERNAME_KEY = 'srap.rememberedUsername'
export const RECONNECT_ACTIVE_SECONDS = 15
export const RECONNECT_PAUSE_SECONDS = 20
export const RECONNECT_PROBE_INTERVAL_SECONDS = 3

export function readRememberedUsername(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_USERNAME_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function writeRememberedUsername(username: string | null) {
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

export function isServerConnectivityError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 0 || error.status >= 500
  }
  return true
}

export function LoginPage({ restoring }: { restoring: boolean }) {
  const { signIn, restoreError } = useAuth()
  useDeviceLocation(!restoring)
  const [username, setUsername] = useState(() => readRememberedUsername())
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [rememberMe, setRememberMe] = useState(() => Boolean(readRememberedUsername()))
  const [authError, setAuthError] = useState('')
  const [serviceOffline, setServiceOffline] = useState(false)
  const [reconnectPhase, setReconnectPhase] = useState<'retrying' | 'paused'>('retrying')
  const [reconnectProgress, setReconnectProgress] = useState(0)
  const [reconnectCycle, setReconnectCycle] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [oauthProviders, setOauthProviders] = useState<OAuthProvidersResponse | null>(null)
  const { search } = useLocation()
  const oauthError = new URLSearchParams(search).get('oauth_error')

  useEffect(() => {
    if (restoring || serviceOffline) return
    const controller = new AbortController()
    let active = true
    void getOAuthProviders(controller.signal)
      .then((res) => {
        if (active) setOauthProviders(res)
      })
      .catch(() => {
        // Keep local fallback when OAuth discovery is unavailable.
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [restoring, serviceOffline])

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
    const activeMs = RECONNECT_ACTIVE_SECONDS * 1000
    const pauseMs = RECONNECT_PAUSE_SECONDS * 1000
    const probeMs = RECONNECT_PROBE_INTERVAL_SECONDS * 1000
    let phase: 'retrying' | 'paused' = 'retrying'
    let phaseStartedAt = Date.now()
    let lastProbeAt = phaseStartedAt

    setReconnectPhase('retrying')
    setReconnectProgress(0)

    const runProbe = () => {
      void probeBackend(controller.signal).then((online) => {
        if (!active || controller.signal.aborted) return
        if (online) {
          setServiceOffline(false)
          setReconnectPhase('retrying')
          setReconnectProgress(0)
        }
      })
    }

    runProbe()

    const tickId = window.setInterval(() => {
      if (!active) return
      const now = Date.now()
      const elapsedMs = now - phaseStartedAt
      if (phase === 'retrying') {
        if (elapsedMs >= activeMs) {
          phase = 'paused'
          phaseStartedAt = now
          setReconnectProgress(100)
          setReconnectPhase('paused')
        } else {
          const pct = Math.min(100, Math.round((elapsedMs / activeMs) * 100))
          setReconnectProgress(pct)
          if (now - lastProbeAt >= probeMs) {
            lastProbeAt = now
            runProbe()
          }
        }
      } else if (elapsedMs >= pauseMs) {
        phase = 'retrying'
        phaseStartedAt = now
        lastProbeAt = now
        setReconnectPhase('retrying')
        setReconnectProgress(0)
        runProbe()
      }
    }, 250)

    return () => {
      active = false
      window.clearInterval(tickId)
      controller.abort()
    }
  }, [restoring, serviceOffline, reconnectCycle, probeBackend])

  const handleManualRetry = useCallback(() => {
    if (!serviceOffline || restoring) return
    setReconnectCycle((current) => current + 1)
  }, [serviceOffline, restoring])

  const renderSubmitOrConnectivity = () => {
    if (serviceOffline) {
      if (reconnectPhase === 'paused') {
        return (
          <div className="login-reconnecting-status is-paused" role="status" aria-live="polite">
            <span className="login-offline-label">
              <SfIcon name="cloudSlash" size={14} className="login-submit-offline-icon" />
              <span>Sin conexión</span>
            </span>
            <button
              type="button"
              className="login-retry-icon-btn"
              onClick={handleManualRetry}
              aria-label="Reintentar conexión"
              title="Reintentar"
              tabIndex={restoring ? -1 : 0}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
                <path d="M21 3v5h-5" />
              </svg>
            </button>
          </div>
        )
      }
      return (
        <div className="login-reconnecting-status is-retrying" role="status" aria-live="polite">
          <div className="login-reconnecting-row">
            <SfIcon name="cloudSlash" size={14} className="login-submit-offline-icon" />
            <span>Reconectando</span>
          </div>
          <div
            className="login-reconnect-progress-track"
            role="progressbar"
            aria-label="Progreso de reconexión"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={reconnectProgress}
          >
            <span
              className="login-reconnect-progress-fill"
              style={{ width: `${reconnectProgress}%` }}
            />
          </div>
        </div>
      )
    }
    return (
      <button
        className="button button-primary login-submit"
        disabled={submitting || restoring}
        aria-busy={submitting}
        tabIndex={restoring ? -1 : 0}
      >
        {submitting ? 'Validando…' : 'Entrar'}
      </button>
    )
  }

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

  const localLoginForm = (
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
        <button
          className="login-password-toggle"
          type="button"
          aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          aria-pressed={showPassword}
          onClick={() => setShowPassword((current) => !current)}
          tabIndex={restoring ? -1 : 0}
        >
          <SfIcon name={showPassword ? 'eyeSlash' : 'eye'} className="login-input-icon" size={18} />
        </button>
      </span>
      <label className="login-remember" htmlFor="remember-username">
        <input
          id="remember-username"
          type="checkbox"
          checked={rememberMe}
          onChange={(event) => {
            const checked = event.target.checked
            setRememberMe(checked)
            if (!checked) writeRememberedUsername(null)
          }}
          tabIndex={restoring ? -1 : 0}
        />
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
      {renderSubmitOrConnectivity()}
    </form>
  )

  return (
    <main className="login-layout">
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
              <p className="login-subtitle">Observabilidad y remediación de sistemas</p>
            </header>
            {oauthProviders && (oauthProviders.googleEnabled || oauthProviders.githubEnabled) ? (
              <FederatedLoginPanel
                googleEnabled={oauthProviders.googleEnabled}
                githubEnabled={oauthProviders.githubEnabled}
                localFallbackEnabled={oauthProviders.localFallbackEnabled}
                disabled={serviceOffline || restoring}
                oauthError={oauthError}
                localFormSlot={localLoginForm}
              />
            ) : (
              localLoginForm
            )}
          </div>
        </div>
      </section>
    </main>
  )
}

export const LoginScreen = LoginPage
