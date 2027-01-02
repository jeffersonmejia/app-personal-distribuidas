export interface ConfusionMatrixData {
  labels: string[]
  matrix: number[][]
}

export interface TrainingManifest {
  runId?: string
  dataset?: string
  hardware?: string
  totalRows?: number
  metrics?: Record<string, number>
  confusionMatrix?: ConfusionMatrixData
  predictionConfusionMatrix?: ConfusionMatrixData
}

export interface RetrainingScheduleConfig {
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

export interface ColabWslStatus {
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

export interface TrainingPhaseState {
  index: number
  code: string
  title: string
  status: string
  summary: string | null
  updatedAt: string | null
}

export interface TrainingRunState {
  runId: string
  status: string
  currentPhase: number
  updatedAt?: string | null
  phases: TrainingPhaseState[]
}

export interface UploadedArtifactRef {
  uploadedAt?: string | null
}

export interface LiveInferencePayload {
  modelActive: boolean
  services: Array<{
    diagnosis?: { inferenceMicros?: number }
    predictionInferenceMicros?: number
  }>
}

export type UsageWindow = '15m' | '1h' | '24h' | '7d' | '30d'

export interface ModelUsagePoint {
  timestamp: string
  evaluations: number
  anomalies: number
}

export interface ModelUsageResponse {
  window: UsageWindow
  totalEvaluations: number
  totalAnomalies: number
  points: ModelUsagePoint[]
}

export interface ModelInferencePolicy {
  enabled: boolean
  minDiagnosisF1: number
  minPredictionF1: number
  maxInferenceMs: number
}

export type PolicyUpdateResponse =
  | ModelInferencePolicy
  | {
      inferencePolicy?: ModelInferencePolicy
      diagnosisEligible?: boolean
      predictionEligible?: boolean
    }

export interface TrainingStateResponse {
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

export interface ResolvedConfusionMatrix {
  title: string
  totalEvaluated: number
  labels: string[]
  matrix: number[][]
  hasDiagnosis: boolean
  hasPrediction: boolean
  activeMode: 'diagnosis' | 'prediction'
}

export const USAGE_WINDOWS: Array<{ id: UsageWindow; label: string }> = [
  { id: '15m', label: '15m' },
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
]

export const DEFAULT_INFERENCE_POLICY: ModelInferencePolicy = {
  enabled: true,
  minDiagnosisF1: 0.7,
  minPredictionF1: 0.7,
  maxInferenceMs: 1.0,
}

export const MAX_INFERENCE_MS_STEPS: readonly number[] = [0.05, 0.1, 0.25, 0.5, 1, 5, 10]

export function fmtUsageTick(iso: string, window: UsageWindow, detailed = false): string {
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

export function fmtInferenceTime(micros: number | null): string {
  if (micros === null || !Number.isFinite(micros)) return '—'
  if (micros < 100) return `${micros.toFixed(1)} µs`
  if (micros < 1000) return `${Math.round(micros)} µs`
  return `${(micros / 1000).toFixed(2)} ms`
}

export function fmtRelativeTrained(iso: string | null | undefined): string | null {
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

export function nearestInferenceStepIndex(currentMs: number): number {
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

export function fmtMaxInferenceMs(ms: number): string {
  if (!Number.isFinite(ms)) return '1 ms'
  if (ms < 1) return `${Math.round(ms * 1000)} µs`
  return `${Number(ms.toFixed(2))} ms`
}

export function formatHour12(h: number): string {
  const hour12 = h % 12 === 0 ? 12 : h % 12
  const period = h < 12 ? 'AM' : 'PM'
  return `${hour12}:00 ${period}`
}

export function extractPolicyResponse(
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

export function numMetric(metrics: Record<string, number> | undefined, ...keys: string[]): number | null {
  if (!metrics) return null
  for (const key of keys) {
    const val = metrics[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
  }
  return null
}

export function fmtPct(v: number | null): string {
  if (v === null) return '—'
  return `${(v * 100).toFixed(1)}%`
}

export function shortClassLabel(raw: string): string {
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

export function deriveBinaryMatrix(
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

export function resolveConfusionMatrix(
  manifest: TrainingManifest | null,
  mode: 'diagnosis' | 'prediction',
): ResolvedConfusionMatrix | null {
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

export function checkAllThresholdsMet(
  targetPolicy: Pick<ModelInferencePolicy, 'minDiagnosisF1' | 'minPredictionF1' | 'maxInferenceMs'>,
  stateData: TrainingStateResponse | null,
  times: { diagnosis: number; prediction: number } | null,
): boolean {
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

export function resolveLastTrainedIso(data: TrainingStateResponse): string | null {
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
}
