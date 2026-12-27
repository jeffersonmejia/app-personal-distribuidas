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
  storageUsageRatio?: number | null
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

export type ServiceLifecycleAction = 'START' | 'STOP' | 'RESTART'

export interface ServiceActionResponse {
  serviceId: string
  action: ServiceLifecycleAction
  status: string
  message: string
}

export interface ServiceRuntimeInfo {
  serviceId: string
  runtime: string
  framework: string
  port: number | null
  detectionSource: 'live' | 'manifest'
}

export interface ServiceRuntimeInfoList {
  items: ServiceRuntimeInfo[]
}

export interface DatabaseMetricsItem {
  serviceId: string
  name: string
  schema: string
  engine: string
  port: number
  connectionsActive: number | null
  connectionsIdle: number | null
  connectionsMax: number | null
  connectionsPending: number | null
  connectionsTimeouts: number | null
  acquireAvgMs: number | null
  usageAvgMs: number | null
  connectionsHistory?: MetricPoint[]
  latencyHistory?: MetricPoint[]
}

export interface DatabaseMetricsList {
  items: DatabaseMetricsItem[]
}

export interface ServiceHistoryItem {
  serviceId: string
  requestHistory: MetricPoint[]
  latencyHistory: MetricPoint[]
}

export interface ServicesHistoryList {
  items: ServiceHistoryItem[]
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

export type RuleCategory = 'HEALTH' | 'DIAGNOSIS' | 'RISK_ASSESSMENT'

export type RuleSeverity = 'INFO' | 'WARNING' | 'CRITICAL'

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | 'UNKNOWN'

export interface RuleThresholds {
  http5xxRateThreshold: number
  latencyP95MsThreshold: number
  cpuUsageThreshold: number
  memoryUsageThreshold: number
  staleAfterSeconds: number
}

export interface RuleDefinition {
  id: string
  name: string
  category: RuleCategory
  description: string
  severity: RuleSeverity
  enabled: boolean
  conditionSummary: string
  eligibleForDecision: boolean
}

export interface RuleCatalog {
  items: RuleDefinition[]
}

export interface CreateRuleRequest {
  name: string
  category: RuleCategory
  description: string
  severity: RuleSeverity
  enabled: boolean
  conditionSummary: string
  eligibleForDecision: boolean
}

export interface MatchedRuleResult {
  ruleId: string
  ruleName: string
  category: RuleCategory
  severity: RuleSeverity
  triggered: boolean
  reason: string
  observedValue: number | null
  threshold: number | null
}

export interface RuleAssessmentResponse {
  status: 'AVAILABLE' | 'UNKNOWN' | 'DEGRADED'
  riskLevel: RiskLevel
  riskScore: number | null
  horizonSeconds: 60
  eligibleForDecision: boolean
  observedAt: string | null
  summary: string
  matchedRules: MatchedRuleResult[]
}

export interface RuleEvaluationRequest {
  applicationId?: string | null
  serviceId: string
  serviceUp: boolean | null
  requestsPerSecond: number | null
  http5xxRate: number | null
  httpP95Milliseconds: number | null
  cpuUsageRatio: number | null
  memoryUsageRatio: number | null
  dependencyFailureRatio: number | null
  upstreamDownServices?: string[]
  sampleAgeSeconds?: number | null
}

export interface RuleEvaluationResult {
  serviceId: string
  state: ObservationState
  severity: RuleSeverity
  riskLevel: RiskLevel
  riskScore: number | null
  probableCauseCode: string
  probableCause: string
  recommendedAction: string
  evaluatedAt: string
  thresholdsUsed: RuleThresholds
  matchedRules: MatchedRuleResult[]
}

export type ApplicationEnvironment = 'LOCAL' | 'DEVELOPMENT' | 'STAGING' | 'PRODUCTION'

export type SupervisedServiceKind = 'APPLICATION' | 'SERVICE' | 'DATABASE'

export interface SupervisedServiceInput {
  serviceKey: string
  displayName: string
  kind: SupervisedServiceKind
  baseUrl: string
  healthPath: string
  metricsPath: string
  dependsOn: string[]
}

export interface SupervisedServiceConfig extends SupervisedServiceInput {
  id: string
}

export interface ApplicationSecretMetadata {
  id: string
  secretKey: string
  description: string | null
  maskedPreview: string
  keyVersion: number
  createdAt: string
  updatedAt: string
}

export interface ApplicationSecretList {
  items: ApplicationSecretMetadata[]
}

export interface UpsertApplicationSecretRequest {
  value: string
  description?: string | null
}

export interface SupervisedApplicationSummary {
  id: string
  slug: string
  name: string
  description: string | null
  environment: ApplicationEnvironment
  enabled: boolean
  accentColor: string
  prometheusBaseUrl: string
  scrapeIntervalSeconds: number
  serviceCount: number
  secretCount: number
  updatedAt: string
}

export interface SupervisedApplicationList {
  items: SupervisedApplicationSummary[]
}

export interface SupervisedApplicationDetail {
  id: string
  slug: string
  name: string
  description: string | null
  environment: ApplicationEnvironment
  enabled: boolean
  accentColor: string
  prometheusBaseUrl: string
  scrapeIntervalSeconds: number
  thresholds: RuleThresholds
  services: SupervisedServiceConfig[]
  secrets: ApplicationSecretMetadata[]
  createdAt: string
  updatedAt: string
}

export interface UpsertSupervisedApplicationRequest {
  slug: string
  name: string
  description?: string | null
  environment: ApplicationEnvironment
  enabled: boolean
  accentColor?: string
  prometheusBaseUrl: string
  scrapeIntervalSeconds: number
  thresholds: RuleThresholds
  services: SupervisedServiceInput[]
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

export interface ActiveSession {
  id: string
  startedAt: string
  lastActiveAt: string
  expiresAt: string
  userAgent: string | null
  clientIp: string | null
  current: boolean
}

export interface ActiveSessionList {
  items: ActiveSession[]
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
