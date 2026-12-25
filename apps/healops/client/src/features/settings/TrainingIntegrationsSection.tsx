import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SectionSkeleton } from '../../shared/ui/Skeleton'

interface DriveUploadResult {
  status: string
  fileId: string | null
  fileName: string
  webViewLink: string | null
  uploadedAt: string
  error: string | null
}

interface TrainingIntegrationsResponse {
  publicHealopsUrl: string
  githubRepo: string
  githubBranch: string
  githubNotebookPath: string
  hasGithubToken: boolean
  colabNotebookUrl: string
  driveFolderId: string
  driveFileName: string
  hasDriveCredentials: boolean
  driveServiceAccountEmail: string | null
  driveConfigured: boolean
  lastDriveUpload: DriveUploadResult | null
}

type IntegrationSubtab = 'drive' | 'github'

export function TrainingIntegrationsSection({ isAdmin }: { isAdmin: boolean }) {
  const { session, csrfToken } = useAuth()
  const [subtab, setSubtab] = useState<IntegrationSubtab>('drive')
  const [config, setConfig] = useState<TrainingIntegrationsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testingDrive, setTestingDrive] = useState(false)
  const [error, setError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [copiedEmail, setCopiedEmail] = useState(false)

  const [driveFolderId, setDriveFolderId] = useState('')
  const [driveFileName, setDriveFileName] = useState('healops_latest.csv')
  const [driveJsonDraft, setDriveJsonDraft] = useState('')
  const [githubRepo, setGithubRepo] = useState('')
  const [githubBranch, setGithubBranch] = useState('dev')
  const [publicHealopsUrl, setPublicHealopsUrl] = useState('')
  const jsonInputRef = useRef<HTMLInputElement>(null)

  const loadConfig = useCallback(async () => {
    if (!session) return
    setLoading(true)
    try {
      const res = await request<TrainingIntegrationsResponse>('/api/v1/training/integrations', {
        token: session.accessToken,
      })
      setConfig(res)
      setDriveFolderId(res.driveFolderId)
      setDriveFileName(res.driveFileName || 'healops_latest.csv')
      setGithubRepo(res.githubRepo)
      setGithubBranch(res.githubBranch)
      setPublicHealopsUrl(res.publicHealopsUrl)
      setError('')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setLoading(false)
    }
  }, [session])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  const handleLoadJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      setDriveJsonDraft(text)
      setStatusMessage(`Archivo ${file.name} cargado. Presiona Guardar para aplicarlo.`)
      setError('')
    } catch {
      setError('No se pudo leer el archivo JSON seleccionado.')
    }
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (!session || !isAdmin || saving) return
    setSaving(true)
    setError('')
    setStatusMessage('')
    try {
      const res = await request<TrainingIntegrationsResponse>('/api/v1/training/integrations', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: {
          publicHealopsUrl,
          githubRepo,
          githubBranch,
          driveFolderId,
          driveFileName,
          ...(driveJsonDraft.trim() ? { driveServiceAccountJson: driveJsonDraft.trim() } : {}),
        },
      })
      setConfig(res)
      setDriveJsonDraft('')
      setStatusMessage('Integraciones de entrenamiento guardadas correctamente.')
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `training-cfg-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Integraciones guardadas',
            detail: res.driveConfigured ? 'Google Drive y GitHub listos' : 'Configuración actualizada',
          },
        }),
      )
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSaving(false)
    }
  }

  const handleTestDrive = async () => {
    if (!session || !isAdmin || testingDrive) return
    setTestingDrive(true)
    setError('')
    setStatusMessage('')
    try {
      const res = await request<{ ok: boolean; folderName: string }>('/api/v1/training/integrations/test-drive', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
      })
      setStatusMessage(`Conexión verificada con la carpeta "${res.folderName}" en Google Drive.`)
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `drive-ok-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Google Drive conectado',
            detail: res.folderName,
          },
        }),
      )
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setTestingDrive(false)
    }
  }

  const copyServiceEmail = async () => {
    if (!config?.driveServiceAccountEmail) return
    try {
      await navigator.clipboard.writeText(config.driveServiceAccountEmail)
      setCopiedEmail(true)
      window.setTimeout(() => setCopiedEmail(false), 2000)
    } catch {
      setError('No se pudo copiar el correo de la cuenta de servicio.')
    }
  }

  if (loading || !config) {
    return <SectionSkeleton label="Cargando integraciones de entrenamiento…" />
  }

  return (
    <form className="training-cfg-stack" onSubmit={(e) => void handleSave(e)}>
      <div className="training-cfg-subbar">
        <div className="ios-segmented-control" role="tablist" aria-label="Subsecciones de entrenamiento">
          <button
            type="button"
            role="tab"
            aria-selected={subtab === 'drive'}
            className={`ios-segment${subtab === 'drive' ? ' is-active' : ''}`}
            onClick={() => setSubtab('drive')}
          >
            <SfIcon name="server" size={14} />
            <span>Google Drive</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subtab === 'github'}
            className={`ios-segment${subtab === 'github' ? ' is-active' : ''}`}
            onClick={() => setSubtab('github')}
          >
            <SfIcon name="cpu" size={14} />
            <span>GitHub y servidor</span>
          </button>
        </div>

        <span className="status-traffic-pill">
          <span className={`traffic-dot tone-${config.driveConfigured ? 'green' : 'amber'}`} aria-hidden="true" />
          <span>{config.driveConfigured ? 'Drive conectado' : 'Drive pendiente'}</span>
        </span>
      </div>

      {error && (
        <div className="inline-alert inline-alert-error" role="alert">
          <SfIcon name="exclamation" size={16} />
          <span>{error}</span>
        </div>
      )}
      {statusMessage && (
        <div className="training-upload-ok" role="status">
          <SfIcon name="checkmarkCircle" size={16} />
          <span>{statusMessage}</span>
        </div>
      )}

      {subtab === 'drive' && (
        <div className="training-cfg-section-grid">
          <article className="detail-card training-cfg-card">
            <div className="training-cfg-title-row">
              <span className="health-icon-badge" aria-hidden="true">
                <SfIcon name="server" size={16} />
              </span>
              <div>
                <h3>Carpeta de destino</h3>
                <p>Ubicación en Google Drive donde HealOps guarda el CSV para Colab.</p>
              </div>
            </div>

            <div className="training-cfg-fields">
              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="pin" size={14} />
                  <span>ID de carpeta en Google Drive</span>
                </span>
                <input
                  type="text"
                  value={driveFolderId}
                  disabled={!isAdmin}
                  placeholder="Ej: 1idX9YhwIGx17AvnK_r7R_-C1KhaWTBZ2"
                  onChange={(e) => setDriveFolderId(e.target.value)}
                />
              </label>

              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="waveform" size={14} />
                  <span>Nombre del archivo CSV</span>
                </span>
                <input
                  type="text"
                  value={driveFileName}
                  disabled={!isAdmin}
                  placeholder="healops_latest.csv"
                  onChange={(e) => setDriveFileName(e.target.value)}
                />
              </label>
            </div>
          </article>

          <article className="detail-card training-cfg-card">
            <div className="training-cfg-title-row">
              <span className="health-icon-badge" aria-hidden="true">
                <SfIcon name="shieldCheck" size={16} />
              </span>
              <div>
                <h3>Credenciales de Google Cloud</h3>
                <p>Cuenta de servicio con permiso de Editor sobre tu carpeta.</p>
              </div>
            </div>

            {config.hasDriveCredentials && !driveJsonDraft ? (
              <div className="training-upload-ok">
                <SfIcon name="checkmarkCircle" size={16} />
                <span>Archivo JSON cargado y protegido en el servidor</span>
              </div>
            ) : (
              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="lock" size={14} />
                  <span>Contenido del archivo Service Account (.json)</span>
                </span>
                <textarea
                  rows={4}
                  value={driveJsonDraft}
                  disabled={!isAdmin}
                  placeholder="Pega aquí el contenido del archivo .json descargado desde Google Cloud Console…"
                  onChange={(e) => setDriveJsonDraft(e.target.value)}
                />
              </label>
            )}

            {isAdmin && (
              <div className="training-cfg-inline">
                <input
                  ref={jsonInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(e) => void handleLoadJsonFile(e)}
                />
                <button
                  type="button"
                  className="button button-secondary training-pill-btn"
                  onClick={() => jsonInputRef.current?.click()}
                >
                  <SfIcon name="plus" size={15} />
                  <span>{config.hasDriveCredentials ? 'Reemplazar .json' : 'Cargar .json'}</span>
                </button>
                <button
                  type="button"
                  className="button button-secondary training-pill-btn"
                  disabled={testingDrive || !config.driveConfigured}
                  onClick={() => void handleTestDrive()}
                >
                  <SfIcon name="bolt" size={15} />
                  <span>{testingDrive ? 'Probando…' : 'Probar conexión Drive'}</span>
                </button>
              </div>
            )}

            {config.driveServiceAccountEmail && (
              <div className="training-cfg-email">
                <div className="training-cfg-email-copy">
                  <small>Cuenta de servicio compartida como Editor:</small>
                  <code>{config.driveServiceAccountEmail}</code>
                </div>
                <button
                  type="button"
                  className="button button-quiet training-pill-btn"
                  onClick={() => void copyServiceEmail()}
                >
                  <SfIcon name={copiedEmail ? 'checkmark' : 'copy'} size={14} />
                  <span>{copiedEmail ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>
            )}
          </article>
        </div>
      )}

      {subtab === 'github' && (
        <div className="training-cfg-section-grid">
          <article className="detail-card training-cfg-card">
            <div className="training-cfg-title-row">
              <span className="health-icon-badge" aria-hidden="true">
                <SfIcon name="play" size={16} />
              </span>
              <div>
                <h3>Cuaderno en GitHub</h3>
                <p>Repositorio público desde donde Google Colab abre notebook.ipynb.</p>
              </div>
            </div>

            <div className="training-cfg-fields">
              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="server" size={14} />
                  <span>Repositorio GitHub</span>
                </span>
                <input
                  type="text"
                  value={githubRepo}
                  disabled={!isAdmin}
                  placeholder="usuario/repositorio"
                  onChange={(e) => setGithubRepo(e.target.value)}
                />
              </label>

              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="sliders" size={14} />
                  <span>Rama del cuaderno</span>
                </span>
                <input
                  type="text"
                  value={githubBranch}
                  disabled={!isAdmin}
                  placeholder="dev"
                  onChange={(e) => setGithubBranch(e.target.value)}
                />
              </label>
            </div>
          </article>

          <article className="detail-card training-cfg-card">
            <div className="training-cfg-title-row">
              <span className="health-icon-badge" aria-hidden="true">
                <SfIcon name="waveform" size={16} />
              </span>
              <div>
                <h3>Servidor público (opcional)</h3>
                <p>Solo necesario si despliegas HealOps fuera de local para recibir fases desde Colab.</p>
              </div>
            </div>

            <div className="training-cfg-fields">
              <label className="training-cfg-field">
                <span className="training-cfg-label">
                  <SfIcon name="bolt" size={14} />
                  <span>URL pública de HealOps</span>
                </span>
                <input
                  type="url"
                  value={publicHealopsUrl}
                  disabled={!isAdmin}
                  placeholder="Déjalo vacío si trabajas en local con Google Drive"
                  onChange={(e) => setPublicHealopsUrl(e.target.value)}
                />
              </label>
            </div>
          </article>
        </div>
      )}

      {isAdmin && (
        <div className="training-cfg-footer">
          <button type="submit" className="button button-primary training-pill-btn" disabled={saving}>
            <SfIcon name="checkmark" size={15} />
            <span>{saving ? 'Guardando…' : 'Guardar cambios'}</span>
          </button>
        </div>
      )}
    </form>
  )
}
