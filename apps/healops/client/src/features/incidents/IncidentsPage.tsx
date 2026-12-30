import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { getIncidents, request } from '../../shared/api/client'
import type { IncidentStatus } from '../../shared/api/contracts'
import { useResource } from '../../shared/api/useResource'
import { IosSelect, type IosSelectOption } from '../../shared/ui/IosSelect'
import { EmptyState, localizeOperationalLabel, ResourceMessage } from '../../shared/ui/ResourceMessage'
import { SfIcon, type SfIconName } from '../../shared/ui/SfIcon'
import { IncidentsSkeleton, OverviewSectionSkeleton } from '../../shared/ui/Skeleton'
import { useActiveApplication } from '../applications/ActiveApplicationContext'
import { useAuth } from '../auth/AuthContext'
import { getDisplayFirstName, useUserProfile } from '../auth/useUserProfile'
import { useLiveEvents } from '../events/LiveEventsContext'

type IncidentsMainTab = 'approvals' | 'history'
type IncidentGroup = 'all' | 'active' | 'closed'
type SeverityFilter = 'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'
type OriginFilter = 'ALL' | 'RULES' | 'MODEL' | 'MANUAL'
type DetectionOrigin = 'RULES' | 'MODEL' | 'MANUAL'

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
const INCIDENTS_PER_PAGE = 6
const INTERNAL_CONTROL_PLANE_IDS = new Set(['aiops-app', 'aiops-postgres', 'aiops_db', 'prometheus'])

const ACTIVE_STATUSES: IncidentStatus[] = [
  'DETECTADO',
  'EN_DIAGNOSTICO',
  'PENDIENTE_APROBACION',
  'EN_RECUPERACION',
]

const CLOSED_STATUSES: IncidentStatus[] = ['RESUELTO', 'FALLIDO']

const ACTIVE_SUBOPTIONS: Array<IosSelectOption<'' | IncidentStatus>> = [
  { value: '', label: 'Todos los activos' },
  { value: 'DETECTADO', label: 'Detectados' },
  { value: 'EN_DIAGNOSTICO', label: 'En diagnóstico' },
  { value: 'PENDIENTE_APROBACION', label: 'Pendientes' },
  { value: 'EN_RECUPERACION', label: 'En recuperación' },
]

const CLOSED_SUBOPTIONS: Array<IosSelectOption<'' | IncidentStatus>> = [
  { value: '', label: 'Todos los cerrados' },
  { value: 'RESUELTO', label: 'Resueltos' },
  { value: 'FALLIDO', label: 'Fallidos' },
]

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

function severityTone(severity: 'INFO' | 'WARNING' | 'CRITICAL'): 'red' | 'amber' | 'gray' {
  if (severity === 'CRITICAL') return 'red'
  if (severity === 'WARNING') return 'amber'
  return 'gray'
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
      const cleanHex = item.id.replace(/[^a-f0-9]/gi, '').slice(0, 6).toLowerCase()
      groups.push({
        hashId: `${category.key}-${cleanHex || '000001'}`,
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

const INCIDENTS_SEEN_KEY = 'healops.incidents.lastSeenAtMs'

function readLastSeenMs(): number {
  try {
    const raw = window.localStorage.getItem(INCIDENTS_SEEN_KEY)
    const parsed = raw ? Number(raw) : 0
    return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now() - 10 * 60 * 1000
  } catch {
    return Date.now() - 10 * 60 * 1000
  }
}

export function IncidentsPage() {
  const { session, csrfToken } = useAuth()
  const { profile } = useUserProfile(session?.userId)
  const approverName = useMemo(() => {
    const full = [profile.firstNames.trim(), profile.lastNames.trim()].filter(Boolean).join(' ')
    return full || getDisplayFirstName(profile, session?.username)
  }, [profile, session?.username])
  const isAdmin = session?.role === 'ADMIN'
  const { refreshMs, pollingPaused } = useActiveApplication()
  const { lastEvent, connection } = useLiveEvents()
  const [mainTab, setMainTab] = useState<IncidentsMainTab>('approvals')
  const [page, setPage] = useState(1)
  const [group, setGroup] = useState<IncidentGroup>('all')
  const [subStatus, setSubStatus] = useState<'' | IncidentStatus>('')
  const [severityFilter, setSeverityFilter] = useState<SeverityFilter>('ALL')
  const [originFilter, setOriginFilter] = useState<OriginFilter>('ALL')
  const [serviceFilter, setServiceFilter] = useState<string>('ALL')
  const [sectionLoading, setSectionLoading] = useState(false)
  const [initialSkeleton, setInitialSkeleton] = useState(true)
  const [onnxState, setOnnxState] = useState<LiveModelInferenceResponse | null>(null)
  const [decidingId, setDecidingId] = useState<string | null>(null)
  const [executingStep, setExecutingStep] = useState<number>(0)
  const [completedMessage, setCompletedMessage] = useState<string | null>(null)
  const [decisionsPage, setDecisionsPage] = useState(1)
  const [decisionsPageSize, setDecisionsPageSize] = useState<string>('5')
  const [decisionCategoryFilter, setDecisionCategoryFilter] = useState<'ALL' | IncidentCategoryKey>('ALL')
  const [nowTickMs, setNowTickMs] = useState(() => Date.now())
  const [seenBeforeEnterMs, setSeenBeforeEnterMs] = useState<number>(() => readLastSeenMs())
  const [detailGroup, setDetailGroup] = useState<GroupedIncidentDecision | null>(null)
  const [approveGroup, setApproveGroup] = useState<GroupedIncidentDecision | null>(null)
  const timerRef = useRef<number | null>(null)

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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const now = Date.now()
      try {
        window.localStorage.setItem(INCIDENTS_SEEN_KEY, String(now))
      } catch {
        // ignore storage errors
      }
      setSeenBeforeEnterMs(now)
      window.dispatchEvent(new CustomEvent('healops:incidents-seen', { detail: now }))
    }, 4500)
    return () => window.clearTimeout(timer)
  }, [onnxState?.decisions?.length])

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
    const data = await getIncidents(session!.accessToken, 0, subStatus || undefined, 100)
    return data
  }, [session, subStatus])
  const refreshKey = useMemo(() => ({ lastEvent, connection }), [lastEvent, connection])
  const resource = useResource(load, refreshKey, refreshMs)

  useEffect(() => {
    const t = window.setTimeout(() => setInitialSkeleton(false), SECTION_SKELETON_MS)
    return () => {
      window.clearTimeout(t)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const triggerSectionSkeleton = () => {
    setSectionLoading(true)
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setSectionLoading(false)
      timerRef.current = null
    }, SECTION_SKELETON_MS)
  }

  const selectGroup = (next: IncidentGroup) => {
    if (next === group) return
    setGroup(next)
    setSubStatus('')
    setSeverityFilter('ALL')
    setOriginFilter('ALL')
    setServiceFilter('ALL')
    setPage(1)
    triggerSectionSkeleton()
  }

  const selectSubStatus = (next: '' | IncidentStatus) => {
    setSubStatus(next)
    setPage(1)
    triggerSectionSkeleton()
  }

  const selectSeverity = (next: SeverityFilter) => {
    setSeverityFilter(next)
    setPage(1)
  }

  const selectOrigin = (next: OriginFilter) => {
    setOriginFilter(next)
    setPage(1)
  }

  const selectService = (next: string) => {
    setServiceFilter(next)
    setPage(1)
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <h2>Incidentes</h2>
          <p>Incidentes deduplicados con su cronología y causa probable.</p>
        </div>
      </div>

      {initialSkeleton ? (
        <IncidentsSkeleton label="Cargando incidentes…" />
      ) : (
        <ResourceMessage state={resource} onRetry={resource.reload} loadingFallback={<IncidentsSkeleton label="Cargando incidentes…" />}>
          {(result) => {
            const supervisedItems = result.items.filter((i) => !INTERNAL_CONTROL_PLANE_IDS.has(i.serviceId))
            const groupFiltered = subStatus
              ? supervisedItems
              : group === 'active'
                ? supervisedItems.filter((i) => ACTIVE_STATUSES.includes(i.status))
                : group === 'closed'
                  ? supervisedItems.filter((i) => CLOSED_STATUSES.includes(i.status))
                  : supervisedItems

            const serviceCounts = new Map<string, number>()
            for (const item of groupFiltered) {
              serviceCounts.set(item.serviceId, (serviceCounts.get(item.serviceId) ?? 0) + 1)
            }
            const serviceList = Array.from(serviceCounts.entries()).sort((a, b) => b[1] - a[1])

            const serviceFiltered = serviceFilter === 'ALL'
              ? groupFiltered
              : groupFiltered.filter((i) => i.serviceId === serviceFilter)

            const criticalCount = serviceFiltered.filter((i) => i.severity === 'CRITICAL').length
            const warningCount = serviceFiltered.filter((i) => i.severity === 'WARNING').length
            const infoCount = serviceFiltered.filter((i) => i.severity === 'INFO').length

            const severityFiltered = severityFilter === 'ALL'
              ? serviceFiltered
              : serviceFiltered.filter((i) => i.severity === severityFilter)

            const modelActive = Boolean(onnxState?.modelActive)
            const onnxDecisions = (onnxState?.decisions ?? []).filter((d) => {
              if (serviceFilter !== 'ALL' && d.serviceId !== serviceFilter) return false
              if (severityFilter === 'CRITICAL' && d.severity !== 'CRITICAL') return false
              if (severityFilter === 'WARNING' && d.severity !== 'WARNING') return false
              if (severityFilter === 'INFO') return false
              return true
            })
            const rulesCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId, modelActive) === 'RULES').length
            const modelCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId, modelActive) === 'MODEL').length + onnxDecisions.length
            const manualCount = severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId, modelActive) === 'MANUAL').length

            const visibleItems = originFilter === 'ALL'
              ? severityFiltered
              : severityFiltered.filter((i) => inferIncidentOrigin(i.title, i.correlationId, modelActive) === originFilter)

            const originOptions: Array<IosSelectOption<OriginFilter>> = [
              { value: 'ALL', label: `Origen: Todos (${severityFiltered.length + onnxDecisions.length})` },
              { value: 'RULES', label: `Por reglas (${rulesCount})` },
              { value: 'MODEL', label: `Por modelo (${modelCount})` },
              { value: 'MANUAL', label: `Manual (${manualCount})` },
            ]

            const serviceOptions = [
              { value: 'ALL', label: `Todos (${groupFiltered.length})` },
              ...serviceList.map(([svcId, count]) => ({
                value: svcId,
                label: `${formatServiceShort(svcId)} (${count})`,
              })),
            ]

            const severityOptions = [
              {
                value: 'ALL' as SeverityFilter,
                label: `Todos (${serviceFiltered.length})`,
                leading: <i className="traffic-dot tone-accent" aria-hidden="true" />,
              },
              ...(criticalCount > 0 || severityFilter === 'CRITICAL'
                ? [{
                    value: 'CRITICAL' as const,
                    label: `Críticos (${criticalCount})`,
                    leading: <i className="traffic-dot tone-red" aria-hidden="true" />,
                  }]
                : []),
              ...(warningCount > 0 || severityFilter === 'WARNING'
                ? [{
                    value: 'WARNING' as const,
                    label: `Advertencias (${warningCount})`,
                    leading: <i className="traffic-dot tone-amber" aria-hidden="true" />,
                  }]
                : []),
              ...(infoCount > 0 || severityFilter === 'INFO'
                ? [{
                    value: 'INFO' as const,
                    label: `Info (${infoCount})`,
                    leading: <i className="traffic-dot tone-gray" aria-hidden="true" />,
                  }]
                : []),
            ]

            const totalPages = Math.max(1, Math.ceil(visibleItems.length / INCIDENTS_PER_PAGE))
            const safePage = Math.min(page, totalPages)
            const startIdx = (safePage - 1) * INCIDENTS_PER_PAGE
            const pagedItems = visibleItems.slice(startIdx, startIdx + INCIDENTS_PER_PAGE)

            const groupedDecisions = groupIncidentDecisions(onnxState?.decisions ?? [])

            return (
              <>
                <div className="overview-toolbar">
                  <div className="ios-segmented-control" role="tablist" aria-label="Secciones de incidentes">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mainTab === 'approvals'}
                      className={`ios-segment${mainTab === 'approvals' ? ' is-active' : ''}`}
                      onClick={() => setMainTab('approvals')}
                    >
                      Aprobación humana ({groupedDecisions.length})
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mainTab === 'history'}
                      className={`ios-segment${mainTab === 'history' ? ' is-active' : ''}`}
                      onClick={() => setMainTab('history')}
                    >
                      Histórico ({supervisedItems.length})
                    </button>
                  </div>
                </div>

                {mainTab === 'approvals' && (
                  <div className="incident-approvals-stack section-fade-in">

                    {onnxState === null ? (
                      <section className="card incident-empty-state" aria-label="Cargando aprobaciones">
                        <span className="incident-empty-orb" aria-hidden="true">
                          <SfIcon name="refresh" size={18} className="is-spinning" />
                        </span>
                        <strong>Cargando decisiones del modelo…</strong>
                        <p>Consultando evaluaciones recientes y acciones pendientes de confirmación.</p>
                      </section>
                    ) : groupedDecisions.length === 0 ? (
                      <section className="card incident-empty-state" aria-label="Sin acciones pendientes">
                        <span className="incident-empty-orb" aria-hidden="true">
                          <SfIcon name="shieldCheck" size={20} />
                        </span>
                        <strong>Todo bajo control</strong>
                        <p>No hay incidentes ni acciones pendientes de confirmación humana en este momento.</p>
                      </section>
                    ) : null}

                    {groupedDecisions.length > 0 && (() => {
                      const categoryCounts: Record<IncidentCategoryKey, number> = {
                        LAT: 0,
                        DIS: 0,
                        ERR: 0,
                        REC: 0,
                        BDD: 0,
                        GRP: 0,
                        SEG: 0,
                        PRV: 0,
                      }
                      for (const g of groupedDecisions) categoryCounts[g.category.key] += 1
                      const categoryFilterOptions: Array<IosSelectOption<'ALL' | IncidentCategoryKey>> = [
                        { value: 'ALL', label: `Todos los tipos (${groupedDecisions.length})` },
                        ...([
                          { key: 'LAT' as const, label: 'Latencia' },
                          { key: 'DIS' as const, label: 'Disponibilidad' },
                          { key: 'ERR' as const, label: 'Errores 5xx' },
                          { key: 'REC' as const, label: 'Recursos' },
                          { key: 'BDD' as const, label: 'Base de datos' },
                          { key: 'GRP' as const, label: 'Cascada gRPC' },
                          { key: 'SEG' as const, label: 'Tráfico anómalo' },
                          { key: 'PRV' as const, label: 'Preventivo' },
                        ]
                          .filter((c) => categoryCounts[c.key] > 0 || decisionCategoryFilter === c.key)
                          .map((c) => ({
                            value: c.key,
                            label: `${c.label} (${categoryCounts[c.key]})`,
                          }))),
                      ]
                      const filteredGroups = decisionCategoryFilter === 'ALL'
                        ? groupedDecisions
                        : groupedDecisions.filter((g) => g.category.key === decisionCategoryFilter)
                      const pageSizeNum = Math.max(1, Number(decisionsPageSize) || 5)
                      const totalPages = Math.max(1, Math.ceil(filteredGroups.length / pageSizeNum))
                      const safePage = Math.min(decisionsPage, totalPages)
                      const pagedGroups = filteredGroups.slice(
                        (safePage - 1) * pageSizeNum,
                        safePage * pageSizeNum,
                      )
                      const pageSizeOptions: Array<IosSelectOption<string>> = [
                        { value: '5', label: '5 por página' },
                        { value: '10', label: '10 por página' },
                        { value: '20', label: '20 por página' },
                        { value: '50', label: '50 por página' },
                      ]
                      return (
                        <section className="incident-recent-section" aria-label="Actividad y aprobaciones">
                          <div className="incident-recent-header">
                            <div className="incident-onnx-title">
                              <span className="health-icon-badge" aria-hidden="true"><SfIcon name="clock" size={15} /></span>
                              <div>
                                <h3>Actividad y aprobaciones</h3>
                                <p>Incidentes categorizados y agrupados con historial de acciones.</p>
                              </div>
                            </div>
                            <div className="incident-recent-controls">
                              <IosSelect
                                ariaLabel="Filtrar por tipo de incidente"
                                icon="sliders"
                                value={decisionCategoryFilter}
                                options={categoryFilterOptions}
                                onChange={(next) => {
                                  setDecisionCategoryFilter(next)
                                  setDecisionsPage(1)
                                }}
                              />
                              <IosSelect
                                ariaLabel="Registros por página"
                                value={decisionsPageSize}
                                options={pageSizeOptions}
                                onChange={(next) => {
                                  setDecisionsPageSize(next)
                                  setDecisionsPage(1)
                                }}
                              />
                            </div>
                          </div>

                          <div className="incident-recent-table-wrap">
                            <table className="incident-recent-table">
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
                                  <th>Acciones</th>
                                </tr>
                              </thead>
                              <tbody>
                                {pagedGroups.map((grp) => {
                                  const targetAction = grp.pendingAction ?? grp.latestAction
                                  const isPending = Boolean(grp.pendingAction)
                                  const isApproved = grp.status === 'approved_executed' || grp.status === 'auto_executed'
                                  const isLocked = !isPending || !isAdmin || decidingId === targetAction.id
                                  const tsMs = grp.endedAt ? new Date(grp.endedAt).getTime() : 0
                                  const isFresh = Number.isFinite(tsMs) && tsMs > seenBeforeEnterMs
                                  const rowClass = isPending
                                    ? 'incident-row-pending'
                                    : isFresh
                                      ? 'incident-row-new'
                                      : undefined
                                  return (
                                    <tr key={grp.key} className={rowClass}>
                                      <td>
                                        <code className="incident-hash-pill">{grp.hashId}</code>
                                      </td>
                                      <td>
                                        <span className="pill-badge">
                                          <SfIcon name={grp.category.icon} size={11} />
                                          <span>{grp.category.label}</span>
                                        </span>
                                      </td>
                                      <td><strong>{grp.serviceName}</strong></td>
                                      <td>
                                        <span className="pill-badge">
                                          <SfIcon name={grp.source === 'RULES' ? 'sliders' : 'cpu'} size={11} />
                                          <span>{grp.source === 'RULES' ? 'Por reglas' : 'Por modelo'}</span>
                                        </span>
                                      </td>
                                      <td>{formatOnnxLabel(grp.diagnosisLabel)}</td>
                                      <td>
                                        <div className="incident-status-group">
                                          <span className="status-traffic-pill setup-decision-pill">
                                            <span className={`traffic-dot tone-${decisionStatusTone(grp.status)}`} aria-hidden="true" />
                                            <span>{decisionStatusLabel(grp.status)}</span>
                                          </span>
                                          {grp.actions.length > 1 && (
                                            <span className="incident-actions-count">{grp.actions.length} acciones</span>
                                          )}
                                        </div>
                                      </td>
                                      <td
                                        className="incident-recent-time"
                                        title={grp.endedAt ? new Date(grp.endedAt).toLocaleString('es-EC') : undefined}
                                      >
                                        {formatRelativeTime(grp.endedAt, nowTickMs)}
                                      </td>
                                      <td className="incident-recent-time">
                                        {formatResolutionDuration(grp.startedAt, grp.endedAt, isPending)}
                                      </td>
                                      <td>
                                        <div className="incident-actions-cell">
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
                                        </div>
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>

                          <nav className="incident-pagination-bar" aria-label="Paginación de aprobaciones">
                            <span className="incident-pagination-meta">
                              Página {safePage} de {totalPages}
                            </span>
                            <div className="incident-pagination-actions">
                              <button
                                type="button"
                                className="button button-secondary"
                                disabled={safePage <= 1}
                                onClick={() => setDecisionsPage((p) => Math.max(1, p - 1))}
                              >
                                Anterior
                              </button>
                              <button
                                type="button"
                                className="button button-secondary"
                                disabled={safePage >= totalPages}
                                onClick={() => setDecisionsPage((p) => Math.min(totalPages, p + 1))}
                              >
                                Siguiente
                              </button>
                            </div>
                          </nav>
                        </section>
                      )
                    })()}
                  </div>
                )}

                {mainTab === 'history' && (
                  <>
                <div className="overview-toolbar">
                  <div className="overview-inline-status">
                    <div className="ios-segmented-control" role="tablist" aria-label="Estado de incidentes">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={group === 'all'}
                        className={`ios-segment${group === 'all' ? ' is-active' : ''}`}
                        onClick={() => selectGroup('all')}
                      >
                        Todos
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={group === 'active'}
                        className={`ios-segment${group === 'active' ? ' is-active' : ''}`}
                        onClick={() => selectGroup('active')}
                      >
                        Activos
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={group === 'closed'}
                        className={`ios-segment${group === 'closed' ? ' is-active' : ''}`}
                        onClick={() => selectGroup('closed')}
                      >
                        Cerrados
                      </button>
                    </div>

                    {group !== 'all' && (
                      <IosSelect
                        ariaLabel="Subfiltro de estado"
                        icon="sliders"
                        value={subStatus}
                        options={group === 'active' ? ACTIVE_SUBOPTIONS : CLOSED_SUBOPTIONS}
                        onChange={selectSubStatus}
                      />
                    )}
                  </div>

                  <div className="overview-inline-status">
                    {serviceList.length > 0 && (
                      <IosSelect
                        ariaLabel="Filtrar por servicio"
                        icon="server"
                        value={serviceFilter}
                        options={serviceOptions}
                        onChange={(nextSvc) => {
                          selectService(nextSvc)
                          selectSeverity('ALL')
                        }}
                      />
                    )}
                    <IosSelect
                      ariaLabel="Filtrar por origen"
                      icon="cpu"
                      value={originFilter}
                      options={originOptions}
                      onChange={selectOrigin}
                    />
                    <IosSelect
                      ariaLabel="Filtrar por severidad"
                      value={severityFilter}
                      options={severityOptions}
                      onChange={selectSeverity}
                    />
                  </div>
                </div>

                <div className="metric-grid" aria-label="Resumen por origen de detección">
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'RULES' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'RULES' ? 'ALL' : 'RULES')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="sliders" size={15} /></span>
                      <p>Por reglas</p>
                    </div>
                    <strong className="health-value"><span>{rulesCount}</span></strong>
                  </button>
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'MODEL' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'MODEL' ? 'ALL' : 'MODEL')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="cpu" size={15} /></span>
                      <p>Por modelo</p>
                    </div>
                    <strong className="health-value"><span>{modelCount}</span></strong>
                  </button>
                  <button
                    type="button"
                    className={`metric-card health-card health-tone-accent incident-origin-kpi${originFilter === 'MANUAL' ? ' is-selected' : ''}`}
                    onClick={() => selectOrigin(originFilter === 'MANUAL' ? 'ALL' : 'MANUAL')}
                  >
                    <div className="health-card-top">
                      <span className="health-icon-badge" aria-hidden="true"><SfIcon name="person" size={15} /></span>
                      <p>Manual</p>
                    </div>
                    <strong className="health-value"><span>{manualCount}</span></strong>
                  </button>
                </div>

                {sectionLoading ? (
                  <OverviewSectionSkeleton cards={3} charts={0} label="Cargando incidentes…" />
                ) : (
                  <div key={`${group}-${subStatus}-${severityFilter}-${originFilter}-${serviceFilter}-${safePage}`} className="section-fade-in">
                    {pagedItems.length === 0 ? (
                      <EmptyState>No hay incidentes para este filtro.</EmptyState>
                    ) : (
                      <>
                        <ul className="incident-list">
                          {pagedItems.map((incident) => {
                            const origin = inferIncidentOrigin(incident.title, incident.correlationId, modelActive)
                            const originInfo = originMeta(origin)
                            return (
                            <li
                              key={incident.id}
                              className={`incident-card health-tone-${incident.severity === 'CRITICAL' ? 'red' : incident.severity === 'WARNING' ? 'amber' : 'accent'}`}
                            >
                              <div className="incident-topline">
                                <span className={`status-traffic-pill service-node-pill tone-${severityTone(incident.severity)}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{localizeOperationalLabel(incident.severity)}</span>
                                </span>
                                <span className="pill-badge">
                                  <SfIcon name={originInfo.icon} size={11} />
                                  <span>{originInfo.label}</span>
                                </span>
                                <span className={`status-traffic-pill service-node-pill tone-${statusTone(incident.status)}`}>
                                  <i className="traffic-dot" aria-hidden="true" />
                                  <span>{statusLabel(incident.status)}</span>
                                </span>
                              </div>
                              <h3><Link to={`/incidents/${incident.id}`}>{incident.title}</Link></h3>
                              <p>
                                {incident.status === 'RESUELTO'
                                  ? 'Detectado y cerrado al recuperarse la telemetría del servicio.'
                                  : incident.severity === 'CRITICAL'
                                    ? 'Detectado por pérdida de respuesta en el monitoreo.'
                                    : 'Detectado por degradación de latencia y tasa de errores.'}
                              </p>
                              <div className="incident-meta-row">
                                <span><SfIcon name="server" size={13} className="service-metric-icon" /> <strong>{formatServiceShort(incident.serviceId)}</strong></span>
                                <span><SfIcon name="clock" size={13} className="service-metric-icon" /> {new Date(incident.firstObservedAt).toLocaleString()}</span>
                                <span className="correlation-label"><SfIcon name="sliders" size={13} className="service-metric-icon" /> <code>{incident.correlationId}</code></span>
                              </div>
                            </li>
                            )
                          })}
                        </ul>

                        <div className="pagination">
                          <span>
                            Mostrando {startIdx + 1}–{Math.min(startIdx + INCIDENTS_PER_PAGE, visibleItems.length)} de {visibleItems.length} incidentes, página {safePage} de {totalPages}
                          </span>
                          <div>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={safePage <= 1}
                              onClick={() => setPage((value) => Math.max(1, value - 1))}
                            >
                              Anterior
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={safePage >= totalPages}
                              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                            >
                              Siguiente
                            </button>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
                  </>
                )}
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
            )
          }}
        </ResourceMessage>
      )}
    </div>
  )
}
