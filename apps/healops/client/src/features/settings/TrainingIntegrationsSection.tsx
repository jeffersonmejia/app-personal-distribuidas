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

export function TrainingIntegrationsSection({ isAdmin }: { isAdmin: boolean }) {
  const { session, csrfToken } = useAuth()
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
  const [githubTokenDraft, setGithubTokenDraft] = useState('')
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
          ...(githubTokenDraft.trim() ? { githubToken: githubTokenDraft.trim() } : {}),
          driveFolderId,
          driveFileName,
          ...(driveJsonDraft.trim() ? { driveServiceAccountJson: driveJsonDraft.trim() } : {}),
        },
      })
      setConfig(res)
      setDriveJsonDraft('')
      setGithubTokenDraft('')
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

      <div className="training-cfg-grid">
        <article className="detail-card training-cfg-card">
          <div className="training-cfg-head">
            <div>
              <h3>Google Drive (Google Cloud)</h3>
              <p>Sube el CSV automáticamente a tu carpeta de Drive para que Colab lo lea sin túneles.</p>
            </div>
            <span className="status-traffic-pill">
              <span className={`traffic-dot tone-${config.driveConfigured ? 'green' : 'amber'}`} aria-hidden="true" />
              <span>{config.driveConfigured ? 'Conectado' : 'Pendiente'}</span>
            </span>
          </div>

          <label className="field">
            <span>ID de carpeta en Google Drive</span>
            <input
              type="text"
              value={driveFolderId}
              disabled={!isAdmin}
              placeholder="Ej: 1AbCdEfGhIjKlMnOpQrStUvWxYz"
              onChange={(e) => setDriveFolderId(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Nombre del archivo CSV</span>
            <input
              type="text"
              value={driveFileName}
              disabled={!isAdmin}
              placeholder="healops_latest.csv"
              onChange={(e) => setDriveFileName(e.target.value)}
            />
          </label>

          <div className="field">
            <span>Credenciales Service Account (JSON)</span>
            <textarea
              rows={4}
              value={driveJsonDraft}
              disabled={!isAdmin}
              placeholder={
                config.hasDriveCredentials
                  ? 'Credenciales guardadas. Pega un JSON nuevo solo si deseas reemplazarlas.'
                  : 'Pega aquí el contenido del archivo .json descargado desde Google Cloud Console…'
              }
              onChange={(e) => setDriveJsonDraft(e.target.value)}
            />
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
                  className="button button-secondary"
                  onClick={() => jsonInputRef.current?.click()}
                >
                  Cargar archivo .json
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={testingDrive || !config.driveConfigured}
                  onClick={() => void handleTestDrive()}
                >
                  {testingDrive ? 'Probando…' : 'Probar conexión Drive'}
                </button>
              </div>
            )}
          </div>

          {config.driveServiceAccountEmail && (
            <div className="training-cfg-email">
              <div>
                <small>Comparte tu carpeta de Drive como Editor con:</small>
                <code>{config.driveServiceAccountEmail}</code>
              </div>
              <button
                type="button"
                className="button button-quiet"
                onClick={() => void copyServiceEmail()}
              >
                <SfIcon name={copiedEmail ? 'checkmark' : 'copy'} size={14} />
                <span>{copiedEmail ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
          )}
        </article>

        <article className="detail-card training-cfg-card">
          <div className="training-cfg-head">
            <div>
              <h3>GitHub y servidor público</h3>
              <p>Define de qué repositorio abre Colab el cuaderno y la URL pública si despliegas fuera de local.</p>
            </div>
          </div>

          <label className="field">
            <span>Repositorio GitHub</span>
            <input
              type="text"
              value={githubRepo}
              disabled={!isAdmin}
              placeholder="usuario/repositorio"
              onChange={(e) => setGithubRepo(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Rama del cuaderno</span>
            <input
              type="text"
              value={githubBranch}
              disabled={!isAdmin}
              placeholder="dev"
              onChange={(e) => setGithubBranch(e.target.value)}
            />
          </label>

          <label className="field">
            <span>Token de GitHub (opcional si el repo es privado)</span>
            <input
              type="password"
              value={githubTokenDraft}
              disabled={!isAdmin}
              placeholder={config.hasGithubToken ? 'Token guardado (deja vacío para conservar)' : 'ghp_... (opcional)'}
              onChange={(e) => setGithubTokenDraft(e.target.value)}
            />
          </label>

          <label className="field">
            <span>URL pública de HealOps (opcional)</span>
            <input
              type="url"
              value={publicHealopsUrl}
              disabled={!isAdmin}
              placeholder="https://healops.tudominio.com"
              onChange={(e) => setPublicHealopsUrl(e.target.value)}
            />
          </label>
        </article>
      </div>

      {isAdmin && (
        <div className="training-cfg-footer">
          <button type="submit" className="button button-primary" disabled={saving}>
            {saving ? 'Guardando…' : 'Guardar integraciones'}
          </button>
        </div>
      )}
    </form>
  )
}
