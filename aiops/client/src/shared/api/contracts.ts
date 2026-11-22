export type ObservationState = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'

export type IncidentStatus =
  | 'DETECTADO'
  | 'EN_DIAGNOSTICO'
  | 'PENDIENTE_APROBACION'
  | 'EN_RECUPERACION'
  | 'RESUELTO'
  | 'FALLIDO'

export interface MetricPoint {
  timestamp: string
  value: number
}

export interface ObservabilityOverview {
  collectionStatus: ObservationState
  observedAt: string | null
  metricsAgeSeconds: number | null
  requestsPerSecond: number | null
  http5xxRate: number | null
  httpP50Milliseconds: number | null
  httpP95Milliseconds: number | null
  httpP99Milliseconds: number | null
  activeIncidentCount: number | null
  resolvedIncidentCount24h: number | null
  recoveryCount24h: number | null
  recoveryDataStatus: 'AVAILABLE' | 'UNKNOWN' | 'NOT_IMPLEMENTED'
  processCpuUsageRatio: number | null
  systemMemoryUsageRatio: number | null
  jvmHeapUsageRatio: number | null
  requestHistory: MetricPoint[]
  errorHistory: MetricPoint[]
  latencyHistory: MetricPoint[]
  latencyP50History: MetricPoint[]
  latencyP99History: MetricPoint[]
}

export interface ServiceNode {
  id: string
  name: string
  kind: 'APPLICATION' | 'SERVICE' | 'DATABASE'
  state: ObservationState
  observedAt: string | null
  requestsPerSecond: number | null
  httpP50Milliseconds: number | null
  httpP95Milliseconds: number | null
  httpP99Milliseconds: number | null
  http5xxRate: number | null
  processCpuUsageRatio: number | null
  systemMemoryUsageRatio: number | null
  jvmHeapUsageRatio: number | null
}

export interface ServiceEdge {
  source: string
  target: string
  relation: 'CALLS' | 'PERSISTS_TO' | 'SCRAPES'
}

export interface ServiceTopology {
  observedAt: string | null
  nodes: ServiceNode[]
  edges: ServiceEdge[]
}

export interface Page<T> {
  items: T[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

export interface IncidentSummary {
  id: string
  correlationId: string
  serviceId: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  status: IncidentStatus
  title: string
  firstObservedAt: string
  lastObservedAt: string
}

export type IncidentPage = Page<IncidentSummary>

export interface IncidentTimelineEntry {
  at: string
  kind: 'OBSERVATION' | 'STATE_CHANGE' | 'DIAGNOSIS'
  summary: string
}

export interface IncidentDetail extends IncidentSummary {
  probableCause: string | null
  confidence: number | null
  affectedServices: string[]
  timeline: IncidentTimelineEntry[]
}

export interface ModelMetadata {
  id: string
  task: 'DIAGNOSIS' | 'PREDICTION'
  version: string | null
  status: 'NOT_CONFIGURED' | 'INVALID' | 'DEVELOPMENT_ONLY' | 'VALIDATED'
  eligibleForDecision: boolean
  checksum: string | null
}

export interface ModelList {
  items: ModelMetadata[]
}

export interface PredictionResponse {
  status: 'AVAILABLE' | 'UNKNOWN' | 'DEGRADED'
  horizonSeconds: 60
  probability: number | null
  eligibleForDecision: boolean
  observedAt: string | null
}

export interface Notification {
  id: string
  incidentId: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  title: string
  occurredAt: string
  read: boolean
  status: IncidentStatus
}

export interface NotificationPage extends Page<Notification> {
  unreadCount: number
}

export interface EventTicket {
  ticket: string
  expiresInSeconds: 30
  webSocketPath: '/api/v1/events/incidents'
  subprotocol: 'aiops.events.v1'
}

export interface IncidentStatusEvent {
  type: 'incident.status.v1'
  schemaVersion: 1
  incidentId: string
  correlationId: string
  occurredAt: string
  payload: { status: IncidentStatus }
}

export interface AccessTokenResponse {
  accessToken: string
  tokenType: 'Bearer'
  expiresInSeconds: 900
  userId: string
  username: string
  role: 'ADMIN' | 'OPERADOR'
}

export interface CsrfTokenResponse {
  token: string
  headerName: 'X-CSRF-TOKEN'
}

export interface ApiProblem {
  status: number
  code: string
  correlationId: string
}
