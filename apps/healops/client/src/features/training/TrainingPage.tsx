import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { SectionSkeleton } from '../../shared/ui/Skeleton'

interface TrainingPhaseState {
  index: number
  code: string
  title: string
  status: 'pending' | 'running' | 'completed' | 'failed' | string
  summary: string | null
  updatedAt: string | null
}

interface TrainingRunState {
  runId: string
  datasetName: string
  hardware: string
  status: 'running' | 'completed' | 'failed' | string
  currentPhase: number
  startedAt: string
  updatedAt: string
  metrics: Record<string, number | string | boolean>
  phases: TrainingPhaseState[]
}

interface UploadedArtifactInfo {
  filename: string
  kind: string
  sizeBytes: number
  sha256: string
  uploadedAt: string
  source: string
}

interface GeneratedDatasetSummary {
  filename: string
  scenarioId: string
  scenarioLabel: string
  rowCount: number
  services: string[]
  labelCounts: Record<string, number>
  baselineEndUtc: string
  generatedAt: string
}

interface DriveUploadResult {
  status: string
  fileId: string | null
  fileName: string
  webViewLink: string | null
  uploadedAt: string
  error: string | null
}

interface TrainingStateResponse {
  syncToken: string | null
  syncTokenMasked: string
  colabNotebookUrl: string
  publicHealopsUrl: string
  driveConfigured: boolean
  driveFileName: string
  lastDriveUpload: DriveUploadResult | null
  onnxReady: boolean
  activeRun: TrainingRunState | null
  activeArtifacts: UploadedArtifactInfo[]
  lastGeneratedDataset: GeneratedDatasetSummary | null
}

interface GenerateDatasetResponse {
  summary: GeneratedDatasetSummary
  csvContent: string
  driveUpload: DriveUploadResult | null
}

interface ArtifactUploadResponse {
  uploaded: UploadedArtifactInfo[]
  onnxReady: boolean
}

interface OnnxPrediction {
  label: string
  confidence: number
  probabilities: Record<string, number>
  inferenceMicros: number
}

interface ServiceOnnxInference {
  serviceId: string
  serviceName: string
  features: number[]
  diagnosis: OnnxPrediction
  incidentInNext60s: boolean
  incidentProbability60s: number
  predictionInferenceMicros: number
}

interface OnnxDecisionItem {
  id: string
  serviceId: string
  serviceName: string
  diagnosisLabel: string
  confidence: number
  incidentProbability60s: number
  severity: 'CRITICAL' | 'WARNING' | string
  mode: 'auto_mitigated' | 'human_approval' | string
  proposedAction: string
  status: 'pending_approval' | 'auto_executed' | 'approved_executed' | 'rejected' | string
  summary: string
  decidedBy: string | null
  createdAt: string
  updatedAt: string
}

interface LiveModelInferenceResponse {
  modelActive: boolean
  runId: string | null
  diagnosisTrees: number
  predictionTrees: number
  services: ServiceOnnxInference[]
  decisions: OnnxDecisionItem[]
}

function decisionStatusLabel(status: string): string {
  switch (status) {
    case 'pending_approval': return 'Requiere confirmación'
    case 'auto_executed': return 'Acción automática'
    case 'approved_executed': return 'Aprobada'
    case 'rejected': return 'Rechazada'
    default: return status
  }
}

function decisionStatusTone(status: string): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'auto_executed' || status === 'approved_executed') return 'green'
  if (status === 'pending_approval') return 'red'
  if (status === 'rejected') return 'gray'
  return 'amber'
}

function formatOnnxLabel(raw: string): string {
  switch (raw) {
    case 'healthy': return 'Saludable'
    case 'elevated_latency': return 'Latencia elevada'
    case 'http_5xx': return 'Errores HTTP 5xx'
    case 'resource_saturation': return 'Saturación de recursos'
    case 'dependency_unavailable': return 'Fallo de dependencia'
    case 'network_impairment': return 'Degradación de red'
    default: return raw
  }
}

function onnxLabelTone(raw: string): 'green' | 'amber' | 'red' {
  if (raw === 'healthy') return 'green'
  if (raw === 'elevated_latency' || raw === 'network_impairment') return 'amber'
  return 'red'
}

type SetupStep = 1 | 2 | 3 | 4

const AUTO_SCENARIO_ID = 'mixed_full'
const AUTO_ROW_COUNT = 25000

const DEFAULT_PHASES: TrainingPhaseState[] = [
  { index: 1, code: 'business_understanding', title: 'Objetivo', status: 'pending', summary: null, updatedAt: null },
  { index: 2, code: 'data_understanding', title: 'Telemetría y RCAEval', status: 'pending', summary: null, updatedAt: null },
  { index: 3, code: 'data_preparation', title: 'Ventanas temporales', status: 'pending', summary: null, updatedAt: null },
  { index: 4, code: 'modeling', title: 'Random Forest', status: 'pending', summary: null, updatedAt: null },
  { index: 5, code: 'evaluation', title: 'Validación F1', status: 'pending', summary: null, updatedAt: null },
  { index: 6, code: 'deployment', title: 'Exportación ONNX', status: 'pending', summary: null, updatedAt: null },
]

function dispatchIsland(
  tone: 'accent' | 'green' | 'amber' | 'red',
  icon: SfIconName,
  title: string,
  detail: string,
) {
  window.dispatchEvent(
    new CustomEvent('healops:island', {
      detail: { id: `training-${Date.now()}`, tone, icon, title, detail },
    }),
  )
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error(`No se pudo leer ${file.name}`))
    reader.readAsDataURL(file)
  })
}

function phaseTone(status: string): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'completed') return 'green'
  if (status === 'running') return 'amber'
  if (status === 'failed') return 'red'
  return 'gray'
}

export function TrainingPage() {
  const { session, csrfToken } = useAuth()
  const isAdmin = session?.role === 'ADMIN'
  const [data, setData] = useState<TrainingStateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [step, setStep] = useState<SetupStep>(1)
  const [preparing, setPreparing] = useState(false)
  const [copied, setCopied] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [inference, setInference] = useState<LiveModelInferenceResponse | null>(null)
  const [runningInference, setRunningInference] = useState(false)
  const [decidingId, setDecidingId] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const loadInference = useCallback(async () => {
    if (!session) return
    setRunningInference(true)
    try {
      const res = await request<LiveModelInferenceResponse>('/api/v1/training/model/inference', {
        token: session.accessToken,
      })
      setInference(res)
    } catch {
      // Keep previous inference state if telemetry poll is temporarily unavailable.
    } finally {
      setRunningInference(false)
    }
  }, [session])

  const handleDecisionAction = async (decisionId: string, action: 'approve' | 'reject') => {
    if (!session || !isAdmin || decidingId) return
    setDecidingId(decisionId)
    setError('')
    try {
      await request<OnnxDecisionItem>(`/api/v1/training/model/decisions/${decisionId}/${action}`, {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
      })
      dispatchIsland(
        action === 'approve' ? 'green' : 'amber',
        action === 'approve' ? 'checkmarkCircle' : 'exclamation',
        action === 'approve' ? 'Acción aprobada' : 'Acción rechazada',
        action === 'approve' ? 'Intervención ejecutada de forma segura' : 'Sin cambios en el servicio',
      )
      await loadInference()
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setDecidingId(null)
    }
  }

  const loadState = useCallback(async (silent = false) => {
    if (!session) return
    if (!silent) setLoading(true)
    try {
      const res = await request<TrainingStateResponse>('/api/v1/training/state', {
        token: session.accessToken,
      })
      setData(res)
      if (!silent) {
        if (res.onnxReady) setStep(4)
        else if (res.activeRun) setStep(3)
        else if (res.lastGeneratedDataset) setStep(2)
      }
      setError('')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [session])

  useEffect(() => {
    void loadState(false)
  }, [loadState])

  useEffect(() => {
    if (step !== 4 || !data?.onnxReady) return
    void loadInference()
    const id = window.setInterval(() => {
      void loadInference()
    }, 8000)
    return () => window.clearInterval(id)
  }, [step, data?.onnxReady, loadInference])

  useEffect(() => {
    if (step !== 3 && data?.activeRun?.status !== 'running') return
    const id = window.setInterval(() => {
      void loadState(true)
    }, 6000)
    return () => window.clearInterval(id)
  }, [step, data?.activeRun?.status, loadState])

  const runPrepareStep = async () => {
    if (!session || preparing) return
    setPreparing(true)
    setError('')
    dispatchIsland('accent', 'cpu', 'Preparando datos', '25.000 muestras híbridas')
    try {
      const res = await request<GenerateDatasetResponse>('/api/v1/training/datasets/generate', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
        body: {
          scenarioId: AUTO_SCENARIO_ID,
          rowCount: AUTO_ROW_COUNT,
          includeLiveBaseline: true,
        },
      })
      setData((prev) =>
        prev
          ? {
              ...prev,
              lastGeneratedDataset: res.summary,
              lastDriveUpload: res.driveUpload ?? prev.lastDriveUpload,
            }
          : prev,
      )
      const driveUploaded = res.driveUpload?.status === 'uploaded'
      dispatchIsland(
        'green',
        'checkmarkCircle',
        driveUploaded ? 'Subido a Google Drive' : 'Datos listos',
        driveUploaded ? res.driveUpload?.fileName ?? 'healops_latest.csv' : 'CSV preparado para Colab',
      )
      setStep(2)
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
      dispatchIsland('red', 'exclamation', 'Error', 'No se pudo preparar el dataset')
    } finally {
      setPreparing(false)
    }
  }

  const colabSnippet = data
    ? [
        `HEALOPS_URL = "${data.publicHealopsUrl || ''}"`,
        `HEALOPS_TRAINING_TOKEN = "${data.syncToken ?? data.syncTokenMasked}"`,
        `USE_GOOGLE_DRIVE_CSV = ${data.driveConfigured ? 'True' : 'False'}`,
        `DRIVE_CSV_NAME = "${data.driveFileName || 'healops_latest.csv'}"`,
        'USE_RCAEVAL_BASE = True',
        'MAX_RCAEVAL_CASES = 18',
      ].join('\n')
    : ''

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(colabSnippet)
      setCopied(true)
      dispatchIsland('green', 'checkmarkCircle', 'Clave copiada', 'Pégala en Colab')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('No se pudo copiar al portapapeles.')
    }
  }

  const handleArtifactFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (!session || !isAdmin || selected.length === 0) return
    setUploading(true)
    setError('')
    dispatchIsland('accent', 'cpu', 'Activando modelo', `${selected.length} archivo(s)`)
    try {
      const files = await Promise.all(
        selected.map(async (file) => ({
          filename: file.name,
          contentBase64: await fileToBase64(file),
        })),
      )
      await request<ArtifactUploadResponse>('/api/v1/training/artifacts/upload', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
        body: { files },
      })
      await loadState(true)
      dispatchIsland('green', 'checkmarkCircle', 'Modelo activo', 'ONNX cargado correctamente')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
      dispatchIsland('red', 'exclamation', 'Error de carga', 'Usa archivos .onnx y .json')
    } finally {
      setUploading(false)
    }
  }

  const phases = data?.activeRun?.phases ?? DEFAULT_PHASES

  if (loading || !data) {
    return (
      <section className="page-stack">
        <SectionSkeleton label="Preparando entrenamiento…" />
      </section>
    )
  }

  const stepIcon: SfIconName =
    step === 1 ? 'waveform' : step === 2 ? 'play' : step === 3 ? 'bolt' : 'checkmarkCircle'

  const stepCopy: Record<SetupStep, { title: string; subtitle: string }> = {
    1: {
      title: 'Preparar datos',
      subtitle: 'HealOps genera 25.000 muestras híbridas de tus servicios y las combina con el dataset base RCAEval.',
    },
    2: {
      title: 'Conectar Colab',
      subtitle: 'Copia esta clave en la primera celda del cuaderno. Colab descargará tu CSV automáticamente.',
    },
    3: {
      title:
        data.activeRun?.status === 'completed'
          ? 'Entrenamiento listo'
          : data.activeRun?.status === 'running'
            ? 'Entrenando…'
            : 'Esperando a Colab',
      subtitle: data.activeRun
        ? `${data.activeRun.datasetName} (${data.activeRun.hardware})`
        : 'Ejecuta el cuaderno en Colab para seguir cada fase automáticamente.',
    },
    4: {
      title: data.onnxReady ? 'Modelo activo' : 'Activar modelo',
      subtitle: data.onnxReady
        ? 'Detección ONNX continua: acciones preventivas automáticas en anomalías no críticas y confirmación humana obligatoria en incidentes críticos.'
        : 'Colab sube los archivos automáticamente. Si corres en local, cárgalos aquí.',
    },
  }

  return (
    <section className="setup-stage" aria-label="Configuración de entrenamiento">
      <div className="setup-card">
        <nav className="setup-dots" aria-label="Pasos de configuración">
          {([1, 2, 3, 4] as SetupStep[]).map((idx) => (
            <button
              key={idx}
              type="button"
              className={`setup-dot${step === idx ? ' is-active' : step > idx ? ' is-done' : ''}`}
              aria-label={`Paso ${idx}`}
              aria-current={step === idx ? 'step' : undefined}
              onClick={() => setStep(idx)}
            />
          ))}
        </nav>

        {error && (
          <div className="inline-alert inline-alert-error setup-alert" role="alert">
            <SfIcon name="exclamation" size={16} />
            <span>{error}</span>
          </div>
        )}

        <div className="setup-split">
          <div className="setup-intro">
            <div className="setup-orb" aria-hidden="true">
              <SfIcon name={stepIcon} size={30} />
            </div>
            <h2 className="setup-title">{stepCopy[step].title}</h2>
            <p className="setup-subtitle">{stepCopy[step].subtitle}</p>
          </div>

          <div className="setup-panel">
            {step === 1 && (
              <>
                {data.lastGeneratedDataset && (
                  <div className="status-traffic-pill setup-badge">
                    <span className="traffic-dot tone-green" aria-hidden="true" />
                    <span>
                      {data.lastDriveUpload?.status === 'uploaded'
                        ? `${data.lastGeneratedDataset.rowCount.toLocaleString('es-EC')} muestras en Google Drive`
                        : `${data.lastGeneratedDataset.rowCount.toLocaleString('es-EC')} muestras listas`}
                    </span>
                  </div>
                )}
                {inference?.modelActive && inference.decisions.length > 0 && (
                  <div className="setup-decisions-block">
                    <span className="setup-decisions-heading">Decisiones del modelo ONNX</span>
                    <ul className="setup-file-list">
                      {inference.decisions.slice(0, 4).map((item) => (
                        <li key={item.id} className="setup-decision-card">
                          <div className="setup-decision-top">
                            <strong>{item.serviceName}</strong>
                            <span className="status-traffic-pill setup-decision-pill">
                              <span className={`traffic-dot tone-${decisionStatusTone(item.status)}`} aria-hidden="true" />
                              <span>{decisionStatusLabel(item.status)}</span>
                            </span>
                          </div>
                          <small className="setup-decision-summary">{item.summary}</small>
                          {item.status === 'pending_approval' && isAdmin && (
                            <div className="setup-decision-actions">
                              <button
                                type="button"
                                className="button button-primary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'approve')}
                              >
                                {decidingId === item.id ? 'Aplicando…' : 'Aprobar'}
                              </button>
                              <button
                                type="button"
                                className="button button-secondary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'reject')}
                              >
                                Rechazar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="setup-actions">
                  <button
                    type="button"
                    className="button button-primary setup-primary-btn"
                    disabled={preparing}
                    onClick={() => void (data.lastGeneratedDataset ? setStep(2) : runPrepareStep())}
                  >
                    {preparing ? 'Preparando…' : data.lastGeneratedDataset ? 'Continuar' : 'Empezar'}
                  </button>
                  {data.lastGeneratedDataset && (
                    <button
                      type="button"
                      className="setup-text-btn"
                      disabled={preparing}
                      onClick={() => void runPrepareStep()}
                    >
                      Generar nuevas muestras
                    </button>
                  )}
                  <Link to="/settings?tab=training" className="setup-text-btn">
                    {data.driveConfigured ? 'Ajustar Google Drive y GitHub' : 'Conectar Google Drive en Ajustes'}
                  </Link>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="setup-code">
                  <pre>{colabSnippet}</pre>
                </div>
                {inference?.modelActive && inference.decisions.length > 0 && (
                  <div className="setup-decisions-block">
                    <span className="setup-decisions-heading">Decisiones del modelo ONNX</span>
                    <ul className="setup-file-list">
                      {inference.decisions.slice(0, 4).map((item) => (
                        <li key={item.id} className="setup-decision-card">
                          <div className="setup-decision-top">
                            <strong>{item.serviceName}</strong>
                            <span className="status-traffic-pill setup-decision-pill">
                              <span className={`traffic-dot tone-${decisionStatusTone(item.status)}`} aria-hidden="true" />
                              <span>{decisionStatusLabel(item.status)}</span>
                            </span>
                          </div>
                          <small className="setup-decision-summary">{item.summary}</small>
                          {item.status === 'pending_approval' && isAdmin && (
                            <div className="setup-decision-actions">
                              <button
                                type="button"
                                className="button button-primary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'approve')}
                              >
                                {decidingId === item.id ? 'Aplicando…' : 'Aprobar'}
                              </button>
                              <button
                                type="button"
                                className="button button-secondary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'reject')}
                              >
                                Rechazar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="setup-actions">
                  <a
                    href={data.colabNotebookUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="button button-primary setup-primary-btn"
                  >
                    Abrir Google Colab
                  </a>
                  <button
                    type="button"
                    className="button button-secondary setup-secondary-btn"
                    onClick={() => void copySnippet()}
                  >
                    <SfIcon name={copied ? 'checkmark' : 'copy'} size={15} />
                    <span>{copied ? 'Copiado' : 'Copiar clave'}</span>
                  </button>
                  <button type="button" className="setup-text-btn" onClick={() => setStep(3)}>
                    Continuar al progreso
                  </button>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <ol className="setup-phase-list">
                  {phases.map((phase) => (
                    <li key={phase.index} className="setup-phase-row">
                      <span className={`traffic-dot tone-${phaseTone(phase.status)}`} aria-hidden="true" />
                      <span className="setup-phase-name">{phase.title}</span>
                      <span className="setup-phase-step">{phase.index}/6</span>
                    </li>
                  ))}
                </ol>
                {inference?.modelActive && inference.decisions.length > 0 && (
                  <div className="setup-decisions-block">
                    <span className="setup-decisions-heading">Decisiones del modelo ONNX</span>
                    <ul className="setup-file-list">
                      {inference.decisions.slice(0, 4).map((item) => (
                        <li key={item.id} className="setup-decision-card">
                          <div className="setup-decision-top">
                            <strong>{item.serviceName}</strong>
                            <span className="status-traffic-pill setup-decision-pill">
                              <span className={`traffic-dot tone-${decisionStatusTone(item.status)}`} aria-hidden="true" />
                              <span>{decisionStatusLabel(item.status)}</span>
                            </span>
                          </div>
                          <small className="setup-decision-summary">{item.summary}</small>
                          {item.status === 'pending_approval' && isAdmin && (
                            <div className="setup-decision-actions">
                              <button
                                type="button"
                                className="button button-primary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'approve')}
                              >
                                {decidingId === item.id ? 'Aplicando…' : 'Aprobar'}
                              </button>
                              <button
                                type="button"
                                className="button button-secondary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'reject')}
                              >
                                Rechazar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="setup-actions">
                  <button
                    type="button"
                    className="button button-primary setup-primary-btn"
                    onClick={() => setStep(4)}
                  >
                    Continuar
                  </button>
                  <button type="button" className="setup-text-btn" onClick={() => void loadState(true)}>
                    Actualizar estado
                  </button>
                </div>
              </>
            )}

            {step === 4 && (
              <>
                {inference?.modelActive && inference.services.length > 0 ? (
                  <ul className="setup-file-list">
                    {inference.services.map((svc) => (
                      <li key={svc.serviceId} className="setup-inference-row">
                        <span className={`traffic-dot tone-${onnxLabelTone(svc.diagnosis.label)}`} aria-hidden="true" />
                        <div className="setup-inference-main">
                          <strong>{svc.serviceName}</strong>
                          <small>
                            {formatOnnxLabel(svc.diagnosis.label)} ({Math.round(svc.diagnosis.confidence * 100)}%), riesgo 60 s: {Math.round(svc.incidentProbability60s * 100)}%
                          </small>
                        </div>
                        <span className="setup-phase-step">
                          {((svc.diagnosis.inferenceMicros + svc.predictionInferenceMicros) / 1000).toFixed(2)} ms
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : data.activeArtifacts.length > 0 ? (
                  <ul className="setup-file-list">
                    {data.activeArtifacts.map((art) => (
                      <li key={art.filename} className="setup-file-row">
                        <span className="traffic-dot tone-green" aria-hidden="true" />
                        <span>{art.filename}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {inference?.modelActive && inference.decisions.length > 0 && (
                  <div className="setup-decisions-block">
                    <span className="setup-decisions-heading">Decisiones del modelo ONNX</span>
                    <ul className="setup-file-list">
                      {inference.decisions.slice(0, 4).map((item) => (
                        <li key={item.id} className="setup-decision-card">
                          <div className="setup-decision-top">
                            <strong>{item.serviceName}</strong>
                            <span className="status-traffic-pill setup-decision-pill">
                              <span className={`traffic-dot tone-${decisionStatusTone(item.status)}`} aria-hidden="true" />
                              <span>{decisionStatusLabel(item.status)}</span>
                            </span>
                          </div>
                          <small className="setup-decision-summary">{item.summary}</small>
                          {item.status === 'pending_approval' && isAdmin && (
                            <div className="setup-decision-actions">
                              <button
                                type="button"
                                className="button button-primary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'approve')}
                              >
                                {decidingId === item.id ? 'Aplicando…' : 'Aprobar'}
                              </button>
                              <button
                                type="button"
                                className="button button-secondary setup-decision-btn"
                                disabled={decidingId === item.id}
                                onClick={() => void handleDecisionAction(item.id, 'reject')}
                              >
                                Rechazar
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="setup-actions">
                  {data.onnxReady ? (
                    <button
                      type="button"
                      className="button button-primary setup-primary-btn"
                      disabled={runningInference}
                      onClick={() => void loadInference()}
                    >
                      {runningInference ? 'Evaluando con ONNX…' : 'Evaluar servicios con ONNX'}
                    </button>
                  ) : isAdmin ? (
                    <button
                      type="button"
                      className="button button-primary setup-primary-btn"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploading ? 'Cargando…' : 'Cargar archivos ONNX'}
                    </button>
                  ) : null}
                  {isAdmin && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".onnx,.json"
                        multiple
                        className="sr-only"
                        onChange={(event) => void handleArtifactFiles(event)}
                      />
                      {data.onnxReady && (
                        <button
                          type="button"
                          className="setup-text-btn"
                          disabled={uploading}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {uploading ? 'Cargando…' : 'Reemplazar archivos ONNX manualmente'}
                        </button>
                      )}
                    </>
                  )}
                  <button type="button" className="setup-text-btn" onClick={() => setStep(1)}>
                    Reentrenar modelo
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
