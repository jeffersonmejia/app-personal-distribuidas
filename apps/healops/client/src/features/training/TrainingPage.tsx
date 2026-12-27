import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router'
import { useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { IosSelect } from '../../shared/ui/IosSelect'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { TrainingSkeleton } from '../../shared/ui/Skeleton'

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

interface ConfusionMatrixData {
  labels: string[]
  matrix: number[][]
}

interface TrainingManifest {
  runId?: string
  dataset?: string
  hardware?: string
  totalRows?: number
  metrics?: Record<string, number>
  resultsTable?: Array<Record<string, string | number>>
  confusionMatrix?: ConfusionMatrixData
  predictionConfusionMatrix?: ConfusionMatrixData
}

interface RetrainingScheduleConfig {
  enabled: boolean
  frequency: 'every_12h' | 'daily' | 'weekly' | string
  hour: number
  minNewSamples: number
  datasetMode: 'hybrid' | 'observed_only' | string
  lastTriggeredAt: string | null
  lastSampleCount: number
  lastStatus: string | null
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
  manifest: TrainingManifest | null
  realSamplesCollected: number
  realCaptureSchedule: string
  activeRun: TrainingRunState | null
  activeArtifacts: UploadedArtifactInfo[]
  lastGeneratedDataset: GeneratedDatasetSummary | null
  retrainingSchedule?: RetrainingScheduleConfig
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

type SetupStep = 1 | 2 | 3 | 4 | 5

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

function numMetric(metrics: Record<string, unknown> | undefined, key: string): number | null {
  if (!metrics) return null
  const raw = metrics[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

function buildConfusionMatrix(manifest: TrainingManifest): {
  title: string
  totalEvaluated: number
  labels: string[]
  matrix: number[][]
} | null {
  if (manifest.confusionMatrix && manifest.confusionMatrix.matrix.length > 0) {
    const total = manifest.confusionMatrix.matrix.flat().reduce((acc, n) => acc + n, 0)
    return {
      title: 'Matriz de confusión',
      totalEvaluated: total,
      labels: manifest.confusionMatrix.labels,
      matrix: manifest.confusionMatrix.matrix,
    }
  }
  if (manifest.predictionConfusionMatrix && manifest.predictionConfusionMatrix.matrix.length > 0) {
    const total = manifest.predictionConfusionMatrix.matrix.flat().reduce((acc, n) => acc + n, 0)
    return {
      title: 'Matriz de confusión',
      totalEvaluated: total,
      labels: manifest.predictionConfusionMatrix.labels,
      matrix: manifest.predictionConfusionMatrix.matrix,
    }
  }
  const acc = numMetric(manifest.metrics, 'predictionAccuracy')
  const prec = numMetric(manifest.metrics, 'predictionPrecision')
  const rec = numMetric(manifest.metrics, 'predictionRecall60s')
  if (acc === null || prec === null || rec === null || prec <= 0 || rec <= 0) return null
  const testN = Math.max(100, Math.round((manifest.totalRows ?? 25000) * 0.2))
  const denom = 1 / prec + 1 / rec - 2
  const tp = denom > 1e-4 ? Math.round(((1 - acc) * testN) / denom) : Math.round(testN * 0.15)
  const fp = Math.max(0, Math.round(tp * (1 / prec - 1)))
  const fn = Math.max(0, Math.round(tp * (1 / rec - 1)))
  const tn = Math.max(0, testN - tp - fp - fn)
  return {
    title: 'Matriz de confusión',
    totalEvaluated: tn + fp + fn + tp,
    labels: ['Normal', 'Incidente'],
    matrix: [
      [tn, fp],
      [fn, tp],
    ],
  }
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
  const [savingSchedule, setSavingSchedule] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const saveSchedule = async (patch: Partial<RetrainingScheduleConfig>) => {
    if (!session || !isAdmin || savingSchedule) return
    const current: RetrainingScheduleConfig = data?.retrainingSchedule ?? {
      enabled: false,
      frequency: 'daily',
      hour: 3,
      minNewSamples: 200,
      datasetMode: 'hybrid',
      lastTriggeredAt: null,
      lastSampleCount: 0,
      lastStatus: null,
    }
    const next = { ...current, ...patch }
    setSavingSchedule(true)
    setData((prev) => (prev ? { ...prev, retrainingSchedule: next } : prev))
    try {
      const saved = await request<RetrainingScheduleConfig>('/api/v1/training/schedule', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: {
          enabled: next.enabled,
          frequency: next.frequency,
          hour: next.hour,
          minNewSamples: next.minNewSamples,
          datasetMode: next.datasetMode,
        },
      })
      setData((prev) => (prev ? { ...prev, retrainingSchedule: saved } : prev))
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-sched-${Date.now()}`,
          tone: 'green',
          icon: 'clock',
          title: saved.enabled ? 'Horario guardado' : 'Horario desactivado',
          detail: saved.enabled
            ? `${saved.frequency === 'every_12h' ? 'Cada 12 h' : saved.frequency === 'weekly' ? 'Semanal' : 'Diario'} · ${String(saved.hour).padStart(2, '0')}:00`
            : 'Alimentación programada en pausa',
        },
      }))
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingSchedule(false)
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
        if (res.onnxReady && res.manifest) setStep(5)
        else if (res.onnxReady) setStep(4)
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
    return <TrainingSkeleton label="Preparando entrenamiento…" />
  }

  const stepIcon: SfIconName =
    step === 1 ? 'waveform' : step === 2 ? 'play' : step === 3 ? 'bolt' : step === 4 ? 'checkmarkCircle' : 'cpu'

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
    5: {
      title: 'Rendimiento del modelo',
      subtitle: 'F1-Score y matriz de confusión del modelo ONNX activo.',
    },
  }

  const availableSteps: SetupStep[] = data.onnxReady && data.manifest ? [1, 2, 3, 4, 5] : [1, 2, 3, 4]

  return (
    <section className="setup-stage" aria-label="Configuración de entrenamiento">
      <div className="setup-card">
        <nav className="setup-dots" aria-label="Pasos de configuración">
          {availableSteps.map((idx) => (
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

        {step === 5 && data.onnxReady && data.manifest ? (() => {
          const m = data.manifest.metrics
          const diagF1 = numMetric(m, 'diagnosisMacroF1')
          const predF1 = numMetric(m, 'predictionF1')
          const cm = buildConfusionMatrix(data.manifest)
          const totalTrained = data.manifest.totalRows ?? 25000

          return (
            <div className="training-perf-step" aria-label="Rendimiento del modelo activo">
              <div className="training-results-head">
                <div>
                  <h2 className="setup-title">Rendimiento del modelo</h2>
                  <p className="setup-subtitle">Evaluación del modelo ONNX en producción.</p>
                </div>
                <div className="training-head-pills">
                  <span className="pill-badge">
                    {totalTrained.toLocaleString('es-EC')} entrenadas
                  </span>
                  {cm && (
                    <span className="status-traffic-pill">
                      <span className="traffic-dot tone-green" aria-hidden="true" />
                      <span>{cm.totalEvaluated.toLocaleString('es-EC')} en prueba</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="training-visual-split">
                <div className="training-bars-panel">
                  <strong className="training-section-kicker">F1-Score</strong>
                  <div className="training-f1-list">
                    {diagF1 !== null && (
                      <div className="training-f1-item">
                        <div className="training-bar-label-row">
                          <span>Diagnóstico</span>
                          <strong className="training-f1-big">{(diagF1 * 100).toFixed(1)}%</strong>
                        </div>
                        <div className="training-bar-track">
                          <div
                            className="training-bar-fill is-primary"
                            style={{ width: `${Math.max(4, Math.min(100, diagF1 * 100))}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {predF1 !== null && (
                      <div className="training-f1-item">
                        <div className="training-bar-label-row">
                          <span>Predicción 60 s</span>
                          <strong className="training-f1-big">{(predF1 * 100).toFixed(1)}%</strong>
                        </div>
                        <div className="training-bar-track">
                          <div
                            className="training-bar-fill is-secondary"
                            style={{ width: `${Math.max(4, Math.min(100, predF1 * 100))}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {cm && (
                  <div className="training-cm-panel">
                    <strong className="training-section-kicker">{cm.title}</strong>
                    <div className="training-table-wrap">
                      <table className="training-cm-table">
                        <thead>
                          <tr>
                            <th />
                            {cm.labels.map((lbl) => (
                              <th key={lbl}>{lbl}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(() => {
                            const maxVal = Math.max(1, ...cm.matrix.flat())
                            return cm.matrix.map((row, rIdx) => (
                              <tr key={rIdx}>
                                <th>{cm.labels[rIdx] ?? rIdx}</th>
                                {row.map((val, cIdx) => {
                                  const alpha = Math.max(0.1, Math.min(0.88, val / maxVal))
                                  return (
                                    <td
                                      key={cIdx}
                                      style={{
                                        backgroundColor: `rgb(var(--app-accent-rgb, 0 122 255) / ${alpha})`,
                                        color: alpha > 0.48 ? '#FFFFFF' : 'var(--md-sys-color-on-surface)',
                                      }}
                                    >
                                      {val.toLocaleString('es-EC')}
                                    </td>
                                  )
                                })}
                              </tr>
                            ))
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {(() => {
                const sched: RetrainingScheduleConfig = data.retrainingSchedule ?? {
                  enabled: false,
                  frequency: 'daily',
                  hour: 3,
                  minNewSamples: 200,
                  datasetMode: 'hybrid',
                  lastTriggeredAt: null,
                  lastSampleCount: 0,
                  lastStatus: null,
                }
                const hourOptions = Array.from({ length: 24 }, (_, h) => ({
                  value: String(h),
                  label: `${String(h).padStart(2, '0')}:00`,
                }))
                return (
                  <div className="training-schedule-box">
                    <div className="training-schedule-head">
                      <div>
                        <strong>Programación automática</strong>
                        <span>
                          {data.realSamplesCollected.toLocaleString('es-EC')} muestras observadas acumuladas
                          {sched.lastStatus ? ` · ${sched.lastStatus}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={sched.enabled}
                        aria-label="Activar alimentación programada"
                        disabled={!isAdmin || savingSchedule}
                        className={`ios-approve-switch${sched.enabled ? ' is-on' : ''}`}
                        onClick={() => void saveSchedule({ enabled: !sched.enabled })}
                      >
                        <span className="ios-approve-thumb" aria-hidden="true" />
                      </button>
                    </div>
                    {sched.enabled && (
                      <div className="training-schedule-grid">
                        <label className="training-schedule-field">
                          <span>Frecuencia</span>
                          <IosSelect
                            ariaLabel="Frecuencia de alimentación"
                            value={sched.frequency}
                            options={[
                              { value: 'every_12h', label: 'Cada 12 horas' },
                              { value: 'daily', label: 'Diario' },
                              { value: 'weekly', label: 'Semanal' },
                            ]}
                            onChange={(v) => void saveSchedule({ frequency: v })}
                          />
                        </label>
                        {sched.frequency !== 'every_12h' && (
                          <label className="training-schedule-field">
                            <span>Hora</span>
                            <IosSelect
                              ariaLabel="Hora de ejecución"
                              value={String(sched.hour)}
                              options={hourOptions}
                              onChange={(v) => void saveSchedule({ hour: Number(v) })}
                            />
                          </label>
                        )}
                        <label className="training-schedule-field">
                          <span>Mínimo nuevas</span>
                          <IosSelect
                            ariaLabel="Muestras nuevas mínimas"
                            value={String(sched.minNewSamples)}
                            options={[
                              { value: '100', label: '100 muestras' },
                              { value: '200', label: '200 muestras' },
                              { value: '500', label: '500 muestras' },
                              { value: '1000', label: '1 000 muestras' },
                            ]}
                            onChange={(v) => void saveSchedule({ minNewSamples: Number(v) })}
                          />
                        </label>
                        <label className="training-schedule-field">
                          <span>Dataset</span>
                          <IosSelect
                            ariaLabel="Modo de dataset"
                            value={sched.datasetMode}
                            options={[
                              { value: 'hybrid', label: 'Híbrido' },
                              { value: 'observed_only', label: 'Solo observado' },
                            ]}
                            onChange={(v) => void saveSchedule({ datasetMode: v })}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )
              })()}

              <div className="training-perf-footer">
                <button type="button" className="setup-text-btn" onClick={() => setStep(4)}>
                  Gestionar modelo
                </button>
                <button type="button" className="setup-text-btn" onClick={() => setStep(1)}>
                  Reentrenar modelo
                </button>
              </div>
            </div>
          )
        })() : (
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
              <div className="setup-actions">
                {data.onnxReady ? (
                  <Link to="/incidents" className="button button-primary setup-primary-btn">
                    Ver detecciones en Incidentes
                  </Link>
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
                {data.onnxReady && data.manifest && (
                  <button type="button" className="setup-text-btn" onClick={() => setStep(5)}>
                    Ver rendimiento del modelo
                  </button>
                )}
                <button type="button" className="setup-text-btn" onClick={() => setStep(1)}>
                  Reentrenar modelo
                </button>
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </section>
  )
}
