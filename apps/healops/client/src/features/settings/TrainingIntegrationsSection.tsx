import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { ModelIntegrationSkeleton } from '../../shared/ui/Skeleton'

interface TrainingIntegrationsResponse {
  publicHealopsUrl: string
  githubRepo: string
  githubBranch: string
  githubNotebookPath: string
  hasGithubToken: boolean
  colabNotebookUrl: string
}

type ExecutionMode = 'local' | 'remote'

function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return false
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.length > 0
  } catch {
    return false
  }
}

export function TrainingIntegrationsSection({ isAdmin }: { isAdmin: boolean }) {
  const { session, csrfToken } = useAuth()
  const [config, setConfig] = useState<TrainingIntegrationsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const [githubRepo, setGithubRepo] = useState('')
  const [githubBranch, setGithubBranch] = useState('dev')
  const [executionMode, setExecutionMode] = useState<ExecutionMode>('local')
  const [publicHealopsUrl, setPublicHealopsUrl] = useState('')

  const syncDraftFromConfig = useCallback((res: TrainingIntegrationsResponse) => {
    const url = res.publicHealopsUrl.trim()
    setGithubRepo(res.githubRepo)
    setGithubBranch(res.githubBranch)
    setPublicHealopsUrl(res.publicHealopsUrl)
    setExecutionMode(url.length > 0 ? 'remote' : 'local')
  }, [])

  const loadConfig = useCallback(async () => {
    if (!session) return
    setLoading(true)
    try {
      const res = await request<TrainingIntegrationsResponse>('/api/v1/training/integrations', {
        token: session.accessToken,
      })
      setConfig(res)
      syncDraftFromConfig(res)
      setError('')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setLoading(false)
    }
  }, [session, syncDraftFromConfig])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  const trimmedRepo = githubRepo.trim()
  const trimmedBranch = githubBranch.trim()
  const effectivePublicUrl = executionMode === 'local' ? '' : publicHealopsUrl.trim()

  const step1Complete = trimmedRepo.length > 0 && trimmedBranch.length > 0
  const remoteUrlValid = isValidHttpUrl(publicHealopsUrl)
  const step2Complete = executionMode === 'local' || remoteUrlValid

  const savedRepo = config?.githubRepo.trim() ?? ''
  const savedBranch = config?.githubBranch.trim() ?? ''
  const savedPublicUrl = config?.publicHealopsUrl.trim() ?? ''

  const hasUnsavedChanges = Boolean(
    config &&
      (trimmedRepo !== savedRepo ||
        trimmedBranch !== savedBranch ||
        effectivePublicUrl !== savedPublicUrl),
  )

  const canSave = isAdmin && editing && !saving && hasUnsavedChanges && step2Complete

  const warningIndicator = (() => {
    if (!step1Complete) {
      return 'Completa repositorio y rama'
    }
    if (executionMode === 'remote' && !remoteUrlValid) {
      return publicHealopsUrl.trim().length === 0 ? 'Falta URL pública' : 'URL pública inválida'
    }
    return null
  })()

  const startEditing = () => {
    if (!isAdmin || !config) return
    syncDraftFromConfig(config)
    setError('')
    setEditing(true)
  }

  const cancelEditing = () => {
    if (config) {
      syncDraftFromConfig(config)
    }
    setError('')
    setEditing(false)
  }

  const selectExecutionMode = (mode: ExecutionMode) => {
    if (!isAdmin || !editing) return
    setExecutionMode(mode)
    if (mode === 'local') {
      setPublicHealopsUrl('')
    }
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (!session || !canSave) return
    setSaving(true)
    setError('')
    try {
      const res = await request<TrainingIntegrationsResponse>('/api/v1/training/integrations', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: {
          publicHealopsUrl: effectivePublicUrl,
          githubRepo: trimmedRepo,
          githubBranch: trimmedBranch,
        },
      })
      const nextUrl = res.publicHealopsUrl.trim()
      setConfig(res)
      syncDraftFromConfig(res)
      setEditing(false)
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `training-cfg-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Integración guardada',
            detail:
              nextUrl.length > 0
                ? 'Servidor público actualizado'
                : 'Modo local actualizado',
          },
        }),
      )
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSaving(false)
    }
  }

  if (loading || !config) {
    return <ModelIntegrationSkeleton label="Cargando integración…" />
  }

  return (
    <form className="model-integration-form" onSubmit={(e) => void handleSave(e)}>
      {error && (
        <div className="inline-alert inline-alert-error" role="alert">
          <SfIcon name="exclamation" size={16} />
          <span>{error}</span>
        </div>
      )}

      <section className="model-integration-card" aria-label="Configuración de integración del modelo">
        <div className="model-integration-step">
          <div
            className={`model-step-badge${step1Complete ? ' is-complete' : ''}`}
            aria-label={step1Complete ? 'Paso 1 completado' : 'Paso 1'}
          >
            {step1Complete ? <SfIcon name="checkmark" size={14} /> : <span>1</span>}
          </div>

          <div className="model-step-content">
            <div className="model-step-header">
              <h3>Cuaderno en GitHub</h3>
              <p>Repositorio público desde donde Google Colab abre el cuaderno al consultarlo.</p>
            </div>

            {editing ? (
              <div className="model-step-fields-row">
                <label className="model-integration-field">
                  <span className="model-integration-label">
                    <SfIcon name="github" size={14} />
                    <span>Repositorio GitHub</span>
                  </span>
                  <input
                    type="text"
                    value={githubRepo}
                    disabled={!isAdmin}
                    placeholder="usuario/repositorio"
                    autoComplete="off"
                    onChange={(e) => setGithubRepo(e.target.value)}
                  />
                </label>

                <label className="model-integration-field">
                  <span className="model-integration-label">
                    <SfIcon name="gitBranch" size={14} />
                    <span>Rama del cuaderno</span>
                  </span>
                  <input
                    type="text"
                    value={githubBranch}
                    disabled={!isAdmin}
                    placeholder="dev"
                    autoComplete="off"
                    onChange={(e) => setGithubBranch(e.target.value)}
                  />
                </label>
              </div>
            ) : (
              <div className="model-readonly-grid">
                <div className="model-readonly-item">
                  <span className="model-readonly-icon" aria-hidden="true">
                    <SfIcon name="github" size={16} />
                  </span>
                  <div className="model-readonly-copy">
                    <span className="model-readonly-label">Repositorio GitHub</span>
                    <span className={`model-readonly-value${trimmedRepo ? '' : ' is-empty'}`}>
                      {trimmedRepo || 'Sin configurar'}
                    </span>
                  </div>
                </div>

                <div className="model-readonly-item">
                  <span className="model-readonly-icon" aria-hidden="true">
                    <SfIcon name="gitBranch" size={16} />
                  </span>
                  <div className="model-readonly-copy">
                    <span className="model-readonly-label">Rama del cuaderno</span>
                    <span className={`model-readonly-value${trimmedBranch ? '' : ' is-empty'}`}>
                      {trimmedBranch || 'Sin configurar'}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="model-integration-divider" role="separator" />

        <div className="model-integration-step">
          <div
            className={`model-step-badge${step2Complete ? ' is-complete' : ''}`}
            aria-label={step2Complete ? 'Paso 2 completado' : 'Paso 2'}
          >
            {step2Complete ? <SfIcon name="checkmark" size={14} /> : <span>2</span>}
          </div>

          <div className="model-step-content">
            <div className="model-step-header">
              <h3>Entorno de ejecución</h3>
              <p>Define cómo se sincronizan el conjunto de datos y las fases de entrenamiento con Colab.</p>
            </div>

            {editing ? (
              <>
                <div
                  className="model-mode-grid"
                  role="radiogroup"
                  aria-label="Entorno de ejecución de integración"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={executionMode === 'local'}
                    disabled={!isAdmin}
                    className={`model-mode-tile${executionMode === 'local' ? ' is-selected' : ''}`}
                    onClick={() => selectExecutionMode('local')}
                  >
                    <div className="model-mode-tile-top">
                      <span className="model-mode-tile-heading">
                        <span className="model-mode-tile-icon" aria-hidden="true">
                          <SfIcon name="terminal" size={16} />
                        </span>
                        <span className="model-mode-tile-title">Entorno local</span>
                      </span>
                      <span className="model-mode-radio" aria-hidden="true">
                        {executionMode === 'local' && <SfIcon name="checkmark" size={12} />}
                      </span>
                    </div>
                    <p className="model-mode-tile-desc">
                      El CSV permanece en local y Colab CLI sincroniza los resultados directamente.
                    </p>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={executionMode === 'remote'}
                    disabled={!isAdmin}
                    className={`model-mode-tile${executionMode === 'remote' ? ' is-selected' : ''}`}
                    onClick={() => selectExecutionMode('remote')}
                  >
                    <div className="model-mode-tile-top">
                      <span className="model-mode-tile-heading">
                        <span className="model-mode-tile-icon" aria-hidden="true">
                          <SfIcon name="globe" size={16} />
                        </span>
                        <span className="model-mode-tile-title">Servidor público</span>
                      </span>
                      <span className="model-mode-radio" aria-hidden="true">
                        {executionMode === 'remote' && <SfIcon name="checkmark" size={12} />}
                      </span>
                    </div>
                    <p className="model-mode-tile-desc">
                      Colab reporta las fases del entrenamiento a un endpoint público de HealOps.
                    </p>
                  </button>
                </div>

                {executionMode === 'remote' && (
                  <div className="model-remote-disclosure">
                    <label className="model-integration-field">
                      <span className="model-integration-label">
                        <SfIcon name="globe" size={14} />
                        <span>URL pública de HealOps</span>
                      </span>
                      <input
                        type="url"
                        value={publicHealopsUrl}
                        disabled={!isAdmin}
                        placeholder="https://healops.ejemplo.com"
                        autoComplete="url"
                        onChange={(e) => setPublicHealopsUrl(e.target.value)}
                      />
                    </label>
                  </div>
                )}
              </>
            ) : (
              <div className="model-readonly-mode">
                <span className="model-readonly-icon is-accent" aria-hidden="true">
                  <SfIcon name={executionMode === 'remote' ? 'globe' : 'terminal'} size={16} />
                </span>
                <div className="model-readonly-copy">
                  <span className="model-readonly-value">
                    {executionMode === 'remote' ? 'Servidor público' : 'Entorno local'}
                  </span>
                  <span className="model-readonly-sub">
                    {executionMode === 'remote'
                      ? (effectivePublicUrl || 'URL pública pendiente de configurar')
                      : 'El CSV permanece en local y Colab CLI sincroniza los resultados directamente.'}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {(warningIndicator || isAdmin) && (
          <footer className={`model-integration-footer${warningIndicator ? '' : ' is-actions-only'}`}>
            {warningIndicator && (
              <div className="model-integration-status" role="status" aria-live="polite">
                <span className="traffic-dot tone-amber" aria-hidden="true" />
                <span>{warningIndicator}</span>
              </div>
            )}

            {isAdmin && (
              <div className="model-integration-actions">
                {editing ? (
                  <>
                    <button
                      type="button"
                      className="model-integration-cancel-btn"
                      disabled={saving}
                      onClick={cancelEditing}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="model-integration-save-btn"
                      disabled={!canSave}
                    >
                      {saving ? 'Guardando…' : 'Guardar cambios'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="model-integration-edit-btn"
                    onClick={startEditing}
                  >
                    <SfIcon name="pencil" size={14} />
                    <span>Editar</span>
                  </button>
                )}
              </div>
            )}
          </footer>
        )}
      </section>
    </form>
  )
}
