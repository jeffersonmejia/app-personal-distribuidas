import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react'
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
  const [loadedJsonFileName, setLoadedJsonFileName] = useState('')
  const [showManualJson, setShowManualJson] = useState(false)
  const [draggingJson, setDraggingJson] = useState(false)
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

  const readJsonFile = async (file: File) => {
    try {
      const text = await file.text()
      setDriveJsonDraft(text)
      setLoadedJsonFileName(file.name)
      setStatusMessage(`Archivo ${file.name} cargado. Guarda los cambios para aplicarlo.`)
      setError('')
    } catch {
      setError('No se pudo leer el archivo JSON seleccionado.')
    }
  }

  const handleLoadJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await readJsonFile(file)
  }

  const handleDropJson = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDraggingJson(false)
    if (!isAdmin) return
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    void readJsonFile(file)
  }

  const hasUnsavedChanges = Boolean(
    config && (
      driveFolderId !== config.driveFolderId ||
      driveFileName !== (config.driveFileName || 'healops_latest.csv') ||
      githubRepo !== config.githubRepo ||
      githubBranch !== config.githubBranch ||
      publicHealopsUrl !== config.publicHealopsUrl ||
      driveJsonDraft.trim().length > 0
    ),
  )

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (!session || !isAdmin || saving || !hasUnsavedChanges) return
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
      setLoadedJsonFileName('')
      setShowManualJson(false)
      setStatusMessage('Conexiones guardadas correctamente.')
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `training-cfg-${Date.now()}`,
            tone: 'green',
            icon: 'checkmarkCircle',
            title: 'Conexiones guardadas',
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
    return <SectionSkeleton label="Cargando conexiones…" />
  }

  return (
    <form className="training-cfg-stack" onSubmit={(e) => void handleSave(e)}>
      <div className="training-cfg-subbar">
        <span className="status-traffic-pill training-cfg-status-pill">
          <span className={`traffic-dot tone-${config.driveConfigured ? 'green' : 'amber'}`} aria-hidden="true" />
          <span>{config.driveConfigured ? 'Drive conectado' : 'Drive pendiente'}</span>
        </span>

        {isAdmin && (
          <button
            type="submit"
            className="training-cfg-save-btn"
            disabled={saving || !hasUnsavedChanges}
          >
            {saving ? 'Guardando…' : 'Guardar cambios'}
          </button>
        )}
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

      <div className="training-cfg-section-grid">
        <article className="training-cfg-card">
          <div className="training-cfg-title-row">
            <div>
              <h3>Carpeta de destino</h3>
              <p>Ubicación en Google Drive donde HealOps guarda el CSV para Colab.</p>
            </div>
          </div>

          <div className="training-cfg-fields">
            <label className="training-cfg-field">
              <span className="training-cfg-label">ID de carpeta en Google Drive</span>
              <input
                type="text"
                value={driveFolderId}
                disabled={!isAdmin}
                placeholder="1idX9YhwIGx17AvnK_r7R_-C1KhaWTBZ2"
                onChange={(e) => setDriveFolderId(e.target.value)}
              />
            </label>

            <label className="training-cfg-field">
              <span className="training-cfg-label">Nombre del archivo CSV</span>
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

        <article className="training-cfg-card">
          <div className="training-cfg-title-row">
            <div>
              <h3>Credenciales de Google Cloud</h3>
              <p>Cuenta de servicio con permiso de Editor sobre tu carpeta.</p>
            </div>
          </div>

          {isAdmin ? (
            <>
              <input
                ref={jsonInputRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={(e) => void handleLoadJsonFile(e)}
              />

              <div
                className={`training-json-dropzone${draggingJson ? ' is-dragging' : ''}${config.hasDriveCredentials || loadedJsonFileName ? ' is-loaded' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => jsonInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    jsonInputRef.current?.click()
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDraggingJson(true)
                }}
                onDragLeave={() => setDraggingJson(false)}
                onDrop={handleDropJson}
              >
                <SfIcon name={config.hasDriveCredentials || loadedJsonFileName ? 'checkmarkCircle' : 'plus'} size={18} />
                <div className="training-json-dropzone-copy">
                  <strong>
                    {loadedJsonFileName
                      ? loadedJsonFileName
                      : config.hasDriveCredentials
                        ? 'Credenciales .json activas en el servidor'
                        : 'Arrastra tu archivo .json o haz clic para seleccionarlo'}
                  </strong>
                  <span>
                    {loadedJsonFileName
                      ? 'Listo para guardar'
                      : config.hasDriveCredentials
                        ? 'Haz clic o arrastra otro archivo para reemplazarlo'
                        : 'Service Account JSON de Google Cloud'}
                  </span>
                </div>
              </div>

              <div className="training-cfg-inline">
                <button
                  type="button"
                  className="training-cfg-ghost-btn"
                  onClick={() => setShowManualJson((open) => !open)}
                >
                  {showManualJson ? 'Ocultar pegado manual' : 'Pegar JSON manualmente'}
                </button>
                <button
                  type="button"
                  className="training-cfg-ghost-btn"
                  disabled={testingDrive || !config.driveConfigured}
                  onClick={() => void handleTestDrive()}
                >
                  {testingDrive ? 'Probando…' : 'Probar conexión Drive'}
                </button>
              </div>

              {showManualJson && (
                <label className="training-cfg-field">
                  <span className="training-cfg-label">Contenido del Service Account (.json)</span>
                  <textarea
                    rows={4}
                    value={driveJsonDraft}
                    placeholder="Pega aquí el contenido del archivo .json"
                    onChange={(e) => {
                      setDriveJsonDraft(e.target.value)
                      setLoadedJsonFileName('')
                    }}
                  />
                </label>
              )}
            </>
          ) : (
            <div className="training-upload-ok">
              <SfIcon name={config.hasDriveCredentials ? 'checkmarkCircle' : 'lock'} size={16} />
              <span>
                {config.hasDriveCredentials
                  ? 'Credenciales JSON protegidas en el servidor'
                  : 'Sin credenciales JSON configuradas'}
              </span>
            </div>
          )}

          {config.driveServiceAccountEmail && (
            <div className="training-cfg-email">
              <div className="training-cfg-email-copy">
                <small>Cuenta de servicio compartida como Editor</small>
                <code>{config.driveServiceAccountEmail}</code>
              </div>
              <button
                type="button"
                className="training-cfg-ghost-btn"
                onClick={() => void copyServiceEmail()}
              >
                <SfIcon name={copiedEmail ? 'checkmark' : 'copy'} size={14} />
                <span>{copiedEmail ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
          )}
        </article>

        <article className="training-cfg-card">
          <div className="training-cfg-title-row">
            <div>
              <h3>Cuaderno en GitHub</h3>
              <p>Repositorio público desde donde Google Colab abre notebook.ipynb.</p>
            </div>
          </div>

          <div className="training-cfg-fields">
            <label className="training-cfg-field">
              <span className="training-cfg-label">Repositorio GitHub</span>
              <input
                type="text"
                value={githubRepo}
                disabled={!isAdmin}
                placeholder="usuario/repositorio"
                onChange={(e) => setGithubRepo(e.target.value)}
              />
            </label>

            <label className="training-cfg-field">
              <span className="training-cfg-label">Rama del cuaderno</span>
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

        <article className="training-cfg-card">
          <div className="training-cfg-title-row">
            <div>
              <h3>Servidor público (opcional)</h3>
              <p>Solo necesario si despliegas HealOps fuera de local para recibir fases desde Colab.</p>
            </div>
          </div>

          <div className="training-cfg-fields">
            <label className="training-cfg-field">
              <span className="training-cfg-label">URL pública de HealOps</span>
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
    </form>
  )
}
