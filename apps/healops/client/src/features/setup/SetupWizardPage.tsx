import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { ApiError, isAbortError } from '../../shared/api/client'
import type {
  SetupOverviewResponse,
  SetupSecretItem,
  SetupSectionId,
  SetupSectionStatus,
  SetupSelfTestResponse,
} from '../../shared/api/contracts'
import {
  getSetupStatus,
  saveSetupSecrets,
  testSetupSection,
} from '../../shared/api/onboarding'
import { ColorSchemeToggle } from '../../shared/theme/ColorSchemeToggle'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import './setup.css'

export interface SetupWizardPageProps {
  onComplete?: () => void
}

type PayPalEnvironment = 'sandbox' | 'live'
type CloudProvider = 'azure' | 'aws'

interface SectionMeta {
  id: SetupSectionId
  shortLabel: string
  defaultTitle: string
  icon: SfIconName
  instructions: string
}

const SECTION_ORDER: readonly SectionMeta[] = [
  {
    id: 'ml',
    shortLabel: 'Modelo ML',
    defaultTitle: 'Modelo ML',
    icon: 'cpu',
    instructions:
      'Obtén las credenciales del servicio de inferencia o cuenta de servicio desde tu proveedor de ML o Google Cloud Console para habilitar diagnósticos asistidos.',
  },
  {
    id: 'google',
    shortLabel: 'Google OAuth',
    defaultTitle: 'Google OAuth',
    icon: 'globe',
    instructions:
      'En Google Cloud Console ve a APIs y servicios → Credenciales → ID de cliente OAuth 2.0 (Aplicación web) y registra la URI de redirección /api/v1/auth/oauth/google/callback.',
  },
  {
    id: 'github',
    shortLabel: 'GitHub OAuth',
    defaultTitle: 'GitHub OAuth',
    icon: 'github',
    instructions:
      'En GitHub ve a Settings → Developer settings → OAuth Apps → New OAuth App y configura /api/v1/auth/oauth/github/callback como Authorization callback URL.',
  },
  {
    id: 'paypal',
    shortLabel: 'PayPal',
    defaultTitle: 'PayPal',
    icon: 'shieldCheck',
    instructions:
      'En PayPal Developer Dashboard ve a Apps & Credentials, selecciona el entorno y copia Client ID, Client Secret, Plan ID de Pro y Webhook ID.',
  },
  {
    id: 'cloud',
    shortLabel: 'Credenciales Cloud',
    defaultTitle: 'Credenciales Cloud',
    icon: 'server',
    instructions:
      'Elige Azure para credenciales de Service Principal (Entra ID) o AWS temporal para credenciales STS de AWS Academy Learner Lab con AWS_SESSION_TOKEN.',
  },
]

const CLOUD_INSTRUCTIONS: Record<CloudProvider, string> = {
  azure:
    'En Microsoft Entra ID registra una aplicación (App registrations) y obtén Tenant ID, Client ID, Client Secret y Subscription ID de tu suscripción.',
  aws:
    'En AWS Academy Learner Lab abre AWS Details → Show para copiar AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY y el token temporal AWS_SESSION_TOKEN.',
}

const PAYPAL_INSTRUCTIONS: Record<PayPalEnvironment, string> = {
  sandbox:
    'Modo Sandbox para pruebas locales: usa las credenciales de tu aplicación Sandbox en PayPal Developer Dashboard.',
  live:
    'Modo Live para cobros reales: usa las credenciales de tu aplicación Live verificada en PayPal Developer Dashboard.',
}

function sourceBadgeLabel(source: SetupSecretItem['source']): string {
  if (source === 'env') return 'Configurado · Entorno'
  if (source === 'database') return 'Configurado · Cifrado'
  return 'Configurado'
}

function formatCheckedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function SetupWizardPage({ onComplete }: SetupWizardPageProps) {
  const navigate = useNavigate()
  const { session, csrfToken } = useAuth()
  const token = session?.accessToken ?? null

  const [overview, setOverview] = useState<SetupOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [notAvailable, setNotAvailable] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<SetupSectionId>('ml')

  const [paypalEnv, setPaypalEnv] = useState<PayPalEnvironment>('sandbox')
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>('aws')

  // Write-only draft values keyed by secret.key
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [replacingKeys, setReplacingKeys] = useState<Record<string, boolean>>({})
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [savingKeys, setSavingKeys] = useState<Record<string, boolean>>({})
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({})

  const [testingSection, setTestingSection] = useState<Record<string, boolean>>({})
  const [testResults, setTestResults] = useState<Partial<Record<SetupSectionId, SetupSelfTestResponse>>>({})
  const [testErrors, setTestErrors] = useState<Partial<Record<SetupSectionId, string>>>({})

  const fetchOverview = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const data = await getSetupStatus({ token, signal })
        if (signal?.aborted) return
        setOverview(data)
        setNotAvailable(false)
        setLoadError(null)

        const paypalSec = data.sections.find((s) => s.id === 'paypal')
        if (paypalSec?.activeProvider === 'live' || paypalSec?.activeProvider === 'sandbox') {
          setPaypalEnv(paypalSec.activeProvider)
        }
        const cloudSec = data.sections.find((s) => s.id === 'cloud')
        if (cloudSec?.activeProvider === 'azure' || cloudSec?.activeProvider === 'aws') {
          setCloudProvider(cloudSec.activeProvider)
        }
      } catch (error) {
        if (isAbortError(error)) return
        if (error instanceof ApiError && error.status === 404) {
          setNotAvailable(true)
          setOverview(null)
          setLoadError(null)
        } else {
          setLoadError(
            error instanceof ApiError
              ? error.message
              : 'No pudimos cargar el estado de configuración.',
          )
        }
      } finally {
        if (!signal?.aborted) setLoading(false)
      }
    },
    [token],
  )

  useEffect(() => {
    const controller = new AbortController()
    void fetchOverview(controller.signal)
    return () => controller.abort()
  }, [fetchOverview])

  const sectionsById = useMemo(() => {
    const map = new Map<SetupSectionId, SetupSectionStatus>()
    for (const sec of overview?.sections ?? []) {
      map.set(sec.id, sec)
    }
    return map
  }, [overview])

  const configuredCount = useMemo(
    () => SECTION_ORDER.filter((meta) => sectionsById.get(meta.id)?.configured).length,
    [sectionsById],
  )

  const handleJumpToSection = (id: SetupSectionId) => {
    setActiveSection(id)
    const element = document.getElementById(`setup-section-${id}`)
    element?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const startReplace = (key: string) => {
    setReplacingKeys((prev) => ({ ...prev, [key]: true }))
    setDrafts((prev) => ({ ...prev, [key]: '' }))
    setSaveErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const cancelReplace = (key: string) => {
    setReplacingKeys((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setRevealedKeys((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setSaveErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const handleSaveSecret = async (sectionId: SetupSectionId, secretKey: string) => {
    const rawValue = (drafts[secretKey] ?? '').trim()
    if (!rawValue) {
      setSaveErrors((prev) => ({
        ...prev,
        [secretKey]: 'Ingresa un valor antes de guardar.',
      }))
      return
    }

    setSavingKeys((prev) => ({ ...prev, [secretKey]: true }))
    setSaveErrors((prev) => {
      const next = { ...prev }
      delete next[secretKey]
      return next
    })

    const provider =
      sectionId === 'paypal'
        ? paypalEnv
        : sectionId === 'cloud'
          ? cloudProvider
          : undefined

    try {
      await saveSetupSecrets(
        {
          section: sectionId,
          ...(provider ? { provider } : {}),
          secrets: { [secretKey]: rawValue },
        },
        { token, csrf: csrfToken },
      )
      cancelReplace(secretKey)
      await fetchOverview()
    } catch (error) {
      setSaveErrors((prev) => ({
        ...prev,
        [secretKey]:
          error instanceof ApiError
            ? error.message
            : 'No pudimos guardar el secreto. Inténtalo nuevamente.',
      }))
    } finally {
      setSavingKeys((prev) => {
        const next = { ...prev }
        delete next[secretKey]
        return next
      })
    }
  }

  const handleTestSection = async (sectionId: SetupSectionId) => {
    setTestingSection((prev) => ({ ...prev, [sectionId]: true }))
    setTestErrors((prev) => {
      const next = { ...prev }
      delete next[sectionId]
      return next
    })

    const provider =
      sectionId === 'paypal'
        ? paypalEnv
        : sectionId === 'cloud'
          ? cloudProvider
          : undefined

    try {
      const result = await testSetupSection(sectionId, {
        token,
        csrf: csrfToken,
        ...(provider ? { provider } : {}),
      })
      setTestResults((prev) => ({ ...prev, [sectionId]: result }))
    } catch (error) {
      setTestErrors((prev) => ({
        ...prev,
        [sectionId]:
          error instanceof ApiError
            ? error.message
            : 'No pudimos completar la prueba de conexión.',
      }))
    } finally {
      setTestingSection((prev) => ({ ...prev, [sectionId]: false }))
    }
  }

  const goHome = () => {
    if (onComplete) {
      onComplete()
      return
    }
    navigate('/', { replace: true })
  }

  if (notAvailable) {
    return (
      <main className="setup-page">
        <div className="setup-center-wrap">
          <section className="setup-unavailable-card" role="region" aria-label="Página no disponible">
            <span className="setup-unavailable-icon" aria-hidden="true">
              <SfIcon name="lock" size={26} />
            </span>
            <h1>Página no disponible</h1>
            <p>
              El asistente de configuración solo está habilitado cuando el entorno se ejecuta en
              modo de configuración inicial.
            </p>
            <button type="button" className="setup-btn setup-btn-primary" onClick={goHome}>
              <SfIcon name="house" size={16} />
              <span>Ir al inicio</span>
            </button>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main className="setup-page">
      <div className="setup-topbar-wrap">
        <header className="setup-topbar" aria-label="Progreso de configuración">
          <div className="setup-topbar-brand">
            <span className="setup-brand-mark" aria-hidden="true">
              <SfIcon name="healopsMark" size={18} />
            </span>
            <span className="setup-brand-title">Configuración</span>
          </div>

          <nav className="setup-progress-nav" aria-label="Secciones de configuración">
            {SECTION_ORDER.map((meta) => {
              const sec = sectionsById.get(meta.id)
              const done = Boolean(sec?.configured)
              const isActive = activeSection === meta.id
              return (
                <button
                  key={meta.id}
                  type="button"
                  className={`setup-progress-pill${isActive ? ' is-active' : ''}${done ? ' is-done' : ''}`}
                  onClick={() => handleJumpToSection(meta.id)}
                >
                  <span className="setup-pill-status" aria-hidden="true">
                    <SfIcon name={done ? 'checkmarkCircle' : 'clock'} size={14} />
                  </span>
                  <span>{meta.shortLabel}</span>
                </button>
              )
            })}
          </nav>

          <div className="setup-topbar-actions">
            {!loading && overview && (
              <span className="setup-topbar-counter" aria-live="polite">
                {configuredCount} de {SECTION_ORDER.length}
              </span>
            )}
            <ColorSchemeToggle />
            <button type="button" className="setup-btn setup-btn-ghost" onClick={goHome}>
              <span>Ir al inicio</span>
            </button>
          </div>
        </header>
      </div>

      <div className="setup-container">
        <div className="setup-header">
          <div>
            <h1>Asistente de configuración</h1>
            <p>
              Configura las integraciones externas de HealOps de forma segura. Los secretos
              guardados nunca se exponen en pantalla después de almacenarse.
            </p>
          </div>
          {overview && (
            <span className="setup-env-pill">
              <SfIcon name="shieldCheck" size={15} />
              <span>Entorno {overview.appEnv}</span>
            </span>
          )}
        </div>

        {loading && (
          <div className="setup-container" aria-busy="true" aria-label="Cargando configuración">
            <div className="setup-skeleton-card" />
            <div className="setup-skeleton-card" />
            <div className="setup-skeleton-card" />
          </div>
        )}

        {!loading && loadError && (
          <section className="setup-card" role="alert">
            <div className="setup-test-feedback is-error">
              <SfIcon name="exclamation" size={18} />
              <span>{loadError}</span>
            </div>
            <div>
              <button
                type="button"
                className="setup-btn setup-btn-primary"
                onClick={() => {
                  setLoading(true)
                  void fetchOverview()
                }}
              >
                <SfIcon name="refresh" size={15} />
                <span>Reintentar</span>
              </button>
            </div>
          </section>
        )}

        {!loading && !loadError && overview && SECTION_ORDER.map((meta) => {
          const section = sectionsById.get(meta.id)
          const allSecrets = section?.secrets ?? []
          const visibleSecrets =
            meta.id === 'cloud'
              ? allSecrets.filter(
                  (item) =>
                    item.category === cloudProvider || item.category === 'general',
                )
              : allSecrets

          const instructions =
            meta.id === 'paypal'
              ? PAYPAL_INSTRUCTIONS[paypalEnv]
              : meta.id === 'cloud'
                ? CLOUD_INSTRUCTIONS[cloudProvider]
                : meta.instructions

          const isTesting = Boolean(testingSection[meta.id])
          const testResult = testResults[meta.id]
          const testError = testErrors[meta.id]

          return (
            <section
              key={meta.id}
              id={`setup-section-${meta.id}`}
              className="setup-card"
              onMouseEnter={() => setActiveSection(meta.id)}
            >
              <div className="setup-card-header">
                <div className="setup-card-title-group">
                  <span className="setup-section-icon" aria-hidden="true">
                    <SfIcon name={meta.icon} size={20} />
                  </span>
                  <div>
                    <h2>{section?.title || meta.defaultTitle}</h2>
                    <p className="setup-card-instructions">{instructions}</p>
                  </div>
                </div>

                <div className="setup-card-header-right">
                  {section?.configured ? (
                    <span className="setup-badge setup-badge-ok">
                      <SfIcon name="checkmarkCircle" size={14} />
                      <span>Configurado</span>
                    </span>
                  ) : (
                    <span className="setup-badge setup-badge-pending">
                      <SfIcon name="clock" size={14} />
                      <span>Pendiente</span>
                    </span>
                  )}
                </div>
              </div>

              {meta.id === 'paypal' && (
                <div className="setup-segmented" role="radiogroup" aria-label="Entorno de PayPal">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paypalEnv === 'sandbox'}
                    className={`setup-segmented-btn${paypalEnv === 'sandbox' ? ' is-active' : ''}`}
                    onClick={() => setPaypalEnv('sandbox')}
                  >
                    Sandbox
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={paypalEnv === 'live'}
                    className={`setup-segmented-btn${paypalEnv === 'live' ? ' is-active' : ''}`}
                    onClick={() => setPaypalEnv('live')}
                  >
                    Live
                  </button>
                </div>
              )}

              {meta.id === 'cloud' && (
                <div className="setup-segmented" role="radiogroup" aria-label="Proveedor Cloud">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cloudProvider === 'azure'}
                    className={`setup-segmented-btn${cloudProvider === 'azure' ? ' is-active' : ''}`}
                    onClick={() => setCloudProvider('azure')}
                  >
                    Azure
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={cloudProvider === 'aws'}
                    className={`setup-segmented-btn${cloudProvider === 'aws' ? ' is-active' : ''}`}
                    onClick={() => setCloudProvider('aws')}
                  >
                    AWS temporal
                  </button>
                </div>
              )}

              <div className="setup-secrets-list">
                {visibleSecrets.map((item) => {
                  const isReplacing = Boolean(replacingKeys[item.key])
                  const isReadOnly = item.configured && !isReplacing
                  const isSaving = Boolean(savingKeys[item.key])
                  const isRevealed = Boolean(revealedKeys[item.key])
                  const draftValue = drafts[item.key] ?? ''
                  const rowError = saveErrors[item.key]
                  const inputId = `setup-secret-${item.key}`

                  return (
                    <div key={item.key} className="setup-secret-row">
                      <div className="setup-secret-top">
                        <div className="setup-secret-meta">
                          <label htmlFor={isReadOnly ? undefined : inputId} className="setup-secret-label">
                            {item.label}
                          </label>
                          <code className="setup-secret-key">{item.key}</code>
                        </div>

                        {item.configured ? (
                          <span className="setup-badge setup-badge-ok">
                            <SfIcon name="shieldCheck" size={13} />
                            <span>{sourceBadgeLabel(item.source)}</span>
                          </span>
                        ) : (
                          <span
                            className={`setup-badge ${
                              item.required ? 'setup-badge-pending' : 'setup-badge-optional'
                            }`}
                          >
                            <SfIcon name="clock" size={13} />
                            <span>{item.required ? 'Requerido' : 'Opcional'}</span>
                          </span>
                        )}
                      </div>

                      {isReadOnly ? (
                        <div className="setup-secret-readonly">
                          <span className="setup-secret-preview" aria-label="Vista enmascarada del secreto">
                            {item.maskedPreview || '••••••••••••'}
                          </span>
                          <button
                            type="button"
                            className="setup-btn"
                            onClick={() => startReplace(item.key)}
                          >
                            <SfIcon name="pencil" size={14} />
                            <span>Reemplazar</span>
                          </button>
                        </div>
                      ) : (
                        <div className="setup-secret-editor">
                          <div className="setup-input-wrap">
                            <input
                              id={inputId}
                              className="setup-input"
                              type={item.sensitive && !isRevealed ? 'password' : 'text'}
                              autoComplete="off"
                              spellCheck={false}
                              placeholder={
                                item.configured
                                  ? `Nuevo valor para ${item.key}`
                                  : `Ingresa ${item.key}`
                              }
                              value={draftValue}
                              disabled={isSaving}
                              onChange={(event) => {
                                const val = event.target.value
                                setDrafts((prev) => ({ ...prev, [item.key]: val }))
                                if (rowError) {
                                  setSaveErrors((prev) => {
                                    const next = { ...prev }
                                    delete next[item.key]
                                    return next
                                  })
                                }
                              }}
                            />
                            {item.sensitive && (
                              <button
                                type="button"
                                className="setup-eye-btn"
                                aria-label={isRevealed ? 'Ocultar valor' : 'Mostrar valor'}
                                aria-pressed={isRevealed}
                                onClick={() =>
                                  setRevealedKeys((prev) => ({
                                    ...prev,
                                    [item.key]: !prev[item.key],
                                  }))
                                }
                              >
                                <SfIcon name={isRevealed ? 'eyeSlash' : 'eye'} size={16} />
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            className="setup-btn setup-btn-primary"
                            disabled={isSaving || draftValue.trim().length === 0}
                            onClick={() => void handleSaveSecret(meta.id, item.key)}
                          >
                            {isSaving && <span className="setup-spinner" aria-hidden="true" />}
                            <span>{isSaving ? 'Guardando…' : 'Guardar'}</span>
                          </button>

                          {item.configured && (
                            <button
                              type="button"
                              className="setup-btn setup-btn-ghost"
                              disabled={isSaving}
                              onClick={() => cancelReplace(item.key)}
                            >
                              Cancelar
                            </button>
                          )}
                        </div>
                      )}

                      {rowError && (
                        <div className="setup-test-feedback is-error" role="alert">
                          <SfIcon name="exclamation" size={16} />
                          <span>{rowError}</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              <div className="setup-card-footer">
                <button
                  type="button"
                  className="setup-btn"
                  disabled={isTesting}
                  onClick={() => void handleTestSection(meta.id)}
                >
                  {isTesting ? (
                    <span className="setup-spinner" aria-hidden="true" />
                  ) : (
                    <SfIcon name="bolt" size={15} />
                  )}
                  <span>{isTesting ? 'Probando conexión…' : 'Probar conexión'}</span>
                </button>
              </div>

              {testError && (
                <div className="setup-test-feedback is-error" role="alert" aria-live="polite">
                  <SfIcon name="exclamation" size={17} />
                  <span>{testError}</span>
                </div>
              )}

              {testResult && !testError && (
                <div
                  className={`setup-test-feedback ${testResult.ok ? 'is-ok' : 'is-error'}`}
                  role="status"
                  aria-live="polite"
                >
                  <SfIcon
                    name={testResult.ok ? 'checkmarkCircle' : 'exclamation'}
                    size={17}
                  />
                  <div>
                    <span>{testResult.message}</span>
                    <span className="setup-test-time">
                      Verificado a las {formatCheckedAt(testResult.checkedAt)}
                    </span>
                  </div>
                </div>
              )}
            </section>
          )
        })}
      </div>
    </main>
  )
}
