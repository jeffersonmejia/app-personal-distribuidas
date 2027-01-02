import { useCallback, useEffect, useMemo, useState } from 'react'
import { getIncident, getIncidents, request } from '../../shared/api/client'
import type {
  IncidentDetail,
  IncidentStatus,
  IncidentSummary,
  IncidentTimelineEntry,
} from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { FilterPopover } from '../../shared/ui/FilterPopover'
import { IosSelect, type IosSelectOption } from '../../shared/ui/IosSelect'
import { PaginationBar, usePagination } from '../../shared/ui/PaginationBar'
import { ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { IncidentsSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { isAdminOrDev, useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'
import './incidents.css'

type DetectionOrigin = 'RULES' | 'MODEL' | 'MANUAL'
type StatusFilter = 'ALL' | 'PENDING' | 'RESOLVED'
type SortColumn = 'category' | 'service' | 'origin' | 'status' | 'time'
type SortDirection = 'asc' | 'desc'

function formatResolutionDuration(createdAt: string | undefined, updatedAt: string | undefined, isPending: boolean): string {
  if (isPending || !createdAt || !updatedAt) return '—'
  const start = new Date(createdAt).getTime()
  const end = new Date(updatedAt).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end)) return '—'
  const sec = Math.max(1, Math.round((end - start) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.round(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.round(min / 60)
  if (hr < 24) return `${hr}h`
  return `${Math.round(hr / 24)}d`
}

function formatRelativeTime(iso: string | undefined, nowMs: number): string {
  if (!iso) return 'Ahora'
  const parsed = Date.parse(iso)
  if (Number.isNaN(parsed)) return 'Ahora'
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000))
  if (diffSec < 45) return 'Ahora'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `Hace ${diffMin} min`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `Hace ${diffHr} h`
  const diffDays = Math.floor(diffHr / 24)
  return `Hace ${diffDays} d`
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function renderDecisionDetail(
  item: OnnxDecisionItem,
  fallbackActorName: string,
): Array<string | { key: string; bold: string }> {
  const resolvedActor =
    item.decidedBy && item.decidedBy.trim() && item.decidedBy.trim().toLowerCase() !== 'admin'
      ? item.decidedBy.trim()
      : fallbackActorName

  const normalizedText = item.summary
    .replace(/\bpor\s+admin\b/gi, `por ${resolvedActor}`)
    .replace(/\bmicroservices-products\b/gi, 'Productos')
    .replace(/\bmicroservices-auth\b/gi, 'Auth')
    .replace(/\bmicroservices-orders\b/gi, 'Pedidos')
    .replace(/\bpara\s+products\b/gi, 'para Productos')
    .replace(/\bpara\s+auth\b/gi, 'para Auth')
    .replace(/\bpara\s+orders\b/gi, 'para Pedidos')

  const highlights = [
    resolvedActor,
    'HTTP 200 OK',
    'sin respuesta directa',
    'Recuperación lanzada',
    'Esperando confirmación humana',
    'Mitigación automática',
    'No se ejecutó ninguna intervención',
    item.serviceName,
    'Productos',
    'Auth',
    'Pedidos',
  ]
    .filter((token, idx, arr) => Boolean(token) && arr.indexOf(token) === idx)
    .sort((a, b) => b.length - a.length)

  if (highlights.length === 0) return [normalizedText]
  const pattern = new RegExp(`(${highlights.map(escapeRegex).join('|')})`, 'g')
  return normalizedText.split(pattern).filter(Boolean).map((part, idx) =>
    highlights.includes(part) ? { key: `b-${idx}`, bold: part } : part,
  )
}

function actionPlanDetails(item: OnnxDecisionItem): {
  title: string
  impact: string
  steps: string[]
} {
  if (item.severity === 'CRITICAL') {
    return {
      title: item.proposedAction || `Recuperar ${item.serviceName} y validar salud`,
      impact: `Intervención controlada sobre ${item.serviceName} autorizada por administrador.`,
      steps: [
        `Verifica disponibilidad directa del endpoint de salud de ${item.serviceName}.`,
        'Confirma si el servicio responde dentro de los umbrales operativos.',
        'Registra el resultado y tu aprobación en el historial de auditoría.',
      ],
    }
  }
  return {
    title: item.proposedAction || `Verificación preventiva en ${item.serviceName}`,
    impact: 'Sin interrupción del servicio.',
    steps: [
      `Ejecuta una comprobación rápida de respuesta sobre ${item.serviceName}.`,
      'Confirma estabilidad de latencia y errores en la ventana actual.',
    ],
  }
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
  source?: 'MODEL' | 'RULES' | string
  justification?: string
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

function formatOnnxLabel(raw: string): string {
  switch (raw) {
    case 'healthy': return 'Saludable'
    case 'elevated_latency': return 'Respuesta lenta'
    case 'http_5xx': return 'Errores del servidor'
    case 'resource_saturation': return 'CPU o RAM al límite'
    case 'dependency_unavailable': return 'Dependencia caída'
    case 'db_pool_exhaustion': return 'Pool de BD agotado'
    case 'grpc_cascade_failure': return 'Cascada de fallos gRPC'
    case 'traffic_anomaly_abuse': return 'Tráfico anómalo'
    case 'network_impairment': return 'Problema de red'
    case 'predictive_warning_60s': return 'Posible fallo próximo'
    default: return raw
  }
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
  if (status === 'pending_approval') return 'amber'
  if (status === 'rejected') return 'gray'
  return 'amber'
}

function decisionStatusIcon(status: string): SfIconName {
  if (status === 'auto_executed' || status === 'approved_executed') return 'checkmarkCircle'
  if (status === 'pending_approval') return 'clock'
  if (status === 'rejected') return 'ellipsis'
  return 'clock'
}

function inferIncidentOrigin(
  title: string,
  correlationId: string,
  modelActive: boolean,
): DetectionOrigin {
  const haystack = `${title} ${correlationId}`.toLowerCase()
  if (
    haystack.includes('manual')
    || haystack.includes('operador')
    || haystack.includes('aprob')
    || haystack.includes('telegram')
    || haystack.includes('caos')
    || haystack.includes('k6')
    || haystack.includes('fire')
  ) {
    return 'MANUAL'
  }
  if (
    modelActive
    || haystack.includes('onnx')
    || haystack.includes('modelo')
    || haystack.includes('model')
    || haystack.includes('random forest')
    || haystack.includes('llm')
    || haystack.includes('predic')
    || haystack.includes('anomaly')
  ) {
    return 'MODEL'
  }
  return 'RULES'
}

function originMeta(origin: DetectionOrigin): { label: string; icon: 'sliders' | 'cpu' | 'person' } {
  switch (origin) {
    case 'MODEL':
      return { label: 'Por modelo', icon: 'cpu' }
    case 'MANUAL':
      return { label: 'Manual', icon: 'person' }
    case 'RULES':
      return { label: 'Por reglas', icon: 'sliders' }
  }
}

const SECTION_SKELETON_MS = 220
const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

function statusTone(status: IncidentStatus): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'RESUELTO') return 'green'
  if (status === 'FALLIDO' || status === 'DETECTADO') return 'red'
  if (status === 'EN_DIAGNOSTICO' || status === 'PENDIENTE_APROBACION' || status === 'EN_RECUPERACION') return 'amber'
  return 'gray'
}

function statusLabel(status: IncidentStatus): string {
  switch (status) {
    case 'DETECTADO': return 'Detectado'
    case 'EN_DIAGNOSTICO': return 'En diagnóstico'
    case 'PENDIENTE_APROBACION': return 'Pendiente'
    case 'EN_RECUPERACION': return 'En recuperación'
    case 'RESUELTO': return 'Resuelto'
    case 'FALLIDO': return 'Fallido'
  }
}

function statusIcon(status: IncidentStatus): SfIconName {
  switch (status) {
    case 'DETECTADO':
    case 'FALLIDO':
      return 'exclamation'
    case 'PENDIENTE_APROBACION':
      return 'clock'
    case 'EN_DIAGNOSTICO':
      return 'waveform'
    case 'EN_RECUPERACION':
      return 'refresh'
    case 'RESUELTO':
      return 'checkmarkCircle'
  }
}

function SortIndicator({ active, direction }: { active: boolean; direction: SortDirection }) {
  if (!active) {
    return (
      <svg
        className="incidents-sort-icon"
        width="10"
        height="12"
        viewBox="0 0 10 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2.5 4.4 5 1.9l2.5 2.5" />
        <path d="M2.5 7.6 5 10.1l2.5-2.5" />
      </svg>
    )
  }

  return (
    <svg
      className="incidents-sort-icon is-active"
      width="10"
      height="12"
      viewBox="0 0 10 12"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {direction === 'asc' ? (
        <path d="M2.25 7.5 5 4.5l2.75 3" />
      ) : (
        <path d="M2.25 4.5 5 7.5l2.75-3" />
      )}
    </svg>
  )
}

function isHistoricalPending(status: IncidentStatus): boolean {
  return (
    status === 'DETECTADO'
    || status === 'EN_DIAGNOSTICO'
    || status === 'PENDIENTE_APROBACION'
    || status === 'EN_RECUPERACION'
  )
}

function formatServiceShort(serviceId: string): string {
  switch (serviceId) {
    case 'microservices-auth': return 'Auth'
    case 'microservices-products': return 'Productos'
    case 'microservices-orders': return 'Pedidos'
    default: return serviceId
  }
}

type IncidentCategoryKey = 'LAT' | 'DIS' | 'ERR' | 'REC' | 'BDD' | 'GRP' | 'SEG' | 'PRV'

interface IncidentCategoryMeta {
  key: IncidentCategoryKey
  label: string
  icon: SfIconName
}

const CATEGORY_LIST: ReadonlyArray<{ key: IncidentCategoryKey; label: string }> = [
  { key: 'LAT', label: 'Latencia' },
  { key: 'DIS', label: 'Disponibilidad' },
  { key: 'ERR', label: 'Errores 5xx' },
  { key: 'REC', label: 'Recursos' },
  { key: 'BDD', label: 'Base de datos' },
  { key: 'GRP', label: 'Cascada gRPC' },
  { key: 'SEG', label: 'Tráfico anómalo' },
  { key: 'PRV', label: 'Preventivo' },
]

function resolveIncidentCategory(diagnosisLabel: string): IncidentCategoryMeta {
  switch (diagnosisLabel) {
    case 'elevated_latency':
      return { key: 'LAT', label: 'Latencia', icon: 'clock' }
    case 'dependency_unavailable':
      return { key: 'DIS', label: 'Disponibilidad', icon: 'bolt' }
    case 'http_5xx':
      return { key: 'ERR', label: 'Errores 5xx', icon: 'exclamation' }
    case 'resource_saturation':
      return { key: 'REC', label: 'Recursos', icon: 'cpu' }
    case 'db_pool_exhaustion':
      return { key: 'BDD', label: 'Base de datos', icon: 'memory' }
    case 'grpc_cascade_failure':
      return { key: 'GRP', label: 'Cascada gRPC', icon: 'server' }
    case 'traffic_anomaly_abuse':
      return { key: 'SEG', label: 'Tráfico anómalo', icon: 'lock' }
    default:
      return { key: 'PRV', label: 'Preventivo', icon: 'waveform' }
  }
}

function inferIncidentCategoryFromTitle(title: string): IncidentCategoryMeta {
  const lower = title.toLowerCase()
  if (lower.includes('grpc') || lower.includes('cascada') || lower.includes('cascade')) {
    return resolveIncidentCategory('grpc_cascade_failure')
  }
  if (
    lower.includes('pool')
    || lower.includes('base de datos')
    || lower.includes('postgres')
    || lower.includes('database')
    || lower.includes('hikari')
    || /\bbd\b/.test(lower)
  ) {
    return resolveIncidentCategory('db_pool_exhaustion')
  }
  if (
    lower.includes('5xx')
    || lower.includes('http 5')
    || lower.includes('errores del servidor')
    || lower.includes('tasa de error')
    || lower.includes('error rate')
  ) {
    return resolveIncidentCategory('http_5xx')
  }
  if (
    lower.includes('latencia')
    || lower.includes('latency')
    || lower.includes('lenta')
    || lower.includes('lento')
    || lower.includes('slow')
    || lower.includes('timeout')
    || lower.includes('p95')
    || lower.includes('p99')
  ) {
    return resolveIncidentCategory('elevated_latency')
  }
  if (
    lower.includes('cpu')
    || lower.includes('ram')
    || lower.includes('memoria')
    || lower.includes('memory')
    || lower.includes('heap')
    || lower.includes('recurso')
    || lower.includes('saturaci')
    || lower.includes('resource')
  ) {
    return resolveIncidentCategory('resource_saturation')
  }
  if (
    lower.includes('tráfico')
    || lower.includes('trafico')
    || lower.includes('anómalo')
    || lower.includes('anomalo')
    || lower.includes('abuso')
    || lower.includes('abuse')
    || lower.includes('seguridad')
    || lower.includes('crowdsec')
    || lower.includes('rate limit')
  ) {
    return resolveIncidentCategory('traffic_anomaly_abuse')
  }
  if (
    lower.includes('caíd')
    || lower.includes('caid')
    || lower.includes('down')
    || lower.includes('disponibilidad')
    || lower.includes('unavailable')
    || lower.includes('sin respuesta')
    || lower.includes('dependencia')
    || lower.includes('pérdida de respuesta')
    || lower.includes('perdida de respuesta')
    || lower.includes('offline')
    || lower.includes('unhealthy')
  ) {
    return resolveIncidentCategory('dependency_unavailable')
  }
  return resolveIncidentCategory('predictive_warning_60s')
}

function formatShortHashId(categoryKey: IncidentCategoryKey, rawId: string): string {
  const cleanHex = rawId.replace(/[^a-f0-9]/gi, '').slice(0, 6).toLowerCase()
  return `${categoryKey}-${cleanHex || '000001'}`
}

interface GroupedIncidentDecision {
  hashId: string
  category: IncidentCategoryMeta
  key: string
  serviceId: string
  serviceName: string
  diagnosisLabel: string
  source: 'MODEL' | 'RULES'
  status: OnnxDecisionItem['status']
  pendingAction: OnnxDecisionItem | null
  latestAction: OnnxDecisionItem
  startedAt: string
  endedAt: string
  actions: OnnxDecisionItem[]
}

const INCIDENT_GROUP_WINDOW_MS = 15 * 60 * 1000

function groupIncidentDecisions(decisions: OnnxDecisionItem[]): GroupedIncidentDecision[] {
  const groups: GroupedIncidentDecision[] = []
  for (const item of decisions) {
    const itemMs = new Date(item.updatedAt || item.createdAt).getTime()
    const match = groups.find((g) => {
      if (g.serviceId !== item.serviceId || g.diagnosisLabel !== item.diagnosisLabel) return false
      const gStartMs = new Date(g.startedAt).getTime()
      const gEndMs = new Date(g.endedAt).getTime()
      if (!Number.isFinite(itemMs) || !Number.isFinite(gStartMs) || !Number.isFinite(gEndMs)) return false
      return Math.abs(gStartMs - itemMs) <= INCIDENT_GROUP_WINDOW_MS || Math.abs(gEndMs - itemMs) <= INCIDENT_GROUP_WINDOW_MS
    })
    if (match) {
      match.actions.push(item)
      if (item.status === 'pending_approval' && !match.pendingAction) {
        match.pendingAction = item
        match.status = 'pending_approval'
      }
      if (new Date(item.createdAt).getTime() < new Date(match.startedAt).getTime()) {
        match.startedAt = item.createdAt
      }
      if (new Date(item.updatedAt || item.createdAt).getTime() > new Date(match.endedAt).getTime()) {
        match.endedAt = item.updatedAt || item.createdAt
        match.latestAction = item
        if (!match.pendingAction) match.status = item.status
      }
    } else {
      const category = resolveIncidentCategory(item.diagnosisLabel)
      groups.push({
        hashId: formatShortHashId(category.key, item.id),
        category,
        key: item.id,
        serviceId: item.serviceId,
        serviceName: item.serviceName,
        diagnosisLabel: item.diagnosisLabel,
        source: item.source === 'RULES' ? 'RULES' : 'MODEL',
        status: item.status,
        pendingAction: item.status === 'pending_approval' ? item : null,
        latestAction: item,
        startedAt: item.createdAt,
        endedAt: item.updatedAt || item.createdAt,
        actions: [item],
      })
    }
  }
  return groups
}

type UnifiedIncidentRow =
  | {
      kind: 'decision'
      rowKey: string
      hashId: string
      rawId: string
      category: IncidentCategoryMeta
      serviceId: string
      serviceName: string
      origin: DetectionOrigin
      diagnosis: string
      statusText: string
      statusTone: 'green' | 'amber' | 'red' | 'gray'
      statusIcon: SfIconName
      isPending: boolean
      isResolved: boolean
      timestampIso: string
      timestampMs: number
      startedAt: string
      endedAt: string
      actionsCount: number
      group: GroupedIncidentDecision
    }
  | {
      kind: 'historical'
      rowKey: string
      hashId: string
      rawId: string
      category: IncidentCategoryMeta
      serviceId: string
      serviceName: string
      origin: DetectionOrigin
      diagnosis: string
      statusText: string
      statusTone: 'green' | 'amber' | 'red' | 'gray'
      statusIcon: SfIconName
      isPending: boolean
      isResolved: boolean
      timestampIso: string
      timestampMs: number
      startedAt: string
      endedAt: string
      incident: IncidentSummary
    }

function formatDrawerTimestamp(iso: string | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('es-EC', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

function normalizeTextForCompare(value: string | null | undefined): string {
  if (!value) return ''
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .toLowerCase()
}

function sanitizeDrawerCopy(value: string): string {
  return value
    .replace(/\s*\(([^)]*)\)/g, (_, inner: string) => {
      const cleaned = inner.trim()
      return cleaned ? `, ${cleaned}` : ''
    })
    .replace(/[()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatObservedLegacyForDrawer(summary: string): string {
  const match = summary.match(
    /Observed state=(\w+),\s*RPS=([^,]+),\s*HTTP p95 ms=([^,]+),\s*HTTP 5xx ratio=(.+)/i,
  )
  if (!match) return sanitizeDrawerCopy(summary)
  const [, rawState, rawRps, rawP95, raw5xx] = match
  const rps = Number(rawRps)
  const p95 = Number(rawP95)
  const err = Number(raw5xx)
  const rpsTxt = Number.isFinite(rps) ? `${rps.toFixed(2)} req/s` : 'N/D'
  const p95Txt = Number.isFinite(p95) ? `${p95.toFixed(1)} ms` : 'N/D'
  const errTxt = Number.isFinite(err) ? `${(err * 100).toFixed(2)}%` : 'N/D'
  let cause = 'degradación operativa'
  if (rawState.toLowerCase() === 'down') cause = 'servicio sin respuesta'
  else if (Number.isFinite(err) && err >= 0.01) cause = `pico de errores HTTP 5xx con ${errTxt}`
  else if (Number.isFinite(p95) && p95 >= 500) cause = `latencia p95 elevada de ${p95Txt} sobre umbral de 500 ms`
  return `Detección automática: ${cause}. Tráfico ${rpsTxt}, latencia p95 ${p95Txt}, errores 5xx ${errTxt}.`
}

function formatTimelineEntryForDrawer(summary: string): string {
  if (summary.startsWith('Observed state=')) {
    return formatObservedLegacyForDrawer(summary)
  }
  if (summary.includes('Diagnóstico desconocido')) {
    return 'Evaluación automática de topología sin fallo en cascada desde dependencias upstream; anomalía aislada en el servicio.'
  }
  if (summary.includes('Servicio observado UP; incidente marcado RESUELTO')) {
    return 'Recuperación automática verificada por telemetría: servicio saludable e incidente resuelto.'
  }
  return sanitizeDrawerCopy(summary)
}

interface DrawerTimelineRow {
  key: string
  label: string
  detail: string | null
  detailSegments?: Array<string | { key: string; bold: string }>
  timestampIso: string
  tone: 'green' | 'amber' | 'red' | 'accent' | 'gray'
  count: number
}

function buildHistoricalDrawerTimeline(entries: IncidentTimelineEntry[]): DrawerTimelineRow[] {
  const compacted: Array<{
    kind: IncidentTimelineEntry['kind']
    at: string
    summary: string
    count: number
  }> = []
  for (const entry of entries) {
    const formatted = formatTimelineEntryForDrawer(entry.summary)
    const prev = compacted[compacted.length - 1]
    if (prev && prev.kind === entry.kind && prev.summary === formatted) {
      prev.count += 1
      prev.at = entry.at
    } else {
      compacted.push({ kind: entry.kind, at: entry.at, summary: formatted, count: 1 })
    }
  }
  return compacted.map((item, index) => {
    let label = 'Observación'
    let tone: DrawerTimelineRow['tone'] = 'accent'
    if (item.kind === 'STATE_CHANGE') {
      label = 'Cambio de estado'
      tone = item.summary.toLowerCase().includes('resuelto') ? 'green' : 'amber'
    } else if (item.kind === 'DIAGNOSIS') {
      label = 'Diagnóstico'
      tone = 'red'
    }
    return {
      key: `hist-tl-${item.at}-${index}`,
      label,
      detail: item.summary,
      timestampIso: item.at,
      tone,
      count: item.count,
    }
  })
}

const INCIDENTS_SEEN_KEY = 'healops.incidents.lastSeenAtMs'

export function IncidentsPage() {
  const { session, csrfToken } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const approverName = useMemo(() => {
    const full = [profile.firstNames.trim(), profile.lastNames.trim()].filter(Boolean).join(' ')
    return full || getDisplayFirstName(profile, session?.username)
  }, [profile, session?.username])
  const isAdmin = isAdminOrDev(session?.role)
  const { refreshMs, pollingPaused } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [onnxState, setOnnxState] = useState<LiveModelInferenceResponse | null>(null)
  const [decidingId, setDecidingId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | IncidentCategoryKey>('ALL')
  const [originFilter, setOriginFilter] = useState<'ALL' | DetectionOrigin>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [sortColumn, setSortColumn] = useState<SortColumn>('time')
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc')
  const [nowTickMs, setNowTickMs] = useState(() => Date.now())
  const [drawerRowKey, setDrawerRowKey] = useState<string | null>(null)
  const [drawerFallbackRow, setDrawerFallbackRow] = useState<UnifiedIncidentRow | null>(null)
  const [drawerDetail, setDrawerDetail] = useState<IncidentDetail | null>(null)
  const [drawerDetailLoading, setDrawerDetailLoading] = useState(false)
  const [drawerDetailError, setDrawerDetailError] = useState(false)
  const [approveGroup, setApproveGroup] = useState<GroupedIncidentDecision | null>(null)

  const closeDrawer = useCallback(() => {
    setDrawerRowKey(null)
    setDrawerFallbackRow(null)
    setDrawerDetail(null)
    setDrawerDetailLoading(false)
    setDrawerDetailError(false)
  }, [])

  const openRowDrawer = useCallback((row: UnifiedIncidentRow) => {
    setDrawerRowKey(row.rowKey)
    setDrawerFallbackRow(row)
    setDrawerDetail(null)
    setDrawerDetailError(false)
    setDrawerDetailLoading(row.kind === 'historical')
  }, [])

  useEffect(() => {
    if (!drawerRowKey && !approveGroup) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !decidingId) {
        if (approveGroup) {
          setApproveGroup(null)
        } else {
          closeDrawer()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawerRowKey, approveGroup, decidingId, closeDrawer])

  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 30000)
    return () => window.clearInterval(id)
  }, [])

  const loadOnnxInference = useCallback(async () => {
    if (!session) return
    try {
      const res = await request<LiveModelInferenceResponse>('/api/v1/training/model/inference', {
        token: session.accessToken,
      })
      setOnnxState(res)
    } catch {
      // Keep previous ONNX state if temporarily unavailable.
    }
  }, [session])

  useEffect(() => {
    void loadOnnxInference()
    const onForceRefresh = () => { void loadOnnxInference() }
    window.addEventListener('healops:force-refresh', onForceRefresh)
    if (pollingPaused) {
      return () => window.removeEventListener('healops:force-refresh', onForceRefresh)
    }
    const intervalMs = Math.max(8000, refreshMs || 15000)
    const id = window.setInterval(() => {
      void loadOnnxInference()
    }, intervalMs)
    return () => {
      window.clearInterval(id)
      window.removeEventListener('healops:force-refresh', onForceRefresh)
    }
  }, [loadOnnxInference, refreshMs, pollingPaused])

  const handleOnnxDecision = async (decisionId: string, action: 'approve' | 'reject') => {
    if (!session || !isAdmin || decidingId) return
    setDecidingId(decisionId)
    try {
      await request<OnnxDecisionItem>(`/api/v1/training/model/decisions/${decisionId}/${action}`, {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
        body: { actorName: approverName },
      })
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `onnx-dec-${Date.now()}`,
            tone: action === 'approve' ? 'green' : 'amber',
            icon: action === 'approve' ? 'checkmarkCircle' : 'exclamation',
            title: action === 'approve' ? 'Remediación aprobada' : 'Remediación rechazada',
            detail: action === 'approve' ? 'Registrado en auditoría' : 'Sin cambios en el servicio',
          },
        }),
      )
      await loadOnnxInference()
    } finally {
      setDecidingId(null)
    }
  }

  const load = useCallback(async () => {
    return getIncidents(session!.accessToken, 0, undefined, 100)
  }, [session])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = Date.now()
      try {
        window.localStorage.setItem(INCIDENTS_SEEN_KEY, String(now))
      } catch {
        // ignore storage errors
      }
      window.dispatchEvent(new CustomEvent('healops:incidents-seen', { detail: now }))
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [onnxState?.decisions?.length, resource.data?.items.length])

  const unifiedRows = useMemo<UnifiedIncidentRow[]>(() => {
    const modelActive = Boolean(onnxState?.modelActive)
    const groupedDecisions = groupIncidentDecisions(onnxState?.decisions ?? [])
    const decisionRows: UnifiedIncidentRow[] = groupedDecisions.map((grp) => {
      const timestampIso = grp.endedAt || grp.startedAt
      const parsedMs = Date.parse(timestampIso)
      const isPending = Boolean(grp.pendingAction)
      const isResolved = grp.status === 'auto_executed' || grp.status === 'approved_executed'
      return {
        kind: 'decision',
        rowKey: `dec-${grp.key}`,
        hashId: grp.hashId,
        rawId: grp.key,
        category: grp.category,
        serviceId: grp.serviceId,
        serviceName: formatServiceShort(grp.serviceName),
        origin: grp.source === 'RULES' ? 'RULES' : 'MODEL',
        diagnosis: formatOnnxLabel(grp.diagnosisLabel),
        statusText: decisionStatusLabel(grp.status),
        statusTone: decisionStatusTone(grp.status),
        statusIcon: decisionStatusIcon(grp.status),
        isPending,
        isResolved,
        timestampIso,
        timestampMs: Number.isFinite(parsedMs) ? parsedMs : 0,
        startedAt: grp.startedAt,
        endedAt: grp.endedAt,
        actionsCount: grp.actions.length,
        group: grp,
      }
    })

    const supervisedItems = (resource.data?.items ?? []).filter(
      (item) => !INTERNAL_CONTROL_PLANE_IDS.has(item.serviceId),
    )
    const historicalRows: UnifiedIncidentRow[] = supervisedItems.map((item) => {
      const category = inferIncidentCategoryFromTitle(item.title)
      const timestampIso = item.lastObservedAt || item.firstObservedAt
      const parsedMs = Date.parse(timestampIso)
      const isPending = isHistoricalPending(item.status)
      return {
        kind: 'historical',
        rowKey: `hist-${item.id}`,
        hashId: formatShortHashId(category.key, item.id),
        rawId: item.id,
        category,
        serviceId: item.serviceId,
        serviceName: formatServiceShort(item.serviceId),
        origin: inferIncidentOrigin(item.title, item.correlationId, modelActive),
        diagnosis: item.title,
        statusText: statusLabel(item.status),
        statusTone: statusTone(item.status),
        statusIcon: statusIcon(item.status),
        isPending,
        isResolved: item.status === 'RESUELTO',
        timestampIso,
        timestampMs: Number.isFinite(parsedMs) ? parsedMs : 0,
        startedAt: item.firstObservedAt,
        endedAt: item.lastObservedAt,
        incident: item,
      }
    })

    return [...decisionRows, ...historicalRows].sort((a, b) => b.timestampMs - a.timestampMs)
  }, [onnxState, resource.data])

  const activeDrawerRow = useMemo(() => {
    if (!drawerRowKey) return null
    return unifiedRows.find((row) => row.rowKey === drawerRowKey) ?? drawerFallbackRow
  }, [drawerRowKey, unifiedRows, drawerFallbackRow])

  const drawerHistoricalIncidentId =
    activeDrawerRow?.kind === 'historical' ? activeDrawerRow.incident.id : null

  useEffect(() => {
    if (!drawerHistoricalIncidentId || !session) {
      setDrawerDetail(null)
      setDrawerDetailLoading(false)
      setDrawerDetailError(false)
      return
    }
    let cancelled = false
    setDrawerDetailLoading(true)
    setDrawerDetailError(false)
    getIncident(session.accessToken, drawerHistoricalIncidentId)
      .then((detail) => {
        if (!cancelled) {
          setDrawerDetail(detail)
          setDrawerDetailLoading(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDrawerDetail(null)
          setDrawerDetailError(true)
          setDrawerDetailLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [drawerHistoricalIncidentId, session])

  const statusCounts = useMemo(() => {
    let pending = 0
    let resolved = 0
    for (const row of unifiedRows) {
      if (row.isPending) pending += 1
      if (row.isResolved) resolved += 1
    }
    return { all: unifiedRows.length, pending, resolved }
  }, [unifiedRows])

  const statusFilteredRows = useMemo(() => {
    if (statusFilter === 'PENDING') return unifiedRows.filter((r) => r.isPending)
    if (statusFilter === 'RESOLVED') return unifiedRows.filter((r) => r.isResolved)
    return unifiedRows
  }, [unifiedRows, statusFilter])

  const categoryFilterOptions = useMemo<Array<IosSelectOption<'ALL' | IncidentCategoryKey>>>(() => {
    const counts: Record<IncidentCategoryKey, number> = {
      LAT: 0,
      DIS: 0,
      ERR: 0,
      REC: 0,
      BDD: 0,
      GRP: 0,
      SEG: 0,
      PRV: 0,
    }
    for (const row of statusFilteredRows) counts[row.category.key] += 1
    return [
      { value: 'ALL', label: 'Todos los tipos' },
      ...CATEGORY_LIST
        .filter((c) => counts[c.key] > 0 || categoryFilter === c.key)
        .map((c) => ({
          value: c.key,
          label: `${c.label} (${counts[c.key]})`,
        })),
    ]
  }, [statusFilteredRows, categoryFilter])

  const originFilterOptions = useMemo<Array<IosSelectOption<'ALL' | DetectionOrigin>>>(
    () => [
      { value: 'ALL', label: 'Todos los orígenes' },
      { value: 'MODEL', label: 'Por modelo' },
      { value: 'RULES', label: 'Por reglas' },
      { value: 'MANUAL', label: 'Manual' },
    ],
    [],
  )

  const filteredRows = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase()
    return statusFilteredRows.filter((row) => {
      if (categoryFilter !== 'ALL' && row.category.key !== categoryFilter) return false
      if (originFilter !== 'ALL' && row.origin !== originFilter) return false
      if (!needle) return true
      const originLabel = originMeta(row.origin).label.toLowerCase()
      const haystack = [
        row.hashId,
        row.rawId,
        row.serviceName,
        row.serviceId,
        row.diagnosis,
        row.category.label,
        row.category.key,
        originLabel,
        row.origin,
        row.statusText,
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(needle)
    })
  }, [statusFilteredRows, categoryFilter, originFilter, searchQuery])

  const sortedRows = useMemo(() => {
    const factor = sortDirection === 'asc' ? 1 : -1
    return [...filteredRows].sort((a, b) => {
      let cmp = 0
      switch (sortColumn) {
        case 'category':
          cmp = a.category.label.localeCompare(b.category.label, 'es', { sensitivity: 'base' })
          break
        case 'service':
          cmp = a.serviceName.localeCompare(b.serviceName, 'es', { sensitivity: 'base' })
          break
        case 'origin':
          cmp = originMeta(a.origin).label.localeCompare(originMeta(b.origin).label, 'es', { sensitivity: 'base' })
          break
        case 'status':
          cmp = a.statusText.localeCompare(b.statusText, 'es', { sensitivity: 'base' })
          break
        case 'time':
          cmp = a.timestampMs - b.timestampMs
          break
      }
      if (cmp !== 0) return cmp * factor
      return b.timestampMs - a.timestampMs
    })
  }, [filteredRows, sortColumn, sortDirection])

  const activePopoverFilterCount =
    (categoryFilter !== 'ALL' ? 1 : 0) + (originFilter !== 'ALL' ? 1 : 0)

  const hasAnyActiveFilter =
    Boolean(searchQuery.trim()) || statusFilter !== 'ALL' || activePopoverFilterCount > 0

  const pagination = usePagination(sortedRows.length)
  const pagedRows = pagination.slice(sortedRows)

  const handleSort = (column: SortColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortColumn(column)
      setSortDirection(column === 'time' ? 'desc' : 'asc')
    }
    pagination.resetPage()
  }

  const getAriaSort = (column: SortColumn): 'ascending' | 'descending' | 'none' => {
    if (sortColumn !== column) return 'none'
    return sortDirection === 'asc' ? 'ascending' : 'descending'
  }

  const resetPopoverFilters = () => {
    setCategoryFilter('ALL')
    setOriginFilter('ALL')
    pagination.resetPage()
  }

  const resetAllFilters = () => {
    setSearchQuery('')
    setStatusFilter('ALL')
    setCategoryFilter('ALL')
    setOriginFilter('ALL')
    pagination.resetPage()
  }

  return (
    <div className="page-stack page-top-rhythm incidents-page">
      <h2 className="sr-only">Incidentes</h2>

      {initialSkeleton ? (
        <IncidentsSkeleton label="Cargando incidentes…" />
      ) : (
        <ResourceMessage
          state={resource}
          onRetry={resource.reload}
          loadingFallback={<IncidentsSkeleton label="Cargando incidentes…" />}
        >
          {() => (
            <>
              <div className="incidents-stack section-fade-in">
                {unifiedRows.length === 0 ? (
                  onnxState === null ? (
                    <section className="incidents-empty-card" aria-label="Cargando incidentes">
                      <span className="incidents-empty-icon" aria-hidden="true">
                        <SfIcon name="refresh" size={18} className="is-spinning" />
                      </span>
                      <h3 className="incidents-empty-title">Cargando actividad de incidentes…</h3>
                      <p className="incidents-empty-subtitle">
                        Consultando evaluaciones recientes, aprobaciones y registro histórico.
                      </p>
                    </section>
                  ) : (
                    <section className="incidents-empty-card" aria-label="Sin incidentes registrados">
                      <span className="incidents-empty-icon" aria-hidden="true">
                        <SfIcon name="shieldCheck" size={20} />
                      </span>
                      <h3 className="incidents-empty-title">Todo bajo control</h3>
                      <p className="incidents-empty-subtitle">
                        No hay incidentes ni acciones pendientes de confirmación humana en este momento.
                      </p>
                    </section>
                  )
                ) : (
                  <section className="incidents-stack" aria-label="Actividad y aprobaciones">
                    <div className="crud-toolbar settings-glass-toolbar incidents-toolbar">
                      <div className="incidents-toolbar-left">
                        <span className="crud-search-wrap incidents-search-wrap">
                          <SfIcon name="search" size={14} className="navbar-app-icon" />
                          <input
                            className="glass-input"
                            type="search"
                            aria-label="Buscar incidentes"
                            placeholder="Buscar por ID, servicio o diagnóstico..."
                            value={searchQuery}
                            onChange={(event) => {
                              setSearchQuery(event.target.value)
                              pagination.resetPage()
                            }}
                          />
                        </span>

                        <FilterPopover
                          activeCount={activePopoverFilterCount}
                          onReset={resetPopoverFilters}
                          ariaLabel="Filtros de incidentes"
                        >
                          <div className="filter-popover-field">
                            <label>Tipo</label>
                            <IosSelect
                              ariaLabel="Filtrar por tipo de incidente"
                              fullWidth
                              value={categoryFilter}
                              options={categoryFilterOptions}
                              onChange={(next) => {
                                setCategoryFilter(next)
                                pagination.resetPage()
                              }}
                            />
                          </div>
                          <div className="filter-popover-field">
                            <label>Origen</label>
                            <IosSelect
                              ariaLabel="Filtrar por origen de detección"
                              fullWidth
                              value={originFilter}
                              options={originFilterOptions}
                              onChange={(next) => {
                                setOriginFilter(next)
                                pagination.resetPage()
                              }}
                            />
                          </div>
                        </FilterPopover>
                      </div>

                      <div className="incidents-toolbar-actions">
                        <div
                          className="incidents-segmented"
                          role="tablist"
                          aria-label="Filtrar por estado"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={statusFilter === 'ALL'}
                            className={`incidents-segment-btn${statusFilter === 'ALL' ? ' is-active' : ''}`}
                            onClick={() => {
                              setStatusFilter('ALL')
                              pagination.resetPage()
                            }}
                          >
                            <span>Todos</span>
                            <span className="incidents-segment-count">{statusCounts.all}</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={statusFilter === 'PENDING'}
                            className={`incidents-segment-btn${statusFilter === 'PENDING' ? ' is-active' : ''}`}
                            onClick={() => {
                              setStatusFilter('PENDING')
                              pagination.resetPage()
                            }}
                          >
                            <span>Pendientes</span>
                            <span className="incidents-segment-count">{statusCounts.pending}</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={statusFilter === 'RESOLVED'}
                            className={`incidents-segment-btn${statusFilter === 'RESOLVED' ? ' is-active' : ''}`}
                            onClick={() => {
                              setStatusFilter('RESOLVED')
                              pagination.resetPage()
                            }}
                          >
                            <span>Resueltos</span>
                            <span className="incidents-segment-count">{statusCounts.resolved}</span>
                          </button>
                        </div>
                      </div>
                    </div>

                    {pagedRows.length === 0 ? (
                      <div className="incidents-empty-card" role="status">
                        <span className="incidents-empty-icon" aria-hidden="true">
                          <SfIcon name="search" size={18} />
                        </span>
                        <h3 className="incidents-empty-title">Sin coincidencias</h3>
                        <p className="incidents-empty-subtitle">
                          No hay incidentes que coincidan con la búsqueda o los filtros activos.
                        </p>
                        {hasAnyActiveFilter && (
                          <button
                            type="button"
                            className="incidents-empty-reset-btn"
                            onClick={resetAllFilters}
                          >
                            Limpiar filtros
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="settings-clean-table-wrap incidents-table-wrap">
                          <table className="crud-table settings-clean-table incidents-table" aria-label="Incidentes">
                            <thead>
                              <tr>
                                <th>ID</th>
                                <th aria-sort={getAriaSort('category')}>
                                  <button
                                    type="button"
                                    className={`incidents-sort-btn${sortColumn === 'category' ? ' is-active' : ''}`}
                                    onClick={() => handleSort('category')}
                                  >
                                    <span>Tipo</span>
                                    <SortIndicator active={sortColumn === 'category'} direction={sortDirection} />
                                  </button>
                                </th>
                                <th aria-sort={getAriaSort('service')}>
                                  <button
                                    type="button"
                                    className={`incidents-sort-btn${sortColumn === 'service' ? ' is-active' : ''}`}
                                    onClick={() => handleSort('service')}
                                  >
                                    <span>Servicio</span>
                                    <SortIndicator active={sortColumn === 'service'} direction={sortDirection} />
                                  </button>
                                </th>
                                <th aria-sort={getAriaSort('origin')}>
                                  <button
                                    type="button"
                                    className={`incidents-sort-btn${sortColumn === 'origin' ? ' is-active' : ''}`}
                                    onClick={() => handleSort('origin')}
                                  >
                                    <span>Origen</span>
                                    <SortIndicator active={sortColumn === 'origin'} direction={sortDirection} />
                                  </button>
                                </th>
                                <th>Diagnóstico</th>
                                <th aria-sort={getAriaSort('status')}>
                                  <button
                                    type="button"
                                    className={`incidents-sort-btn${sortColumn === 'status' ? ' is-active' : ''}`}
                                    onClick={() => handleSort('status')}
                                  >
                                    <span>Estado</span>
                                    <SortIndicator active={sortColumn === 'status'} direction={sortDirection} />
                                  </button>
                                </th>
                                <th aria-sort={getAriaSort('time')}>
                                  <button
                                    type="button"
                                    className={`incidents-sort-btn${sortColumn === 'time' ? ' is-active' : ''}`}
                                    onClick={() => handleSort('time')}
                                  >
                                    <span>Tiempo</span>
                                    <SortIndicator active={sortColumn === 'time'} direction={sortDirection} />
                                  </button>
                                </th>
                                <th>Resolución</th>
                                <th className="is-actions-col">Acciones</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pagedRows.map((row) => {
                                const originInfo = originMeta(row.origin)

                                return (
                                  <tr key={row.rowKey}>
                                    <td>
                                      <code className="incidents-id-code" title={row.rawId}>
                                        {row.hashId}
                                      </code>
                                    </td>
                                    <td>
                                      <span className="incidents-meta-inline">
                                        <SfIcon name={row.category.icon} size={13} />
                                        <span>{row.category.label}</span>
                                      </span>
                                    </td>
                                    <td>
                                      <span className="incidents-service-name">{row.serviceName}</span>
                                    </td>
                                    <td>
                                      <span className="incidents-meta-inline is-muted">
                                        <SfIcon name={originInfo.icon} size={13} />
                                        <span>{originInfo.label}</span>
                                      </span>
                                    </td>
                                    <td className="incidents-diagnosis-cell">{row.diagnosis}</td>
                                    <td>
                                      <div className="incidents-status-stack">
                                        <span className={`incidents-status-pill tone-${row.statusTone}`}>
                                          <SfIcon name={row.statusIcon} size={13} className="incidents-status-icon" />
                                          <span>{row.statusText}</span>
                                        </span>
                                        {row.kind === 'decision' && row.actionsCount > 1 && (
                                          <span className="incidents-actions-sub">
                                            {row.actionsCount} acciones
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td
                                      className="incidents-time-cell"
                                      title={row.timestampIso ? new Date(row.timestampIso).toLocaleString('es-EC') : undefined}
                                    >
                                      {formatRelativeTime(row.timestampIso, nowTickMs)}
                                    </td>
                                    <td className="incidents-time-cell">
                                      {formatResolutionDuration(row.startedAt, row.endedAt, row.isPending)}
                                    </td>
                                    <td>
                                      <div className="incidents-actions-cell">
                                        {row.kind === 'decision' ? (() => {
                                          const grp = row.group
                                          const pendingAction = grp.pendingAction
                                          const isDeciding = Boolean(pendingAction && decidingId === pendingAction.id)
                                          return (
                                            <>
                                              {pendingAction && (
                                                <button
                                                  type="button"
                                                  className="incidents-approve-btn"
                                                  aria-label={`Aprobar acción en ${grp.serviceName}`}
                                                  aria-busy={isDeciding || undefined}
                                                  title={isAdmin ? 'Aprobar y ejecutar' : 'Solo administradores pueden aprobar'}
                                                  disabled={!isAdmin || isDeciding}
                                                  onClick={() => setApproveGroup(grp)}
                                                >
                                                  {isDeciding ? 'Aprobando…' : 'Aprobar'}
                                                </button>
                                              )}
                                              <button
                                                type="button"
                                                className="incident-eye-btn"
                                                aria-label={`Ver detalle del incidente ${grp.hashId}`}
                                                title="Ver detalle"
                                                onClick={() => openRowDrawer(row)}
                                              >
                                                <SfIcon name="eye" size={14} />
                                              </button>
                                            </>
                                          )
                                        })() : (
                                          <button
                                            type="button"
                                            className="incident-eye-btn"
                                            aria-label={`Ver detalle del incidente ${row.hashId}`}
                                            title="Ver detalle"
                                            onClick={() => openRowDrawer(row)}
                                          >
                                            <SfIcon name="eye" size={14} />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                )
                              })}
                            </tbody>
                          </table>
                        </div>

                        <PaginationBar
                          pagination={pagination}
                          ariaLabel="Paginación de incidentes"
                        />
                      </>
                    )}
                  </section>
                )}
              </div>

              {approveGroup && approveGroup.pendingAction && (() => {
                const item = approveGroup.pendingAction
                const plan = actionPlanDetails(item)
                const isBusy = decidingId === item.id
                const actionSummary = (item.proposedAction || plan.title).trim()
                return (
                  <div
                    className="incident-approve-backdrop"
                    role="presentation"
                    onClick={() => { if (!decidingId) setApproveGroup(null) }}
                  >
                    <div
                      className="incident-approve-card"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="incident-approve-title"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="incident-approve-meta">
                        <span>{item.serviceName}</span>
                        <span className="incident-approve-sep" aria-hidden="true">/</span>
                        <span>{approveGroup.category.label}</span>
                        <span className="incident-approve-sep" aria-hidden="true">/</span>
                        <span>{Math.round(item.confidence * 100)}%</span>
                      </div>

                      <h3 id="incident-approve-title" className="incident-approve-title">
                        ¿Aprobar remediación en {item.serviceName}?
                      </h3>

                      <p className="incident-approve-body">
                        Se aplicará: <strong>{actionSummary}</strong> y quedará registrado en auditoría.
                      </p>

                      {isAdmin && (
                        <div className="incident-approve-actions">
                          <button
                            type="button"
                            className="incident-approve-btn is-reject"
                            disabled={isBusy}
                            onClick={async () => {
                              await handleOnnxDecision(item.id, 'reject')
                              setApproveGroup(null)
                            }}
                          >
                            Rechazar
                          </button>
                          <button
                            type="button"
                            className="incident-approve-btn is-confirm"
                            disabled={isBusy}
                            onClick={async () => {
                              await handleOnnxDecision(item.id, 'approve')
                              setApproveGroup(null)
                            }}
                          >
                            {isBusy ? 'Aprobando…' : 'Aprobar'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })()}

              {activeDrawerRow && (() => {
                const originInfo = originMeta(activeDrawerRow.origin)
                const pendingAction =
                  activeDrawerRow.kind === 'decision' ? activeDrawerRow.group.pendingAction : null
                const isPendingBusy = Boolean(pendingAction && decidingId === pendingAction.id)

                const resolvedServices = (() => {
                  if (activeDrawerRow.kind === 'historical' && drawerDetail?.affectedServices?.length) {
                    const names: string[] = []
                    const seen = new Set<string>()
                    for (const svcId of drawerDetail.affectedServices) {
                      const label = formatServiceShort(svcId)
                      const key = label.toLowerCase()
                      if (!seen.has(key)) {
                        seen.add(key)
                        names.push(label)
                      }
                    }
                    if (names.length > 0) return names
                  }
                  return [activeDrawerRow.serviceName]
                })()

                const rawTimeline: DrawerTimelineRow[] = (() => {
                  if (activeDrawerRow.kind === 'decision') {
                    return activeDrawerRow.group.actions.map((act) => {
                      const tone = decisionStatusTone(act.status)
                      return {
                        key: `dec-tl-${act.id}`,
                        label: decisionStatusLabel(act.status),
                        detail: sanitizeDrawerCopy(act.summary),
                        detailSegments: renderDecisionDetail(act, approverName),
                        timestampIso: act.updatedAt || act.createdAt,
                        tone,
                        count: 1,
                      }
                    })
                  }
                  if (drawerDetail && drawerDetail.timeline.length > 0) {
                    return buildHistoricalDrawerTimeline(drawerDetail.timeline)
                  }
                  const fallbackEntries: DrawerTimelineRow[] = [
                    {
                      key: `hist-fb-start-${activeDrawerRow.rawId}`,
                      label: 'Detección inicial',
                      detail: sanitizeDrawerCopy(activeDrawerRow.diagnosis),
                      timestampIso: activeDrawerRow.startedAt,
                      tone: activeDrawerRow.statusTone === 'green' ? 'accent' : activeDrawerRow.statusTone,
                      count: 1,
                    },
                  ]
                  if (
                    activeDrawerRow.endedAt
                    && activeDrawerRow.endedAt !== activeDrawerRow.startedAt
                  ) {
                    fallbackEntries.push({
                      key: `hist-fb-end-${activeDrawerRow.rawId}`,
                      label: activeDrawerRow.isResolved ? 'Incidente resuelto' : 'Última actualización',
                      detail: activeDrawerRow.isResolved
                        ? 'Servicio verificado y marcado como resuelto.'
                        : `Estado actual: ${activeDrawerRow.statusText}.`,
                      timestampIso: activeDrawerRow.endedAt,
                      tone: activeDrawerRow.statusTone,
                      count: 1,
                    })
                  }
                  return fallbackEntries
                })()

                const rawDiagnosisText = (() => {
                  if (activeDrawerRow.kind === 'decision') {
                    const latest = activeDrawerRow.group.latestAction
                    const justification = latest.justification?.trim()
                    if (justification) return sanitizeDrawerCopy(justification)
                    const proposed = latest.proposedAction?.trim()
                    if (proposed) return sanitizeDrawerCopy(proposed)
                    return sanitizeDrawerCopy(actionPlanDetails(latest).title)
                  }
                  if (drawerDetail?.probableCause?.trim()) {
                    return sanitizeDrawerCopy(drawerDetail.probableCause)
                  }
                  if (activeDrawerRow.incident.severity === 'CRITICAL') {
                    return 'Interrupción o degradación crítica registrada por el monitor de telemetría.'
                  }
                  return 'Anomalía operativa registrada por las reglas de observabilidad.'
                })()

                const firstTimelineText = rawTimeline[0]?.detail ?? ''
                const diagnosisMatchesFirstTimeline =
                  Boolean(rawDiagnosisText)
                  && normalizeTextForCompare(rawDiagnosisText) === normalizeTextForCompare(firstTimelineText)

                const timelineItems: DrawerTimelineRow[] = rawTimeline.map((entry, idx) => {
                  if (idx === 0 && diagnosisMatchesFirstTimeline) {
                    return { ...entry, detail: null, detailSegments: undefined }
                  }
                  return entry
                })

                const confidencePercent = (() => {
                  if (activeDrawerRow.kind === 'decision') {
                    const c = activeDrawerRow.group.latestAction.confidence
                    return Number.isFinite(c) && c > 0 ? Math.round(c * 100) : null
                  }
                  if (drawerDetail && drawerDetail.confidence !== null && Number.isFinite(drawerDetail.confidence)) {
                    return Math.round(drawerDetail.confidence * 100)
                  }
                  return null
                })()

                const resolutionDuration = formatResolutionDuration(
                  activeDrawerRow.startedAt,
                  activeDrawerRow.endedAt,
                  activeDrawerRow.isPending,
                )

                return (
                  <div
                    className="incident-drawer-backdrop"
                    role="presentation"
                    onClick={() => {
                      if (!decidingId) closeDrawer()
                    }}
                  >
                    <aside
                      className="incident-drawer-panel"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="incident-drawer-title"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {/* Section 1 — Compact Header */}
                      <header className="incident-drawer-header">
                        <div className="incident-drawer-header-top">
                          <span className={`incidents-status-pill tone-${activeDrawerRow.statusTone}`}>
                            <SfIcon
                              name={activeDrawerRow.statusIcon}
                              size={13}
                              className="incidents-status-icon"
                            />
                            <span>{activeDrawerRow.statusText}</span>
                          </span>
                          <button
                            type="button"
                            className="incident-drawer-close"
                            aria-label="Cerrar detalle"
                            onClick={() => {
                              if (!decidingId) closeDrawer()
                            }}
                          >
                            <svg
                              width="12"
                              height="12"
                              viewBox="0 0 12 12"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              aria-hidden="true"
                            >
                              <path d="M2.5 2.5 9.5 9.5" />
                              <path d="M9.5 2.5 2.5 9.5" />
                            </svg>
                          </button>
                        </div>

                        <h3 id="incident-drawer-title" className="incident-drawer-title">
                          {sanitizeDrawerCopy(activeDrawerRow.diagnosis)}
                        </h3>

                        <div className="incident-drawer-meta">
                          <span className="incident-drawer-meta-item">
                            <SfIcon name={originInfo.icon} size={12} />
                            <span>{originInfo.label}</span>
                          </span>
                          <code className="incident-drawer-id" title={activeDrawerRow.rawId}>
                            {activeDrawerRow.hashId}
                          </code>
                          <span className="incident-drawer-meta-item is-time">
                            <span>Detectado</span>
                            <time dateTime={activeDrawerRow.startedAt}>
                              {formatDrawerTimestamp(activeDrawerRow.startedAt)}
                            </time>
                          </span>
                          {activeDrawerRow.isResolved && (
                            <span className="incident-drawer-meta-item is-time">
                              <span>Resuelto</span>
                              <time dateTime={activeDrawerRow.endedAt}>
                                {formatDrawerTimestamp(activeDrawerRow.endedAt)}
                              </time>
                            </span>
                          )}
                        </div>
                      </header>

                      <div className="incident-drawer-body">
                        {drawerDetailLoading ? (
                          <div className="incident-drawer-skeleton" role="status" aria-label="Cargando detalle del incidente">
                            <div className="incident-drawer-section">
                              <span className="incident-drawer-skeleton-line is-label" />
                              <span className="incident-drawer-skeleton-line is-wide" />
                              <span className="incident-drawer-skeleton-line is-medium" />
                            </div>
                            <div className="incident-drawer-section">
                              <span className="incident-drawer-skeleton-line is-label" />
                              <span className="incident-drawer-skeleton-line is-wide" />
                              <span className="incident-drawer-skeleton-line is-wide" />
                              <span className="incident-drawer-skeleton-line is-medium" />
                            </div>
                          </div>
                        ) : (
                          <>
                            {/* Section 2 — Diagnosis & Affected Service */}
                            <section className="incident-drawer-section" aria-label="Diagnóstico y servicio afectado">
                              <h4 className="incident-drawer-section-title">Diagnóstico</h4>

                              <dl className="incident-drawer-kv">
                                <div className="incident-drawer-kv-row">
                                  <dt>{resolvedServices.length > 1 ? 'Servicios' : 'Servicio'}</dt>
                                  <dd className="is-strong">{resolvedServices.join(', ')}</dd>
                                </div>
                                <div className="incident-drawer-kv-row">
                                  <dt>Tipo</dt>
                                  <dd>
                                    <span className="incident-drawer-inline-val">
                                      <SfIcon name={activeDrawerRow.category.icon} size={13} />
                                      <span>{activeDrawerRow.category.label}</span>
                                    </span>
                                  </dd>
                                </div>
                                {confidencePercent !== null && (
                                  <div className="incident-drawer-kv-row">
                                    <dt>Confianza</dt>
                                    <dd className="is-tabular">{confidencePercent}%</dd>
                                  </div>
                                )}
                                {!activeDrawerRow.isPending && resolutionDuration !== '—' && (
                                  <div className="incident-drawer-kv-row">
                                    <dt>Resolución</dt>
                                    <dd className="is-tabular">{resolutionDuration}</dd>
                                  </div>
                                )}
                              </dl>

                              {rawDiagnosisText && (
                                <p className="incident-drawer-diagnosis">{rawDiagnosisText}</p>
                              )}

                              {drawerDetailError && (
                                <p className="incident-drawer-fallback-note">
                                  Mostrando resumen local por indisponibilidad temporal del detalle completo.
                                </p>
                              )}

                              {pendingAction && isAdmin && (
                                <div className="incident-drawer-approval">
                                  <div className="incident-drawer-approval-copy">
                                    <span className="incident-drawer-approval-label">Acción propuesta</span>
                                    <p className="incident-drawer-approval-text">
                                      {sanitizeDrawerCopy(
                                        pendingAction.proposedAction || actionPlanDetails(pendingAction).title,
                                      )}
                                    </p>
                                  </div>
                                  <div className="incident-drawer-approval-actions">
                                    <button
                                      type="button"
                                      className="incident-approve-btn is-reject"
                                      disabled={isPendingBusy}
                                      onClick={() => void handleOnnxDecision(pendingAction.id, 'reject')}
                                    >
                                      Rechazar
                                    </button>
                                    <button
                                      type="button"
                                      className="incident-approve-btn is-confirm"
                                      disabled={isPendingBusy}
                                      onClick={() => void handleOnnxDecision(pendingAction.id, 'approve')}
                                    >
                                      {isPendingBusy ? 'Aprobando…' : 'Aprobar'}
                                    </button>
                                  </div>
                                </div>
                              )}
                            </section>

                            {/* Section 3 — Compact Vertical Timeline */}
                            <section className="incident-drawer-section" aria-label="Cronología del incidente">
                              <div className="incident-drawer-section-head">
                                <h4 className="incident-drawer-section-title">Cronología</h4>
                                <span className="incident-drawer-count">{timelineItems.length}</span>
                              </div>

                              {timelineItems.length === 0 ? (
                                <p className="incident-drawer-empty">
                                  Sin eventos registrados para este incidente.
                                </p>
                              ) : (
                                <ol className="incident-drawer-timeline">
                                  {timelineItems.map((entry) => (
                                    <li key={entry.key} className="incident-drawer-timeline-item">
                                      <span
                                        className={`incident-drawer-timeline-node tone-${entry.tone}`}
                                        aria-hidden="true"
                                      />
                                      <div className="incident-drawer-timeline-content">
                                        <div className="incident-drawer-timeline-head">
                                          <span className="incident-drawer-timeline-label">
                                            <span>{entry.label}</span>
                                            {entry.count > 1 && (
                                              <span className="incident-drawer-timeline-repeat">
                                                ×{entry.count}
                                              </span>
                                            )}
                                          </span>
                                          <time
                                            className="incident-drawer-timeline-time"
                                            dateTime={entry.timestampIso}
                                          >
                                            {formatDrawerTimestamp(entry.timestampIso)}
                                          </time>
                                        </div>
                                        {entry.detailSegments ? (
                                          <p className="incident-drawer-timeline-detail">
                                            {entry.detailSegments.map((segment, segIdx) =>
                                              typeof segment === 'string'
                                                ? <span key={`d-${segIdx}`}>{sanitizeDrawerCopy(segment)}</span>
                                                : <strong key={segment.key}>{sanitizeDrawerCopy(segment.bold)}</strong>,
                                            )}
                                          </p>
                                        ) : entry.detail ? (
                                          <p className="incident-drawer-timeline-detail">{entry.detail}</p>
                                        ) : null}
                                      </div>
                                    </li>
                                  ))}
                                </ol>
                              )}
                            </section>
                          </>
                        )}
                      </div>
                    </aside>
                  </div>
                )
              })()}
            </>
          )}
        </ResourceMessage>
      )}
    </div>
  )
}
