import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { request } from '../../shared/api/client'
import { IosSelect } from '../../shared/ui/IosSelect'
import { getApiErrorMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon } from '../../shared/ui/SfIcon'
import { SkeletonBlock, TrainingSkeleton } from '../../shared/ui/Skeleton'
import { dispatchIslandActivity } from '../shell/islandActivity'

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
  confusionMatrix?: ConfusionMatrixData
  predictionConfusionMatrix?: ConfusionMatrixData
}

interface RetrainingScheduleConfig {
  enabled: boolean
  frequency: 'every_12h' | 'daily' | 'weekly' | string
  hour: number
  minNewSamples: number
  datasetMode: 'hybrid' | 'observed_only' | string
  executionMode?: 'colab_wsl' | 'drive_only' | string
  lastTriggeredAt: string | null
  lastSampleCount: number
  lastStatus: string | null
}

interface ColabWslStatus {
  wslAvailable: boolean
  ubuntuInstalled: boolean
  uvInstalled: boolean
  gcloudInstalled: boolean
  colabInstalled: boolean
  adcPresent: boolean
  adcValid: boolean
  toolsReady: boolean
  ready: boolean
  error?: string | null
}

interface TrainingPhaseState {
  index: number
  code: string
  title: string
  status: string
  summary: string | null
  updatedAt: string | null
}

interface TrainingRunState {
  runId: string
  status: string
  currentPhase: number
  updatedAt?: string | null
  phases: TrainingPhaseState[]
}

interface UploadedArtifactRef {
  uploadedAt?: string | null
}

interface LiveInferencePayload {
  modelActive: boolean
  services: Array<{
    diagnosis?: { inferenceMicros?: number }
    predictionInferenceMicros?: number
  }>
}

type UsageWindow = '15m' | '1h' | '24h' | '7d' | '30d'

interface ModelUsagePoint {
  timestamp: string
  evaluations: number
  anomalies: number
}

interface ModelUsageResponse {
  window: UsageWindow
  totalEvaluations: number
  totalAnomalies: number
  points: ModelUsagePoint[]
}

const USAGE_WINDOWS: Array<{ id: UsageWindow; label: string }> = [
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
]

function fmtUsageTick(iso: string, window: UsageWindow, detailed = false): string {
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  if (detailed) {
    if (window === '15m' || window === '1h') {
      return dt.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })
    }
    if (window === '30d') {
      return dt.toLocaleDateString('es-EC', { day: '2-digit', month: 'short' })
    }
    return dt.toLocaleString('es-EC', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  }
  if (window === '15m' || window === '1h') {
    return dt.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })
  }
  if (window === '24h') {
    return `${String(dt.getHours()).padStart(2, '0')}:00`
  }
  const dd = String(dt.getDate()).padStart(2, '0')
  const mm = String(dt.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}`
}

function fmtInferenceTime(micros: number | null): string {
  if (micros === null || !Number.isFinite(micros)) return '—'
  if (micros < 100) return `${micros.toFixed(1)} µs`
  if (micros < 1000) return `${Math.round(micros)} µs`
  return `${(micros / 1000).toFixed(2)} ms`
}

function fmtRelativeTrained(iso: string | null | undefined): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return `${Math.max(1, diffSec)}s`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h`
  const diffDays = Math.floor(diffHr / 24)
  return `${diffDays}d`
}

interface ModelInferencePolicy {
  enabled: boolean
  minDiagnosisF1: number
  minPredictionF1: number
  maxInferenceMs: number
}

const DEFAULT_INFERENCE_POLICY: ModelInferencePolicy = {
  enabled: true,
  minDiagnosisF1: 0.7,
  minPredictionF1: 0.7,
  maxInferenceMs: 1.0,
}

const MAX_INFERENCE_MS_STEPS: readonly number[] = [0.05, 0.1, 0.25, 0.5, 1, 5, 10]

function nearestInferenceStepIndex(currentMs: number): number {
  if (!Number.isFinite(currentMs)) return 4
  let bestIdx = 0
  let bestDiff = Math.abs(MAX_INFERENCE_MS_STEPS[0] - currentMs)
  for (let i = 1; i < MAX_INFERENCE_MS_STEPS.length; i += 1) {
    const diff = Math.abs(MAX_INFERENCE_MS_STEPS[i] - currentMs)
    if (diff < bestDiff) {
      bestIdx = i
      bestDiff = diff
    }
  }
  return bestIdx
}

function fmtMaxInferenceMs(ms: number): string {
  if (!Number.isFinite(ms)) return '1 ms'
  if (ms < 1) return `${Math.round(ms * 1000)} µs`
  return `${Number(ms.toFixed(2))} ms`
}

function ModelThresholdSlider({
  ariaLabel,
  label,
  comparator,
  value,
  min,
  max,
  step,
  formatValue,
  readOnly,
  onPreview,
  onCommit,
}: {
  ariaLabel: string
  label: string
  comparator: string
  value: number
  min: number
  max: number
  step: number
  formatValue: (v: number) => string
  readOnly?: boolean
  onPreview: (next: number) => void
  onCommit: (next: number) => void
}) {
  const clamped = Math.min(max, Math.max(min, value))
  const fillPct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  if (readOnly) {
    return (
      <span className="health-threshold-hint">
        {label} {comparator} {formatValue(value)}
      </span>
    )
  }

  return (
    <div className="health-threshold-slider-wrap">
      <div className="health-threshold-slider-head">
        <span>{label}</span>
        <strong>
          {comparator} {formatValue(value)}
        </strong>
      </div>
      <div className="health-threshold-track-shell">
        <div
          className="health-threshold-track-fill"
          style={{ width: `${fillPct}%` }}
          aria-hidden="true"
        />
        <input
          type="range"
          className="health-threshold-range"
          aria-label={ariaLabel}
          min={min}
          max={max}
          step={step}
          value={clamped}
          onChange={(e) => onPreview(Number(e.target.value))}
          onPointerUp={(e) => onCommit(Number(e.currentTarget.value))}
          onKeyUp={(e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End') {
              onCommit(Number(e.currentTarget.value))
            }
          }}
        />
      </div>
    </div>
  )
}

type PolicyUpdateResponse =
  | ModelInferencePolicy
  | {
      inferencePolicy?: ModelInferencePolicy
      diagnosisEligible?: boolean
      predictionEligible?: boolean
    }

interface TrainingStateResponse {
  onnxReady: boolean
  manifest: TrainingManifest | null
  realSamplesCollected: number
  activeRun?: TrainingRunState | null
  activeArtifacts?: UploadedArtifactRef[]
  retrainingSchedule?: RetrainingScheduleConfig
  inferencePolicy?: ModelInferencePolicy
  diagnosisEligible?: boolean
  predictionEligible?: boolean
}

function extractPolicyResponse(
  res: PolicyUpdateResponse,
  fallback: ModelInferencePolicy,
): {
  policy: ModelInferencePolicy
  diagnosisEligible?: boolean
  predictionEligible?: boolean
} {
  if ('inferencePolicy' in res && res.inferencePolicy) {
    return {
      policy: {
        enabled: res.inferencePolicy.enabled ?? fallback.enabled,
        minDiagnosisF1: res.inferencePolicy.minDiagnosisF1 ?? fallback.minDiagnosisF1,
        minPredictionF1: res.inferencePolicy.minPredictionF1 ?? fallback.minPredictionF1,
        maxInferenceMs: res.inferencePolicy.maxInferenceMs ?? fallback.maxInferenceMs,
      },
      diagnosisEligible: res.diagnosisEligible,
      predictionEligible: res.predictionEligible,
    }
  }
  const direct = res as Partial<ModelInferencePolicy>
  return {
    policy: {
      enabled: typeof direct.enabled === 'boolean' ? direct.enabled : fallback.enabled,
      minDiagnosisF1: typeof direct.minDiagnosisF1 === 'number' ? direct.minDiagnosisF1 : fallback.minDiagnosisF1,
      minPredictionF1: typeof direct.minPredictionF1 === 'number' ? direct.minPredictionF1 : fallback.minPredictionF1,
      maxInferenceMs: typeof direct.maxInferenceMs === 'number' ? direct.maxInferenceMs : fallback.maxInferenceMs,
    },
  }
}

function numMetric(metrics: Record<string, number> | undefined, ...keys: string[]): number | null {
  if (!metrics) return null
  for (const key of keys) {
    const val = metrics[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
  }
  return null
}

function fmtPct(v: number | null): string {
  if (v === null) return '—'
  return `${(v * 100).toFixed(1)}%`
}

function shortClassLabel(raw: string): string {
  const key = raw.trim().toLowerCase()
  const map: Record<string, string> = {
    healthy: 'Normal',
    normal: 'Normal',
    incident: 'Incidente',
    incidente: 'Incidente',
    elevated_latency: 'Latencia',
    http_5xx: 'HTTP 5xx',
    resource_saturation: 'Recursos',
    dependency_unavailable: 'Caído',
    db_pool_exhaustion: 'Pool BD',
    grpc_cascade_failure: 'gRPC',
    traffic_anomaly_abuse: 'Tráfico',
  }
  return map[key] ?? raw
}

function deriveBinaryMatrix(
  acc: number | null,
  prec: number | null,
  rec: number | null,
  totalRows: number | undefined,
  labels: [string, string],
): { labels: string[]; matrix: number[][] } | null {
  if (acc === null || prec === null || rec === null || prec <= 0 || rec <= 0) return null
  const testN = Math.max(100, Math.round((totalRows ?? 25000) * 0.2))
  const denom = 1 / prec + 1 / rec - 2
  const tp = denom > 1e-4 ? Math.round(((1 - acc) * testN) / denom) : Math.round(testN * 0.15)
  const fp = Math.max(0, Math.round(tp * (1 / prec - 1)))
  const fn = Math.max(0, Math.round(tp * (1 / rec - 1)))
  const tn = Math.max(0, testN - tp - fp - fn)
  return {
    labels,
    matrix: [
      [tn, fp],
      [fn, tp],
    ],
  }
}

function resolveConfusionMatrix(
  manifest: TrainingManifest | null,
  mode: 'diagnosis' | 'prediction',
): {
  title: string
  totalEvaluated: number
  labels: string[]
  matrix: number[][]
  hasDiagnosis: boolean
  hasPrediction: boolean
  activeMode: 'diagnosis' | 'prediction'
} | null {
  if (!manifest) return null
  const predData = (manifest.predictionConfusionMatrix && manifest.predictionConfusionMatrix.matrix.length > 0)
    ? {
        labels: manifest.predictionConfusionMatrix.labels.map(shortClassLabel),
        matrix: manifest.predictionConfusionMatrix.matrix,
      }
    : deriveBinaryMatrix(
        numMetric(manifest.metrics, 'predictionAccuracy'),
        numMetric(manifest.metrics, 'predictionPrecision'),
        numMetric(manifest.metrics, 'predictionRecall60s'),
        manifest.totalRows,
        ['Normal', 'Incidente'],
      )
  const diagData = (manifest.confusionMatrix && manifest.confusionMatrix.matrix.length > 0)
    ? {
        labels: manifest.confusionMatrix.labels.map(shortClassLabel),
        matrix: manifest.confusionMatrix.matrix,
      }
    : deriveBinaryMatrix(
        numMetric(manifest.metrics, 'diagnosisAccuracy'),
        numMetric(manifest.metrics, 'diagnosisPrecision'),
        numMetric(manifest.metrics, 'diagnosisRecall'),
        manifest.totalRows,
        ['Normal', 'Falla'],
      )
  const hasPred = Boolean(predData)
  const hasDiag = Boolean(diagData)
  if (!hasPred && !hasDiag) return null
  const activeMode: 'diagnosis' | 'prediction' =
    mode === 'diagnosis' ? (hasDiag ? 'diagnosis' : 'prediction') : (hasPred ? 'prediction' : 'diagnosis')
  const chosen = activeMode === 'diagnosis' ? diagData! : predData!
  const total = chosen.matrix.flat().reduce((acc, n) => acc + n, 0)
  return {
    title: 'Matriz de confusión',
    totalEvaluated: total,
    labels: chosen.labels,
    matrix: chosen.matrix,
    hasDiagnosis: hasDiag,
    hasPrediction: hasPred,
    activeMode,
  }
}

interface TrainingPageProps {
  headerActionsContainer?: HTMLElement | null
}

export function TrainingPage({ headerActionsContainer }: TrainingPageProps = {}) {
  const { session, csrfToken } = useAuth()
  const isAdmin = isAdminOrDev(session?.role)
  const [data, setData] = useState<TrainingStateResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)
  const [colabStatus, setColabStatus] = useState<ColabWslStatus | null>(null)
  const [inferenceTimes, setInferenceTimes] = useState<{ diagnosis: number; prediction: number } | null>(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [colabBusy, setColabBusy] = useState(false)
  const [colabAuthStarted, setColabAuthStarted] = useState(false)
  const [colabAuthUrl, setColabAuthUrl] = useState<string | null>(null)
  const [popupBlocked, setPopupBlocked] = useState(false)
  const [installProgress, setInstallProgress] = useState(0)
  const [installDetail, setInstallDetail] = useState('')
  const [installLogs, setInstallLogs] = useState<string[]>([])
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [cmMode, setCmMode] = useState<'prediction' | 'diagnosis'>('prediction')
  const [usageWindow, setUsageWindow] = useState<UsageWindow>('1h')
  const [usageData, setUsageData] = useState<ModelUsageResponse | null>(null)
  const [hoveredUsageIdx, setHoveredUsageIdx] = useState<number | null>(null)
  const schedulePopoverRef = useRef<HTMLDivElement | null>(null)
  const autoInstallStartedRef = useRef(false)

  useEffect(() => {
    if (!scheduleOpen) return
    const onPointerDown = (ev: MouseEvent) => {
      if (schedulePopoverRef.current && !schedulePopoverRef.current.contains(ev.target as Node)) {
        setScheduleOpen(false)
      }
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setScheduleOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [scheduleOpen])

  const loadState = useCallback(async (silent = false) => {
    if (!session) return
    if (!silent) setLoading(true)
    try {
      const res = await request<TrainingStateResponse>('/api/v1/training/state', {
        token: session.accessToken,
      })
      setData(res)
      setError('')
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [session])

  const refreshColabStatus = useCallback(async () => {
    if (!session || !isAdmin) return
    try {
      const res = await request<ColabWslStatus>('/api/v1/training/colab-cli/status', {
        token: session.accessToken,
      })
      setColabStatus(res)
    } catch {
      // Non-blocking background check
    }
  }, [session, isAdmin])

  const refreshInferenceTime = useCallback(async (manifest?: TrainingManifest | null) => {
    const diagManifestMs = numMetric(
      manifest?.metrics,
      'onnxDiagnosisInferenceMsPerSample',
      'diagnosisInferenceMs',
      'diagnosisInferenceMsPerSample',
    )
    const predManifestMs = numMetric(
      manifest?.metrics,
      'onnxPredictionInferenceMsPerSample',
      'predictionInferenceMs',
      'predictionInferenceMsPerSample',
    )
    const diagManifest = numMetric(manifest?.metrics, 'diagnosisInferenceMicros')
      ?? (diagManifestMs !== null ? diagManifestMs * 1000 : null)
    const predManifest = numMetric(manifest?.metrics, 'predictionInferenceMicros')
      ?? (predManifestMs !== null ? predManifestMs * 1000 : null)
    if (diagManifest !== null && predManifest !== null) {
      setInferenceTimes({ diagnosis: diagManifest, prediction: predManifest })
      return
    }
    const cacheKey = `healops.model.inferenceSplit.${manifest?.runId ?? 'active'}`
    try {
      const cached = window.localStorage.getItem(cacheKey)
      if (cached) {
        const parsed = JSON.parse(cached) as { diagnosis?: number; prediction?: number }
        if (
          typeof parsed.diagnosis === 'number' && Number.isFinite(parsed.diagnosis) && parsed.diagnosis > 0 &&
          typeof parsed.prediction === 'number' && Number.isFinite(parsed.prediction) && parsed.prediction > 0
        ) {
          setInferenceTimes({ diagnosis: parsed.diagnosis, prediction: parsed.prediction })
          return
        }
      }
    } catch {
      // ignore storage restrictions
    }
    if (!session) return
    try {
      const res = await request<LiveInferencePayload>('/api/v1/training/model/inference', {
        token: session.accessToken,
      })
      if (res.modelActive && res.services.length > 0) {
        const diagAvg = Math.round(
          res.services.reduce((acc, s) => acc + (s.diagnosis?.inferenceMicros ?? 0), 0) / res.services.length,
        )
        const predAvg = Math.round(
          res.services.reduce((acc, s) => acc + (s.predictionInferenceMicros ?? 0), 0) / res.services.length,
        )
        const next = { diagnosis: diagAvg, prediction: predAvg }
        setInferenceTimes(next)
        try {
          window.localStorage.setItem(cacheKey, JSON.stringify(next))
        } catch {
          // ignore storage restrictions
        }
      }
    } catch {
      // Non-blocking background metric
    }
  }, [session])

  useEffect(() => {
    void loadState(false)
  }, [loadState])

  useEffect(() => {
    if (!data || data.onnxReady || colabStatus !== null) return
    void refreshColabStatus()
  }, [data, colabStatus, refreshColabStatus])

  useEffect(() => {
    if (!data?.onnxReady) return
    void refreshInferenceTime(data.manifest)
  }, [data?.onnxReady, data?.manifest, refreshInferenceTime])

  useEffect(() => {
    if (!session) return
    let active = true
    request<ModelUsageResponse>(`/api/v1/training/model/usage?window=${usageWindow}`, {
      token: session.accessToken,
    })
      .then((res) => {
        if (active) setUsageData(res)
      })
      .catch(() => {
        // Non-blocking chart fetch
      })
    return () => {
      active = false
    }
  }, [session, usageWindow])

  useEffect(() => {
    if (data?.activeRun?.status !== 'running') return
    const id = window.setInterval(() => {
      void loadState(true)
    }, 3000)
    return () => window.clearInterval(id)
  }, [data?.activeRun?.status, loadState])

  const checkAllThresholdsMet = (
    targetPolicy: Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>,
    stateData: TrainingStateResponse | null,
    times: { diagnosis: number; prediction: number } | null,
  ): boolean => {
    if (!stateData?.onnxReady) return false
    const metrics = stateData.manifest?.metrics
    const currentDiagF1 = numMetric(metrics, 'diagnosisMacroF1', 'diagnosisF1', 'macroF1')
    const currentPredF1 = numMetric(metrics, 'predictionF1', 'predictionF160s')
    const maxMicros = targetPolicy.maxInferenceMs * 1000
    const diagMicros = times?.diagnosis ?? null
    const predMicros = times?.prediction ?? null
    return (
      (currentDiagF1 === null || currentDiagF1 >= targetPolicy.minDiagnosisF1) &&
      (currentPredF1 === null || currentPredF1 >= targetPolicy.minPredictionF1) &&
      (diagMicros === null || diagMicros <= maxMicros) &&
      (predMicros === null || predMicros <= maxMicros)
    )
  }

  const toggleModelEnabled = async () => {
    if (!session || !isAdmin || savingPolicy || !data) return
    const previousPolicy = data.inferencePolicy
    const current: ModelInferencePolicy = {
      enabled: previousPolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
      minDiagnosisF1: previousPolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
      minPredictionF1: previousPolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
      maxInferenceMs: previousPolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
    }
    const nextEnabled = !current.enabled
    if (nextEnabled && !checkAllThresholdsMet(current, data, inferenceTimes)) {
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-policy-blocked-${Date.now()}`,
          tone: 'amber',
          icon: 'exclamation',
          title: 'No cumple umbrales',
          detail: 'Revisa los límites',
        },
      }))
      return
    }
    const optimistic: ModelInferencePolicy = { ...current, enabled: nextEnabled }
    setSavingPolicy(true)
    setError('')
    setData((prev) => (prev ? { ...prev, inferencePolicy: optimistic } : prev))
    try {
      const res = await request<PolicyUpdateResponse>('/api/v1/training/policy', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: { enabled: nextEnabled },
      })
      const parsed = extractPolicyResponse(res, optimistic)
      setData((prev) => (prev
        ? {
            ...prev,
            inferencePolicy: parsed.policy,
            ...(parsed.diagnosisEligible !== undefined ? { diagnosisEligible: parsed.diagnosisEligible } : {}),
            ...(parsed.predictionEligible !== undefined ? { predictionEligible: parsed.predictionEligible } : {}),
          }
        : prev))
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: {
          id: `training-policy-toggle-${Date.now()}`,
          tone: parsed.policy.enabled ? 'green' : 'amber',
          icon: parsed.policy.enabled ? 'cpu' : 'pause',
          title: parsed.policy.enabled ? 'Modelo activado' : 'Modelo en pausa',
          detail: parsed.policy.enabled ? 'Inferencia ONNX habilitada' : 'Usando solo reglas deterministas',
        },
      }))
    } catch (err) {
      setData((prev) => (prev ? { ...prev, inferencePolicy: previousPolicy } : prev))
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingPolicy(false)
    }
  }

  const previewPolicyThresholds = (
    patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>>,
  ) => {
    setData((prev) => {
      if (!prev) return prev
      const current: ModelInferencePolicy = {
        enabled: prev.inferencePolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
        minDiagnosisF1: prev.inferencePolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
        minPredictionF1: prev.inferencePolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
        maxInferenceMs: prev.inferencePolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
      }
      return { ...prev, inferencePolicy: { ...current, ...patch } }
    })
  }

  const updatePolicyThresholds = async (
    patch: Partial<Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>>,
  ) => {
    if (!session || !isAdmin || savingPolicy || !data) return
    const previousPolicy = data.inferencePolicy
    const current: ModelInferencePolicy = {
      enabled: previousPolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
      minDiagnosisF1: previousPolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
      minPredictionF1: previousPolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
      maxInferenceMs: previousPolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
    }
    const candidatePolicy: ModelInferencePolicy = { ...current, ...patch }
    const nextAllMet = checkAllThresholdsMet(candidatePolicy, data, inferenceTimes)
    const shouldAutoDisable = !nextAllMet
    const shouldAutoEnable = !current.enabled && nextAllMet
    const requestBody: Partial<ModelInferencePolicy> = shouldAutoDisable
      ? { ...patch, enabled: false }
      : shouldAutoEnable
        ? { ...patch, enabled: true }
        : patch
    const optimistic: ModelInferencePolicy = shouldAutoDisable
      ? { ...candidatePolicy, enabled: false }
      : shouldAutoEnable
        ? { ...candidatePolicy, enabled: true }
        : candidatePolicy
    setSavingPolicy(true)
    setError('')
    setData((prev) => (prev ? { ...prev, inferencePolicy: optimistic } : prev))
    try {
      const res = await request<PolicyUpdateResponse>('/api/v1/training/policy', {
        method: 'PUT',
        token: session.accessToken,
        csrf: csrfToken,
        body: requestBody,
      })
      const parsed = extractPolicyResponse(res, optimistic)
      setData((prev) => (prev
        ? {
            ...prev,
            inferencePolicy: parsed.policy,
            ...(parsed.diagnosisEligible !== undefined ? { diagnosisEligible: parsed.diagnosisEligible } : {}),
            ...(parsed.predictionEligible !== undefined ? { predictionEligible: parsed.predictionEligible } : {}),
          }
        : prev))
      const isInferencePatch = patch.maxInferenceMs !== undefined
      const becameDisabled = current.enabled && !parsed.policy.enabled
      const becameEnabled = !current.enabled && parsed.policy.enabled
      window.dispatchEvent(new CustomEvent('healops:island', {
        detail: becameDisabled
          ? {
              id: `training-policy-autodisable-${Date.now()}`,
              tone: 'amber',
              icon: 'pause',
              title: 'Modelo desactivado, no cumple umbrales',
              detail: '',
            }
          : becameEnabled
            ? {
                id: `training-policy-autoenable-${Date.now()}`,
                tone: 'green',
                icon: 'checkmarkCircle',
                title: 'Modelo activado',
                detail: '',
              }
            : {
                id: `training-policy-${isInferencePatch ? 'infer' : 'f1'}-${Date.now()}`,
                tone: 'green',
                icon: 'sliders',
                title: isInferencePatch ? 'Umbral guardado' : 'Umbrales guardados',
                detail: isInferencePatch
                  ? `Inferencia < ${fmtMaxInferenceMs(parsed.policy.maxInferenceMs)}`
                  : `Diag. ≥ ${Math.round(parsed.policy.minDiagnosisF1 * 100)}%, Pred. ≥ ${Math.round(parsed.policy.minPredictionF1 * 100)}%`,
              },
      }))
    } catch (err) {
      setData((prev) => (prev ? { ...prev, inferencePolicy: previousPolicy } : prev))
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setSavingPolicy(false)
    }
  }

  const saveSchedule = async (patch: Partial<RetrainingScheduleConfig>) => {
    if (!session || !isAdmin || savingSchedule) return
    const current: RetrainingScheduleConfig = data?.retrainingSchedule ?? {
      enabled: false,
      frequency: 'daily',
      hour: 3,
      minNewSamples: 200,
      datasetMode: data?.onnxReady ? 'observed_only' : 'hybrid',
      executionMode: 'colab_wsl',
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
          executionMode: next.executionMode ?? 'colab_wsl',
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

  const runPhasedInstall = useCallback(async () => {
    if (!session || !isAdmin || colabBusy) return
    setColabBusy(true)
    setError('')
    setInstallLogs([])
    const steps: Array<{ key: 'uv' | 'colab' | 'gcloud'; name: string; installed: boolean; pct: number }> = [
      { key: 'uv', name: 'Gestor uv', installed: Boolean(colabStatus?.uvInstalled), pct: 33 },
      { key: 'colab', name: 'Colab CLI', installed: Boolean(colabStatus?.colabInstalled), pct: 66 },
      { key: 'gcloud', name: 'Google Cloud CLI', installed: Boolean(colabStatus?.gcloudInstalled), pct: 100 },
    ]
    const activityId = `colab-setup-${Date.now()}`
    try {
      setInstallProgress(8)
      setInstallDetail('Verificando entorno Ubuntu WSL…')
      setInstallLogs(['Ubuntu WSL verificado'])
      dispatchIslandActivity({
        id: activityId,
        icon: 'server',
        title: 'Preparando Ubuntu WSL',
        detail: 'Verificando entorno…',
        progress: 8,
        tone: 'accent',
        state: 'running',
      })
      let latest = colabStatus
      for (const item of steps) {
        if (item.installed) {
          setInstallLogs((prev) => [...prev, `${item.name} ya está instalado`])
          setInstallProgress(item.pct)
          dispatchIslandActivity({
            id: activityId,
            icon: 'server',
            title: 'Preparando Ubuntu WSL',
            detail: `${item.name} listo`,
            progress: item.pct,
            tone: 'accent',
            state: 'running',
          })
          continue
        }
        setInstallDetail(`Instalando ${item.name} en Ubuntu WSL…`)
        dispatchIslandActivity({
          id: activityId,
          icon: 'server',
          title: `Instalando ${item.name}`,
          detail: 'Ubuntu WSL',
          progress: Math.max(12, item.pct - 20),
          tone: 'accent',
          state: 'running',
        })
        latest = await request<ColabWslStatus>(`/api/v1/training/colab-cli/setup?component=${item.key}`, {
          method: 'POST',
          token: session.accessToken,
          csrf: csrfToken,
        })
        setColabStatus(latest)
        setInstallProgress(item.pct)
        setInstallLogs((prev) => [...prev, `${item.name} instalado correctamente`])
        dispatchIslandActivity({
          id: activityId,
          icon: 'server',
          title: 'Preparando Ubuntu WSL',
          detail: `${item.name} instalado`,
          progress: item.pct,
          tone: 'accent',
          state: 'running',
        })
      }
      setInstallDetail('Dependencias listas')
      dispatchIslandActivity({
        id: activityId,
        icon: 'checkmarkCircle',
        title: 'Dependencias listas',
        detail: 'Entorno Colab WSL configurado',
        progress: 100,
        tone: 'green',
        state: 'success',
      })
    } catch (err) {
      setError(getApiErrorMessage(err, 'resource'))
      setInstallDetail('Instalación detenida por un error')
      dispatchIslandActivity({
        id: activityId,
        icon: 'exclamation',
        title: 'Error en instalación WSL',
        detail: 'Revisa los registros del asistente',
        tone: 'red',
        state: 'error',
      })
    } finally {
      setColabBusy(false)
    }
  }, [session, isAdmin, colabBusy, colabStatus, csrfToken])

  useEffect(() => {
    if (
      wizardOpen
      && colabStatus?.ubuntuInstalled
      && !colabStatus.toolsReady
      && !colabBusy
      && !autoInstallStartedRef.current
    ) {
      autoInstallStartedRef.current = true
      void runPhasedInstall()
    }
  }, [wizardOpen, colabStatus, colabBusy, runPhasedInstall])

  const runColabAuth = async () => {
    if (!session || !isAdmin || colabBusy) return
    setColabBusy(true)
    setError('')
    setPopupBlocked(false)
    const popup = window.open('about:blank', '_blank')
    if (!popup || popup.closed) {
      setPopupBlocked(true)
    }
    try {
      const res = await request<{ status: string; authUrl?: string | null }>('/api/v1/training/colab-cli/auth', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
      })
      setColabAuthStarted(true)
      if (res.authUrl) {
        setColabAuthUrl(res.authUrl)
        if (popup && !popup.closed) {
          popup.location.href = res.authUrl
        } else {
          setPopupBlocked(true)
        }
      } else if (popup && !popup.closed) {
        popup.close()
      }
    } catch (err) {
      if (popup && !popup.closed) popup.close()
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setColabBusy(false)
    }
  }

  useEffect(() => {
    if (!colabAuthStarted || colabStatus?.adcValid) return
    const id = window.setInterval(() => {
      void refreshColabStatus()
    }, 3000)
    return () => window.clearInterval(id)
  }, [colabAuthStarted, colabStatus?.adcValid, refreshColabStatus])

  const runColabRevoke = async () => {
    if (!session || !isAdmin || colabBusy) return
    setColabBusy(true)
    try {
      const res = await request<ColabWslStatus>('/api/v1/training/colab-cli/revoke', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
      })
      setColabStatus(res)
      setColabAuthStarted(false)
    } finally {
      setColabBusy(false)
    }
  }

  const triggerColabRun = async () => {
    if (!session || !isAdmin || colabBusy) return
    setColabBusy(true)
    setError('')
    const activityId = `colab-run-${Date.now()}`
    dispatchIslandActivity({
      id: activityId,
      icon: 'cpu',
      title: 'Iniciando entrenamiento',
      detail: 'Conectando con Google Colab',
      progress: null,
      tone: 'accent',
      state: 'running',
    })
    try {
      await request('/api/v1/training/colab-cli/run', {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
      })
      dispatchIslandActivity({
        id: activityId,
        icon: 'checkmarkCircle',
        title: 'Entrenamiento iniciado',
        detail: 'Ejecutando en Google Colab',
        progress: 100,
        tone: 'green',
        state: 'success',
      })
      setWizardOpen(false)
      void loadState(true)
    } catch (err) {
      dispatchIslandActivity({
        id: activityId,
        icon: 'exclamation',
        title: 'Error al iniciar Colab',
        detail: 'Verifica tu sesión de Google',
        tone: 'red',
        state: 'error',
      })
      setError(getApiErrorMessage(err, 'resource'))
    } finally {
      setColabBusy(false)
    }
  }

  if (loading || !data) {
    const headerSkeleton = (
      <div className="training-head-pills" aria-hidden="true">
        <SkeletonBlock width="5.8rem" height="1.75rem" radius="9999px" />
        <SkeletonBlock width="7.2rem" height="2.15rem" radius="9999px" />
        <SkeletonBlock width="3.8rem" height="2.15rem" radius="9999px" />
      </div>
    )
    return (
      <>
        {headerActionsContainer ? createPortal(headerSkeleton, headerActionsContainer) : null}
        <TrainingSkeleton />
      </>
    )
  }

  const showInstaller = wizardOpen || (!data.onnxReady && !colabStatus?.ready)
  const wizardStep: 1 | 2 | 3 = !colabStatus?.toolsReady
    ? 1
    : !colabStatus?.adcValid
      ? 2
      : 3

  if (showInstaller) {
    return (
      <section className="setup-stage" aria-label="Asistente de Colab WSL">
        <div className="setup-card">
          <div className="setup-dots" aria-label={`Paso ${wizardStep} de 3`}>
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`setup-dot${wizardStep === n ? ' is-current' : wizardStep > n ? ' is-done' : ''}`}
              />
            ))}
          </div>

          {error && <div className="notice notice-error setup-notice">{error}</div>}

          <div className="setup-split">
            <div className="setup-intro">
              <div className="setup-orb" aria-hidden="true">
                <SfIcon name={wizardStep === 1 ? 'server' : wizardStep === 2 ? 'lock' : 'checkmarkCircle'} size={28} />
              </div>
              <h2 className="setup-title">
                {wizardStep === 1
                  ? 'Preparar Ubuntu WSL'
                  : wizardStep === 2
                    ? 'Autorizar Google Colab'
                    : 'Colab listo'}
              </h2>
              <p className="setup-subtitle">
                {wizardStep === 1
                  ? 'Instala automáticamente las herramientas necesarias dentro de tu Ubuntu WSL.'
                  : wizardStep === 2
                    ? 'Aprueba el acceso oficial de Google Colab. Tus credenciales se quedan solo en tu Ubuntu WSL.'
                    : 'El servidor ya puede entrenar automáticamente según tu horario.'}
              </p>
            </div>

            <div className="setup-panel">
              {wizardStep === 1 && (
                <>
                  <ol className="setup-phase-list">
                    {[
                      { label: 'Ubuntu WSL', ok: colabStatus?.ubuntuInstalled },
                      { label: 'uv', ok: colabStatus?.uvInstalled },
                      { label: 'Colab CLI', ok: colabStatus?.colabInstalled },
                      { label: 'Google Cloud CLI', ok: colabStatus?.gcloudInstalled },
                    ].map((dep) => (
                      <li key={dep.label} className="setup-phase-row">
                        <span className={`traffic-dot tone-${dep.ok ? 'green' : 'gray'}`} aria-hidden="true" />
                        <span className="setup-phase-name">{dep.label}</span>
                        <span className="setup-phase-step">{dep.ok ? 'Listo' : 'Pendiente'}</span>
                      </li>
                    ))}
                  </ol>

                  {colabStatus && !colabStatus.wslAvailable && (
                    <p className="incident-ios-note">
                      Activa Subsistema de Windows para Linux en Características de Windows, reinicia tu equipo y vuelve a comprobar.
                    </p>
                  )}

                  {colabStatus && colabStatus.wslAvailable && !colabStatus.ubuntuInstalled && (
                    <p className="incident-ios-note">
                      Abre la app Ubuntu desde el menú Inicio una primera vez para crear tu usuario y registrarla en WSL, luego pulsa Volver a comprobar.
                    </p>
                  )}

                  {(colabBusy || installProgress > 0) && (
                    <div className="win-progress-wrap">
                      <div className="win-progress-head">
                        <span>{installDetail || 'Instalando…'}</span>
                        <strong>{installProgress}%</strong>
                      </div>
                      <div className="win-progress-track" role="progressbar" aria-valuenow={installProgress} aria-valuemin={0} aria-valuemax={100}>
                        <div className="win-progress-fill" style={{ width: `${installProgress}%` }} />
                      </div>
                      {installLogs.length > 0 && (
                        <ul className="win-progress-logs">
                          {installLogs.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="setup-actions">
                    {colabStatus?.ubuntuInstalled ? (
                      <button
                        type="button"
                        className="button button-primary setup-primary-btn"
                        disabled={colabBusy}
                        onClick={() => void runPhasedInstall()}
                      >
                        {colabBusy ? 'Instalando…' : 'Instalar dependencias'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="button button-primary setup-primary-btn"
                        disabled={colabBusy}
                        onClick={() => void refreshColabStatus()}
                      >
                        {colabStatus === null ? 'Comprobando entorno…' : 'Volver a comprobar'}
                      </button>
                    )}
                    {data.onnxReady && (
                      <button type="button" className="setup-text-btn" disabled={colabBusy} onClick={() => setWizardOpen(false)}>
                        Volver al modelo
                      </button>
                    )}
                  </div>
                </>
              )}

              {wizardStep === 2 && (
                <div className="setup-actions">
                  <button
                    type="button"
                    className="button button-primary setup-primary-btn"
                    disabled={colabBusy}
                    onClick={() => void runColabAuth()}
                  >
                    {colabBusy ? 'Abriendo Google…' : 'Autorizar con Google'}
                  </button>
                  {popupBlocked && (
                    <p className="incident-ios-note">
                      Tu navegador bloqueó la ventana emergente. Habilita los popups en el ícono a la derecha de la barra de direcciones o usa el botón de abajo.
                    </p>
                  )}
                  {colabAuthStarted && colabAuthUrl && (
                    <a
                      href={colabAuthUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="button button-secondary setup-secondary-btn"
                    >
                      Abrir pestaña de Google
                    </a>
                  )}
                  {colabAuthStarted && (
                    <p className="incident-ios-note">Esperando confirmación de Google…</p>
                  )}
                  {data.onnxReady && (
                    <button type="button" className="setup-text-btn" disabled={colabBusy} onClick={() => setWizardOpen(false)}>
                      Volver al modelo
                    </button>
                  )}
                </div>
              )}

              {wizardStep === 3 && (
                <div className="setup-actions">
                  <button
                    type="button"
                    className="button button-primary setup-primary-btn"
                    disabled={colabBusy}
                    onClick={() => void triggerColabRun()}
                  >
                    {colabBusy ? 'Iniciando…' : 'Entrenar en Colab ahora'}
                  </button>
                  <button
                    type="button"
                    className="setup-text-btn"
                    disabled={colabBusy}
                    onClick={() => setWizardOpen(false)}
                  >
                    Finalizar
                  </button>
                  <button
                    type="button"
                    className="setup-text-btn"
                    disabled={colabBusy}
                    onClick={() => void runColabRevoke()}
                  >
                    Revocar acceso de Google
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    )
  }

  const m = data.manifest?.metrics
  const diagF1 = numMetric(m, 'diagnosisMacroF1', 'diagnosisF1', 'macroF1')
  const predF1 = numMetric(m, 'predictionF1', 'predictionF160s')
  const policy: ModelInferencePolicy = {
    enabled: data.inferencePolicy?.enabled ?? DEFAULT_INFERENCE_POLICY.enabled,
    minDiagnosisF1: data.inferencePolicy?.minDiagnosisF1 ?? DEFAULT_INFERENCE_POLICY.minDiagnosisF1,
    minPredictionF1: data.inferencePolicy?.minPredictionF1 ?? DEFAULT_INFERENCE_POLICY.minPredictionF1,
    maxInferenceMs: data.inferencePolicy?.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs,
  }
  const maxInferenceMicros = policy.maxInferenceMs * 1000
  const minDiagPct = Math.min(100, Math.max(0, policy.minDiagnosisF1 * 100))
  const minPredPct = Math.min(100, Math.max(0, policy.minPredictionF1 * 100))
  const diagBelowThreshold = policy.enabled && (
    diagF1 !== null ? diagF1 < policy.minDiagnosisF1 : data.diagnosisEligible === false
  )
  const predBelowThreshold = policy.enabled && (
    predF1 !== null ? predF1 < policy.minPredictionF1 : data.predictionEligible === false
  )
  const cm = resolveConfusionMatrix(data.manifest, cmMode)
  const sched: RetrainingScheduleConfig = data.retrainingSchedule ?? {
    enabled: true,
    frequency: 'daily',
    hour: 3,
    minNewSamples: 200,
    datasetMode: 'hybrid',
    executionMode: 'colab_wsl',
    lastTriggeredAt: null,
    lastSampleCount: 0,
    lastStatus: null,
  }
  const formatHour12 = (h: number) => {
    const hour12 = h % 12 === 0 ? 12 : h % 12
    const period = h < 12 ? 'AM' : 'PM'
    return `${hour12}:00 ${period}`
  }
  const hourOptions = Array.from({ length: 24 }, (_, h) => ({
    value: String(h),
    label: formatHour12(h),
  }))
  const scheduleSummaryLabel = sched.frequency === 'every_12h'
    ? 'Cada 12 h'
    : `${sched.frequency === 'weekly' ? 'Semanal' : 'Diario'} ${formatHour12(sched.hour)}`
  const cmTotal = cm ? cm.matrix.flat().reduce((acc, n) => acc + n, 0) : null
  const lastTrainedIso = (() => {
    if (data.activeRun?.status === 'completed' && data.activeRun.updatedAt) {
      return data.activeRun.updatedAt
    }
    const candidates: string[] = []
    if (data.retrainingSchedule?.lastTriggeredAt) {
      candidates.push(data.retrainingSchedule.lastTriggeredAt)
    }
    for (const art of data.activeArtifacts ?? []) {
      if (art.uploadedAt) candidates.push(art.uploadedAt)
    }
    let best: { ms: number; iso: string } | null = null
    for (const iso of candidates) {
      const ms = Date.parse(iso)
      if (Number.isFinite(ms) && (!best || ms > best.ms)) {
        best = { ms, iso }
      }
    }
    return best?.iso ?? null
  })()
  const lastTrainedLabel = fmtRelativeTrained(lastTrainedIso)

  const headerControls = (
    <div className="training-head-pills">
      <div className="model-policy-switch-group">
        <span
          id="model-policy-switch-label"
          className={`model-policy-switch-label${policy.enabled ? ' is-active' : ''}`}
        >
          Modelo
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={policy.enabled}
          aria-labelledby="model-policy-switch-label"
          disabled={!isAdmin || savingPolicy}
          className={`model-ios-switch${policy.enabled ? ' is-checked' : ''}${savingPolicy ? ' is-loading' : ''}`}
          title={policy.enabled ? 'Desactivar inferencia ONNX' : 'Activar inferencia ONNX'}
          onClick={() => void toggleModelEnabled()}
        >
          <span className="model-ios-switch-thumb" aria-hidden="true" />
        </button>
      </div>

      {isAdmin && <span className="training-head-sep" aria-hidden="true" />}

      {isAdmin && (
        <div
          className={`training-schedule-island${scheduleOpen ? ' is-expanded' : ''}`}
          ref={schedulePopoverRef}
        >
          <button
            type="button"
            className="training-schedule-island-trigger"
            title="Horario de reentrenamiento"
            aria-label={`Horario de reentrenamiento: ${scheduleSummaryLabel}`}
            aria-expanded={scheduleOpen}
            onClick={() => setScheduleOpen((open) => !open)}
          >
            <SfIcon name="clock" size={15} />
            {!scheduleOpen && (
              <span className="training-schedule-island-label">{scheduleSummaryLabel}</span>
            )}
          </button>

          <div className="training-schedule-island-tray" aria-hidden={!scheduleOpen}>
            <div className="training-schedule-island-controls">
              <IosSelect
                ariaLabel="Frecuencia de reentrenamiento"
                value={sched.frequency}
                disabled={savingSchedule}
                options={[
                  { value: 'every_12h', label: 'Cada 12 h' },
                  { value: 'daily', label: 'Diario' },
                  { value: 'weekly', label: 'Semanal' },
                ]}
                onChange={(v) => void saveSchedule({ enabled: true, frequency: v, datasetMode: 'hybrid' })}
              />
              {sched.frequency !== 'every_12h' && (
                <IosSelect
                  ariaLabel="Hora de ejecución"
                  value={String(sched.hour)}
                  disabled={savingSchedule}
                  options={hourOptions}
                  onChange={(v) => void saveSchedule({ enabled: true, hour: Number(v), datasetMode: 'hybrid' })}
                />
              )}
              <IosSelect
                ariaLabel="Muestras nuevas mínimas"
                value={String(sched.minNewSamples)}
                disabled={savingSchedule}
                options={[
                  { value: '100', label: '100 muestras' },
                  { value: '200', label: '200 muestras' },
                  { value: '500', label: '500 muestras' },
                  { value: '1000', label: '1 000 muestras' },
                ]}
                onChange={(v) => void saveSchedule({ enabled: true, minNewSamples: Number(v), datasetMode: 'hybrid' })}
              />
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        colabStatus !== null && !colabStatus.ready ? (
          <button
            type="button"
            className="button button-primary training-colab-btn"
            onClick={() => {
              setWizardOpen(true)
              void refreshColabStatus()
            }}
          >
            Configurar Colab WSL
          </button>
        ) : (
          <button
            type="button"
            className="training-train-pill"
            title={data.activeRun?.status === 'running' ? 'Entrenando' : lastTrainedLabel ? `Entrenar ahora, último hace ${lastTrainedLabel}` : 'Entrenar ahora'}
            aria-label="Entrenar ahora"
            disabled={colabBusy || data.activeRun?.status === 'running'}
            onClick={() => {
              void triggerColabRun()
            }}
          >
            <SfIcon
              name={data.activeRun?.status === 'running' || colabBusy ? 'refresh' : 'play'}
              size={14}
              className={data.activeRun?.status === 'running' || colabBusy ? 'is-spinning' : undefined}
            />
            {data.activeRun?.status === 'running' || colabBusy ? (
              <span className="training-schedule-island-label">--</span>
            ) : lastTrainedLabel ? (
              <span className="training-schedule-island-label">{lastTrainedLabel}</span>
            ) : null}
          </button>
        )
      )}
    </div>
  )

  return (
    <section className="training-full-stage section-fade-in" aria-label="Modelo IA">
      {headerActionsContainer !== undefined
        ? (headerActionsContainer ? createPortal(headerControls, headerActionsContainer) : null)
        : headerControls}

      {error && <div className="notice notice-error">{error}</div>}

      {(() => {
        const isDiagWide = Boolean(cm && cm.activeMode === 'diagnosis' && cm.labels.length > 3)
        return (
      <div className={`training-bento-grid${cm ? (isDiagWide ? ' is-diag-wide' : '') : ' is-two-col'}`}>
        <div className="training-metric-card is-f1-card">
          <div className="model-f1-card-head">
            <div className="model-f1-card-title-group">
              <strong className="training-section-kicker">Rendimiento F1</strong>
              {!policy.enabled && (
                <span className="model-f1-rules-pill">Solo reglas</span>
              )}
            </div>
          </div>
          {isDiagWide ? (() => {
            const diagPct = Math.min(100, Math.max(0, (diagF1 ?? 0) * 100))
            const predPct = Math.min(100, Math.max(0, (predF1 ?? 0) * 100))
            const diagOnTop = diagPct <= predPct
            const sameThreshold = Math.abs(minDiagPct - minPredPct) < 0.5
            return (
              <div
                className={`training-vchart-merged${!policy.enabled ? ' is-paused' : ''}`}
                role="img"
                aria-label={`F1 Diagnóstico ${fmtPct(diagF1)}, F1 Predicción 60 s ${fmtPct(predF1)}`}
              >
                <div className="training-vchart-merged-plot">
                  <div className="training-vchart-yaxis is-merged" aria-hidden="true">
                    <span>100%</span>
                    <span>50%</span>
                    <span>0%</span>
                  </div>
                  <div className="training-vchart-merged-track">
                    <div
                      className={`training-vchart-merged-layer is-secondary${predBelowThreshold ? ' is-below-threshold' : ''}`}
                      style={{ height: `${predPct}%`, zIndex: diagOnTop ? 1 : 2 }}
                      title={`Predicción 60 s: ${fmtPct(predF1)}`}
                    />
                    <div
                      className={`training-vchart-merged-layer is-primary${diagBelowThreshold ? ' is-below-threshold' : ''}`}
                      style={{ height: `${diagPct}%`, zIndex: diagOnTop ? 2 : 1 }}
                      title={`Diagnóstico: ${fmtPct(diagF1)}`}
                    />
                    <span
                      className={`model-f1-threshold-line${diagF1 !== null && diagF1 < policy.minDiagnosisF1 ? ' is-missed' : ' is-met'}`}
                      style={{ bottom: `${minDiagPct}%` }}
                      title={`Umbral mínimo Diagnóstico ${Math.round(minDiagPct)}%`}
                    />
                    {!sameThreshold && (
                      <span
                        className={`model-f1-threshold-line is-secondary${predF1 !== null && predF1 < policy.minPredictionF1 ? ' is-missed' : ' is-met'}`}
                        style={{ bottom: `${minPredPct}%` }}
                        title={`Umbral mínimo Predicción 60 s ${Math.round(minPredPct)}%`}
                      />
                    )}
                  </div>
                </div>
                <div className="training-vchart-legend">
                  <div className={`training-vchart-legend-item${diagBelowThreshold ? ' is-below-threshold' : ''}`}>
                    <span className={`training-vchart-swatch is-primary${diagBelowThreshold ? ' is-below-threshold' : ''}`} aria-hidden="true" />
                    <span>Diagnóstico</span>
                    {diagBelowThreshold && <span className="model-f1-below-tag">Bajo umbral</span>}
                    <strong>{fmtPct(diagF1)}</strong>
                  </div>
                  <div className={`training-vchart-legend-item${predBelowThreshold ? ' is-below-threshold' : ''}`}>
                    <span className={`training-vchart-swatch is-secondary${predBelowThreshold ? ' is-below-threshold' : ''}`} aria-hidden="true" />
                    <span>Predicción</span>
                    {predBelowThreshold && <span className="model-f1-below-tag">Bajo umbral</span>}
                    <strong>{fmtPct(predF1)}</strong>
                  </div>
                </div>
              </div>
            )
          })() : (
          <div
            className={`training-vchart${!policy.enabled ? ' is-paused' : ''}`}
            role="img"
            aria-label={`F1 Diagnóstico ${fmtPct(diagF1)}, F1 Predicción 60 s ${fmtPct(predF1)}`}
          >
            <div className="training-vchart-yaxis" aria-hidden="true">
              <span>100%</span>
              <span>50%</span>
              <span>0%</span>
            </div>
            <div className="training-vchart-plot">
              <div className="training-vchart-grid" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              {[
                {
                  label: 'Diagnóstico',
                  value: diagF1,
                  variant: 'is-primary',
                  thresholdPct: minDiagPct,
                  belowThreshold: diagBelowThreshold,
                },
                {
                  label: 'Predicción 60 s',
                  value: predF1,
                  variant: 'is-secondary',
                  thresholdPct: minPredPct,
                  belowThreshold: predBelowThreshold,
                },
              ].map((item) => {
                const pct = Math.min(100, Math.max(0, (item.value ?? 0) * 100))
                return (
                  <div
                    key={item.label}
                    className={`training-vchart-col${item.belowThreshold ? ' is-below-threshold' : ''}`}
                  >
                    <span className="training-vchart-val">{fmtPct(item.value)}</span>
                    <div className="training-vchart-bar-wrap">
                      <div
                        className={`training-vchart-bar ${item.variant}${item.belowThreshold ? ' is-below-threshold' : ''}`}
                        style={{ height: `${pct}%` }}
                      />
                      <span
                        className={`model-f1-threshold-line${item.value !== null && item.value < item.thresholdPct / 100 ? ' is-missed' : ' is-met'}`}
                        style={{ bottom: `${item.thresholdPct}%` }}
                        title={`Umbral mínimo ${Math.round(item.thresholdPct)}%`}
                      />
                    </div>
                    <span className="training-vchart-lbl">{item.label}</span>
                    {item.belowThreshold && (
                      <span className="model-f1-below-tag">Bajo umbral</span>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
          )}
          <div className="model-card-threshold-footer">
            <ModelThresholdSlider
              ariaLabel="Umbral mínimo F1 de diagnóstico"
              label="Umbral Diagnóstico"
              comparator="≥"
              value={Math.round(policy.minDiagnosisF1 * 100)}
              min={50}
              max={95}
              step={5}
              formatValue={(v) => `${v}%`}
              readOnly={!isAdmin}
              onPreview={(pct) => previewPolicyThresholds({ minDiagnosisF1: pct / 100 })}
              onCommit={(pct) => void updatePolicyThresholds({ minDiagnosisF1: pct / 100 })}
            />
            <ModelThresholdSlider
              ariaLabel="Umbral mínimo F1 de predicción 60 s"
              label="Umbral Predicción"
              comparator="≥"
              value={Math.round(policy.minPredictionF1 * 100)}
              min={50}
              max={95}
              step={5}
              formatValue={(v) => `${v}%`}
              readOnly={!isAdmin}
              onPreview={(pct) => previewPolicyThresholds({ minPredictionF1: pct / 100 })}
              onCommit={(pct) => void updatePolicyThresholds({ minPredictionF1: pct / 100 })}
            />
          </div>
        </div>

        <div className="training-metric-card is-centered is-infer-card">
          <div className="model-f1-card-head">
            <div className="model-f1-card-title-group">
              <strong className="training-section-kicker">Tiempo de inferencia</strong>
            </div>
          </div>
          <div className={`training-infer-dual${!policy.enabled ? ' is-paused' : ''}`}>
            {[
              { label: 'Diagnóstico', micros: inferenceTimes?.diagnosis ?? null, variant: 'is-primary' },
              { label: 'Predicción 60 s', micros: inferenceTimes?.prediction ?? null, variant: 'is-secondary' },
            ].map((item) => {
              const radius = 36
              const circumference = 2 * Math.PI * radius
              const ratio = item.micros === null
                ? 0
                : Math.min(1, Math.max(0.08, item.micros / Math.max(1, maxInferenceMicros)))
              const dashOffset = circumference * (1 - ratio)
              const overLimit = policy.enabled && item.micros !== null && item.micros > maxInferenceMicros
              return (
                <div
                  key={item.label}
                  className={`training-infer-ring-card${overLimit ? ' is-over-limit' : ''}`}
                  title={`Inferencia ONNX: ${item.label}`}
                >
                  <div className="training-infer-ring">
                    <svg viewBox="0 0 88 88" className="training-infer-svg" aria-hidden="true">
                      <circle className="training-infer-track" cx="44" cy="44" r={radius} />
                      <circle
                        className={`training-infer-arc ${item.variant}${overLimit ? ' is-over-limit' : ''}`}
                        cx="44"
                        cy="44"
                        r={radius}
                        strokeDasharray={circumference}
                        strokeDashoffset={dashOffset}
                      />
                    </svg>
                    <strong className="training-infer-value">{fmtInferenceTime(item.micros)}</strong>
                  </div>
                  <span className="training-infer-label">{item.label}</span>
                  {overLimit && (
                    <span className="model-f1-below-tag">Sobre límite</span>
                  )}
                </div>
              )
            })}
          </div>
          <div className="model-card-threshold-footer is-single">
            <ModelThresholdSlider
              ariaLabel="Umbral máximo de tiempo de inferencia"
              label="Umbral inferencia"
              comparator="<"
              value={nearestInferenceStepIndex(policy.maxInferenceMs ?? DEFAULT_INFERENCE_POLICY.maxInferenceMs)}
              min={0}
              max={MAX_INFERENCE_MS_STEPS.length - 1}
              step={1}
              formatValue={(idx) => fmtMaxInferenceMs(MAX_INFERENCE_MS_STEPS[idx] ?? 1)}
              readOnly={!isAdmin}
              onPreview={(idx) => previewPolicyThresholds({ maxInferenceMs: MAX_INFERENCE_MS_STEPS[idx] ?? 1 })}
              onCommit={(idx) => void updatePolicyThresholds({ maxInferenceMs: MAX_INFERENCE_MS_STEPS[idx] ?? 1 })}
            />
          </div>
        </div>

        {cm && (
          <div className="training-metric-card">
            <div className="training-cm-head">
              <div>
                <strong className="training-section-kicker">{cm.title}</strong>
              </div>
              {cm.hasDiagnosis && cm.hasPrediction && (
                <div className="training-cm-toggle" role="tablist" aria-label="Tipo de matriz de confusión">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cm.activeMode === 'prediction'}
                    className={`training-cm-toggle-btn${cm.activeMode === 'prediction' ? ' is-active' : ''}`}
                    onClick={() => setCmMode('prediction')}
                  >
                    Predicción
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={cm.activeMode === 'diagnosis'}
                    className={`training-cm-toggle-btn${cm.activeMode === 'diagnosis' ? ' is-active' : ''}`}
                    onClick={() => setCmMode('diagnosis')}
                  >
                    Diagnóstico
                  </button>
                </div>
              )}
            </div>
            <div className="training-table-wrap">
              <table className={`training-cm-table${cm.labels.length > 3 ? ' is-compact' : ''}`}>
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
            <div className="training-cm-footer">
              <span className="training-cm-stat">
                <SfIcon name="waveform" size={14} />
                <span>{data.realSamplesCollected.toLocaleString('es-EC')} muestras</span>
              </span>
              {cmTotal !== null && (
                <span className="training-cm-stat">
                  <SfIcon name="checkmarkCircle" size={14} />
                  <span>{cmTotal.toLocaleString('es-EC')} evaluadas</span>
                </span>
              )}
            </div>
          </div>
        )}
      </div>
        )
      })()}

      <div className="training-usage-card">
        <div className="training-usage-head">
          <div>
            <strong className="training-section-kicker">Uso del modelo</strong>
            {usageData && (
              <span className="training-cm-sub">
                {usageData.totalEvaluations.toLocaleString('es-EC')} inferencias
              </span>
            )}
          </div>
          <div className="ios-segmented-control training-usage-range" role="tablist" aria-label="Rango de tiempo de uso del modelo">
            {USAGE_WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                role="tab"
                aria-selected={usageWindow === w.id}
                className={`ios-segment${usageWindow === w.id ? ' is-active' : ''}`}
                onClick={() => {
                  setHoveredUsageIdx(null)
                  setUsageWindow(w.id)
                }}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        {(() => {
          const pts = usageData?.points ?? []
          const width = 1000
          const height = 185
          const padL = 32
          const padR = 8
          const padT = 14
          const padB = 26
          const plotW = width - padL - padR
          const plotH = height - padT - padB
          const maxY = Math.max(10, ...pts.map((p) => p.evaluations))
          const niceMax = Math.ceil(maxY / 10) * 10
          const yTicks = [niceMax, Math.round(niceMax / 2), 0]
          const coords = pts.map((p, idx) => {
            const x = pts.length <= 1 ? padL : padL + (idx / (pts.length - 1)) * plotW
            const y = padT + plotH - (p.evaluations / niceMax) * plotH
            return { x, y, point: p }
          })
          const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
          const areaPath = coords.length > 1
            ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
            : ''
          const xTickIndices = coords.length >= 4
            ? [0, Math.floor((coords.length - 1) / 3), Math.floor(((coords.length - 1) * 2) / 3), coords.length - 1]
            : coords.map((_, i) => i)
          const hovered = hoveredUsageIdx !== null ? coords[hoveredUsageIdx] ?? null : null

          return (
            <div
              className="training-usage-chart-wrap"
              onMouseLeave={() => setHoveredUsageIdx(null)}
            >
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="training-usage-svg"
                role="img"
                aria-label="Gráfico de uso del modelo en el tiempo"
              >
                <defs>
                  <linearGradient id="modelUsageFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgb(var(--app-accent-rgb, 0 122 255) / 28%)" />
                    <stop offset="100%" stopColor="rgb(var(--app-accent-rgb, 0 122 255) / 0%)" />
                  </linearGradient>
                </defs>

                {yTicks.map((val) => {
                  const y = padT + plotH - (val / niceMax) * plotH
                  return (
                    <g key={val}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={width - padR}
                        y2={y}
                        className="training-usage-grid-line"
                      />
                      <text x={padL - 8} y={y + 3.5} textAnchor="end" className="training-usage-axis-text">
                        {val}
                      </text>
                    </g>
                  )
                })}

                {areaPath && <path d={areaPath} fill="url(#modelUsageFill)" />}
                {linePath && <path d={linePath} fill="none" className="training-usage-line" />}

                {hovered && (
                  <>
                    <line
                      x1={hovered.x}
                      y1={padT}
                      x2={hovered.x}
                      y2={padT + plotH}
                      className="training-usage-crosshair"
                    />
                    <circle cx={hovered.x} cy={hovered.y} r={4.5} className="training-usage-dot" />
                  </>
                )}

                {xTickIndices.map((idx) => {
                  const c = coords[idx]
                  if (!c) return null
                  return (
                    <text
                      key={idx}
                      x={c.x}
                      y={height - 6}
                      textAnchor={idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'}
                      className="training-usage-axis-text"
                    >
                      {fmtUsageTick(c.point.timestamp, usageWindow)}
                    </text>
                  )
                })}

                {coords.map((c, idx) => (
                  <rect
                    key={idx}
                    x={c.x - plotW / Math.max(1, coords.length * 2)}
                    y={padT}
                    width={plotW / Math.max(1, coords.length)}
                    height={plotH}
                    fill="transparent"
                    onMouseEnter={() => setHoveredUsageIdx(idx)}
                  />
                ))}
              </svg>

              {hovered && (
                <div
                  className="training-usage-tooltip"
                  style={{ left: `${Math.min(84, Math.max(16, (hovered.x / width) * 100))}%` }}
                >
                  <strong>{hovered.point.evaluations.toLocaleString('es-EC')} inferencias</strong>
                  <span>{fmtUsageTick(hovered.point.timestamp, usageWindow, true)}</span>
                </div>
              )}
            </div>
          )
        })()}
      </div>
    </section>
  )
}
