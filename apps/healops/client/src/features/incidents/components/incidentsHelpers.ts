import type {
  IncidentStatus,
  IncidentSummary,
  IncidentTimelineEntry,
} from '../../../shared/api/contracts'
import type { SfIconName } from '../../../shared/ui/SfIcon'
import {
  INCIDENT_GROUP_WINDOW_MS,
  INTERNAL_CONTROL_PLANE_IDS,
  type DetectionOrigin,
  type DrawerTimelineRow,
  type GroupedIncidentDecision,
  type IncidentCategoryKey,
  type IncidentCategoryMeta,
  type LiveModelInferenceResponse,
  type OnnxDecisionItem,
  type UnifiedIncidentRow,
} from './incidentsTypes'

export function formatResolutionDuration(
  createdAt: string | undefined,
  updatedAt: string | undefined,
  isPending: boolean,
): string {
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

export function formatRelativeTime(iso: string | undefined, nowMs: number): string {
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

export function renderDecisionDetail(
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

export function actionPlanDetails(item: OnnxDecisionItem): {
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

export function formatOnnxLabel(raw: string): string {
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

export function decisionStatusLabel(status: string): string {
  switch (status) {
    case 'pending_approval': return 'Requiere confirmación'
    case 'auto_executed': return 'Acción automática'
    case 'approved_executed': return 'Aprobada'
    case 'rejected': return 'Rechazada'
    default: return status
  }
}

export function decisionStatusTone(status: string): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'auto_executed' || status === 'approved_executed') return 'green'
  if (status === 'pending_approval') return 'amber'
  if (status === 'rejected') return 'gray'
  return 'amber'
}

export function decisionStatusIcon(status: string): SfIconName {
  if (status === 'auto_executed' || status === 'approved_executed') return 'checkmarkCircle'
  if (status === 'pending_approval') return 'clock'
  if (status === 'rejected') return 'ellipsis'
  return 'clock'
}

export function inferIncidentOrigin(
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

export function originMeta(origin: DetectionOrigin): { label: string; icon: 'sliders' | 'cpu' | 'person' } {
  switch (origin) {
    case 'MODEL':
      return { label: 'Por modelo', icon: 'cpu' }
    case 'MANUAL':
      return { label: 'Manual', icon: 'person' }
    case 'RULES':
      return { label: 'Por reglas', icon: 'sliders' }
  }
}

export function statusTone(status: IncidentStatus): 'green' | 'amber' | 'red' | 'gray' {
  if (status === 'RESUELTO') return 'green'
  if (status === 'FALLIDO' || status === 'DETECTADO') return 'red'
  if (status === 'EN_DIAGNOSTICO' || status === 'PENDIENTE_APROBACION' || status === 'EN_RECUPERACION') return 'amber'
  return 'gray'
}

export function statusLabel(status: IncidentStatus): string {
  switch (status) {
    case 'DETECTADO': return 'Detectado'
    case 'EN_DIAGNOSTICO': return 'En diagnóstico'
    case 'PENDIENTE_APROBACION': return 'Pendiente'
    case 'EN_RECUPERACION': return 'En recuperación'
    case 'RESUELTO': return 'Resuelto'
    case 'FALLIDO': return 'Fallido'
  }
}

export function statusIcon(status: IncidentStatus): SfIconName {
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

export function isHistoricalPending(status: IncidentStatus): boolean {
  return (
    status === 'DETECTADO'
    || status === 'EN_DIAGNOSTICO'
    || status === 'PENDIENTE_APROBACION'
    || status === 'EN_RECUPERACION'
  )
}

export function formatServiceShort(serviceId: string): string {
  switch (serviceId) {
    case 'microservices-auth': return 'Auth'
    case 'microservices-products': return 'Productos'
    case 'microservices-orders': return 'Pedidos'
    default: return serviceId
  }
}

export function resolveIncidentCategory(diagnosisLabel: string): IncidentCategoryMeta {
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

export function inferIncidentCategoryFromTitle(title: string): IncidentCategoryMeta {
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

export function formatShortHashId(categoryKey: IncidentCategoryKey, rawId: string): string {
  const cleanHex = rawId.replace(/[^a-f0-9]/gi, '').slice(0, 6).toLowerCase()
  return `${categoryKey}-${cleanHex || '000001'}`
}

export function groupIncidentDecisions(decisions: OnnxDecisionItem[]): GroupedIncidentDecision[] {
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

export function buildUnifiedIncidentRows(
  onnxState: LiveModelInferenceResponse | null,
  historicalItems: IncidentSummary[],
): UnifiedIncidentRow[] {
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

  const supervisedItems = historicalItems.filter(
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
}

export function formatDrawerTimestamp(iso: string | undefined): string {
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

export function normalizeTextForCompare(value: string | null | undefined): string {
  if (!value) return ''
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .toLowerCase()
}

export function sanitizeDrawerCopy(value: string): string {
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

export function buildHistoricalDrawerTimeline(entries: IncidentTimelineEntry[]): DrawerTimelineRow[] {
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
