import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents, request } from '../../shared/api/client'
import type { IncidentStatus, IncidentSummary } from '../../shared/api/contracts'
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
  if (status === 'pending_approval') return 'red'
  if (status === 'rejected') return 'gray'
  return 'amber'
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
      isPending: boolean
      isResolved: boolean
      timestampIso: string
      timestampMs: number
      startedAt: string
      endedAt: string
      incident: IncidentSummary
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
  const [executingStep, setExecutingStep] = useState<number>(0)
  const [completedMessage, setCompletedMessage] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | IncidentCategoryKey>('ALL')
  const [originFilter, setOriginFilter] = useState<'ALL' | DetectionOrigin>('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [nowTickMs, setNowTickMs] = useState(() => Date.now())
  const [detailGroup, setDetailGroup] = useState<GroupedIncidentDecision | null>(null)
  const [approveGroup, setApproveGroup] = useState<GroupedIncidentDecision | null>(null)

  useEffect(() => {
    if (!detailGroup && !approveGroup) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !decidingId) {
        setDetailGroup(null)
        setApproveGroup(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [detailGroup, approveGroup, decidingId])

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
    setCompletedMessage(null)
    setExecutingStep(action === 'approve' ? 1 : 0)
    try {
      if (action === 'approve') {
        await new Promise((resolve) => window.setTimeout(resolve, 520))
        setExecutingStep(2)
      }
      const updated = await request<OnnxDecisionItem>(`/api/v1/training/model/decisions/${decisionId}/${action}`, {
        method: 'POST',
        token: session.accessToken,
        csrf: csrfToken,
        body: { actorName: approverName },
      })
      if (action === 'approve') {
        setExecutingStep(3)
        await new Promise((resolve) => window.setTimeout(resolve, 650))
        setExecutingStep(4)
        setCompletedMessage(updated.summary)
        await new Promise((resolve) => window.setTimeout(resolve, 2200))
      }
      window.dispatchEvent(
        new CustomEvent('healops:island', {
          detail: {
            id: `onnx-dec-${Date.now()}`,
            tone: action === 'approve' ? 'green' : 'amber',
            icon: action === 'approve' ? 'checkmarkCircle' : 'exclamation',
            title: action === 'approve' ? 'Acción crítica aprobada' : 'Acción crítica rechazada',
            detail: action === 'approve' ? 'Recuperación iniciada con confirmación humana' : 'Sin cambios en el servicio',
          },
        }),
      )
      await loadOnnxInference()
    } finally {
      setExecutingStep(0)
      setCompletedMessage(null)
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

  const activePopoverFilterCount =
    (categoryFilter !== 'ALL' ? 1 : 0) + (originFilter !== 'ALL' ? 1 : 0)

  const hasAnyActiveFilter =
    Boolean(searchQuery.trim()) || statusFilter !== 'ALL' || activePopoverFilterCount > 0

  const pagination = usePagination(filteredRows.length)
  const pagedRows = pagination.slice(filteredRows)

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
                                <th>Tipo</th>
                                <th>Servicio</th>
                                <th>Origen</th>
                                <th>Diagnóstico</th>
                                <th>Estado</th>
                                <th>Tiempo</th>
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
                                          <span className="incidents-status-dot" aria-hidden="true" />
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
                                          const targetAction = grp.pendingAction ?? grp.latestAction
                                          const isPending = Boolean(grp.pendingAction)
                                          const isApproved = grp.status === 'approved_executed' || grp.status === 'auto_executed'
                                          const isLocked = !isPending || !isAdmin || decidingId === targetAction.id
                                          return (
                                            <>
                                              <button
                                                type="button"
                                                className="incident-eye-btn"
                                                aria-label={`Ver detalle del incidente ${grp.hashId}`}
                                                title="Ver detalle"
                                                onClick={() => setDetailGroup(grp)}
                                              >
                                                <SfIcon name="eye" size={14} />
                                              </button>
                                              <button
                                                type="button"
                                                role="switch"
                                                aria-checked={isApproved}
                                                aria-label={isPending ? `Aprobar acción en ${grp.serviceName}` : `Acción ${decisionStatusLabel(grp.status)}`}
                                                title={isPending ? 'Aprobar y ejecutar' : 'Irreversible'}
                                                disabled={isLocked}
                                                className={`ios-approve-switch${isApproved ? ' is-on' : ''}${!isPending ? ' is-locked' : ''}`}
                                                onClick={() => setApproveGroup(grp)}
                                              >
                                                <span className="ios-approve-thumb" aria-hidden="true">
                                                  {!isPending && <SfIcon name="lock" size={10} />}
                                                </span>
                                              </button>
                                            </>
                                          )
                                        })() : (
                                          <Link
                                            to={`/incidents/${row.incident.id}`}
                                            className="incident-eye-btn"
                                            aria-label={`Ver detalle del incidente ${row.hashId}`}
                                            title="Ver detalle"
                                          >
                                            <SfIcon name="eye" size={14} />
                                          </Link>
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
                const isExecuting = decidingId === item.id && executingStep > 0
                return (
                  <div
                    className="incident-modal-backdrop"
                    role="presentation"
                    onClick={() => { if (!decidingId) setApproveGroup(null) }}
                  >
                    <div
                      className="incident-modal-card"
                      role="dialog"
                      aria-modal="true"
                      aria-label={`Confirmar aprobación ${approveGroup.hashId}`}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="incident-modal-head">
                        <div className="incident-modal-title-row">
                          <code className="incident-hash-pill">{approveGroup.hashId}</code>
                          <h3>{item.serviceName}</h3>
                          <span className="pill-badge">
                            <SfIcon name={approveGroup.category.icon} size={11} />
                            <span>{approveGroup.category.label}</span>
                          </span>
                          <span className="pill-badge">{Math.round(item.confidence * 100)}%</span>
                        </div>
                        <button
                          type="button"
                          className="topo-edge-popover-close"
                          aria-label="Cerrar"
                          disabled={Boolean(decidingId)}
                          onClick={() => setApproveGroup(null)}
                        >
                          ×
                        </button>
                      </div>

                      <p className="incident-ios-lead">{plan.title}</p>
                      <p className="incident-ios-note">{item.justification || plan.impact}</p>

                      <ol className="setup-phase-list">
                        {plan.steps.map((stepText, idx) => {
                          const stepNum = idx + 1
                          const tone = isExecuting
                            ? executingStep > stepNum
                              ? 'green'
                              : executingStep === stepNum
                                ? 'amber'
                                : 'gray'
                            : 'gray'
                          return (
                            <li key={idx} className="setup-phase-row incident-ios-step-row">
                              <span className={`traffic-dot tone-${tone}`} aria-hidden="true" />
                              <span className="setup-phase-name">{stepText}</span>
                              <span className="setup-phase-step">{stepNum}/{plan.steps.length}</span>
                            </li>
                          )
                        })}
                      </ol>

                      {isAdmin && (
                        <div className="incident-ios-actions">
                          <button
                            type="button"
                            className="button button-primary setup-primary-btn"
                            disabled={decidingId === item.id}
                            onClick={async () => {
                              await handleOnnxDecision(item.id, 'approve')
                              setApproveGroup(null)
                            }}
                          >
                            <SfIcon name="checkmark" size={15} />
                            <span>
                              {isExecuting
                                ? executingStep > plan.steps.length
                                  ? 'Completado'
                                  : `Ejecutando paso ${executingStep} de ${plan.steps.length}…`
                                : 'Aprobar y ejecutar'}
                            </span>
                          </button>
                          {isExecuting && completedMessage && (
                            <small className="setup-decision-summary">{completedMessage}</small>
                          )}
                          <button
                            type="button"
                            className="setup-text-btn"
                            disabled={decidingId === item.id}
                            onClick={async () => {
                              await handleOnnxDecision(item.id, 'reject')
                              setApproveGroup(null)
                            }}
                          >
                            Rechazar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })()}

              {detailGroup && (
                <div
                  className="incident-modal-backdrop"
                  role="presentation"
                  onClick={() => setDetailGroup(null)}
                >
                  <div
                    className="incident-modal-card"
                    role="dialog"
                    aria-modal="true"
                    aria-label={`Detalle del incidente ${detailGroup.hashId}`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="incident-modal-head">
                      <div className="incident-modal-title-row">
                        <code className="incident-hash-pill">{detailGroup.hashId}</code>
                        <h3>{detailGroup.serviceName}</h3>
                        <span className="status-traffic-pill setup-decision-pill">
                          <span className={`traffic-dot tone-${decisionStatusTone(detailGroup.status)}`} aria-hidden="true" />
                          <span>{decisionStatusLabel(detailGroup.status)}</span>
                        </span>
                      </div>
                      <button
                        type="button"
                        className="topo-edge-popover-close"
                        aria-label="Cerrar"
                        onClick={() => setDetailGroup(null)}
                      >
                        ×
                      </button>
                    </div>
                    <div className="incident-modal-meta">
                      <span>{detailGroup.category.label}</span>
                      <span>{formatOnnxLabel(detailGroup.diagnosisLabel)}</span>
                      <span>Resolución {formatResolutionDuration(detailGroup.startedAt, detailGroup.endedAt, Boolean(detailGroup.pendingAction))}</span>
                      <span>{detailGroup.actions.length} {detailGroup.actions.length === 1 ? 'acción' : 'acciones'}</span>
                    </div>
                    <ul className="incident-modal-timeline">
                      {detailGroup.actions.map((act) => (
                        <li key={act.id} className="incident-modal-step">
                          <span
                            className={`incident-timeline-node tone-${decisionStatusTone(act.status)}`}
                            aria-hidden="true"
                          />
                          <div className="incident-modal-step-card">
                            <div className="incident-modal-step-top">
                              <span className="status-traffic-pill setup-decision-pill">
                                <span className={`traffic-dot tone-${decisionStatusTone(act.status)}`} aria-hidden="true" />
                                <span>{decisionStatusLabel(act.status)}</span>
                              </span>
                              <span className="pill-badge">
                                <SfIcon name={act.source === 'RULES' ? 'sliders' : 'cpu'} size={11} />
                                <span>{act.source === 'RULES' ? 'Por reglas' : 'Por modelo'}</span>
                              </span>
                              <time title={act.updatedAt || act.createdAt ? new Date(act.updatedAt || act.createdAt).toLocaleString('es-EC') : undefined}>
                                {formatRelativeTime(act.updatedAt || act.createdAt, nowTickMs)}
                              </time>
                            </div>
                            <p className="incident-modal-step-body">
                              {renderDecisionDetail(act, approverName).map((segment, segIdx) =>
                                typeof segment === 'string'
                                  ? <span key={`m-${segIdx}`}>{segment}</span>
                                  : <strong key={segment.key}>{segment.bold}</strong>,
                              )}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </>
          )}
        </ResourceMessage>
      )}
    </div>
  )
}
