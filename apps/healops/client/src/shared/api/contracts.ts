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

export interface WarmupEstimate {
  applicationId: string
  isWarmingUp: boolean
  elapsedSeconds: number
  estimatedTotalSeconds: number
  remainingSeconds: number
  progressPercent: number
  historicalSamples: number
  lastWarmupSeconds: number | null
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
  warmupEstimate?: WarmupEstimate | null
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

export type MetricTimeRange = '15m' | '1h' | '24h' | '7d' | '30d'

export interface ObservabilityHistoryResponse {
  range: MetricTimeRange
  requestHistory: MetricPoint[]
  latencyHistory: MetricPoint[]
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

export interface TrainingProgressEvent {
  type: 'training_progress'
  runId: string
  phaseIndex: number
  totalPhases: number
  progress: number | null
  state: 'running' | 'success' | 'error'
  title: string
  detail?: string
}

export type UserRole = 'ADMIN' | 'DESARROLLADOR' | 'OPERADOR'

export type AppModuleKey =
  | 'overview'
  | 'topology'
  | 'incidents'
  | 'logs'
  | 'audit'
  | 'lab'
  | 'model'
  | 'management'
  | 'settings'

export type OnboardingStatus = 'PENDING_WORKSPACE' | 'PENDING_PLAN' | 'ACTIVE'

export type PlanTier = 'FREE' | 'PRO'

export interface AccessTokenResponse {
  accessToken: string
  tokenType: 'Bearer'
  expiresInSeconds: 900
  userId: string
  username: string
  role: UserRole
  modulePermissions?: AppModuleKey[] | null
  workspaceId?: string | null
  workspaceName?: string | null
  workspaceSlug?: string | null
  onboardingStatus?: OnboardingStatus
  planTier?: PlanTier
  avatarUrl?: string | null
  email?: string | null
}

export interface OnboardingStateResponse {
  userId: string
  username: string
  displayName: string
  email: string
  emailVerified: boolean
  avatarUrl: string
  onboardingStatus: OnboardingStatus
  workspaceId: string | null
  workspaceName: string | null
  workspaceSlug: string | null
  planTier: PlanTier
  subscriptionStatus: 'APPROVAL_PENDING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'SUSPENDED' | 'EXPIRED'
  cancelAtPeriodEnd: boolean
  currentPeriodEnd: string | null
}

export interface PlanQuotaSummary {
  planTier: PlanTier
  maxApplications: number
  maxServices: number
  maxCustomRules: number | null
  maxLabVus: number
  chaosLabEnabled: boolean
  mlDiagnosisEnabled: boolean
  autoRemediationEnabled: boolean
  telegramEnabled: boolean
  retentionDays: number
}

export interface BillingCheckoutResponse {
  subscriptionId: string
  approvalUrl: string
  status: string
}

export interface BillingVerifyResponse {
  verified: boolean
  status: string
  planTier: PlanTier
  onboardingStatus: OnboardingStatus
  currentPeriodEnd: string | null
}

export interface OAuthProvidersResponse {
  googleEnabled: boolean
  githubEnabled: boolean
  localFallbackEnabled: boolean
}

export type SetupSectionId = 'ml' | 'google' | 'github' | 'paypal' | 'cloud'

export interface SetupSecretItem {
  key: string
  label: string
  category: 'ml' | 'google' | 'github' | 'paypal' | 'azure' | 'aws' | 'general'
  configured: boolean
  source: 'env' | 'database' | 'none'
  maskedPreview: string | null
  required: boolean
  sensitive: boolean
}

export interface SetupSectionStatus {
  id: SetupSectionId
  title: string
  configured: boolean
  activeProvider?: string | null
  secrets: SetupSecretItem[]
}

export interface SetupOverviewResponse {
  configMode: boolean
  appEnv: string
  sections: SetupSectionStatus[]
}

export interface SetupSelfTestResponse {
  section: SetupSectionId
  ok: boolean
  provider: string
  message: string
  checkedAt: string
}

export interface ActiveSession {
  id: string
  startedAt: string
  lastActiveAt: string
  expiresAt: string
  userAgent: string | null
  clientIp: string | null
  publicIp?: string | null
  isp?: string | null
  locationLabel?: string | null
  locationSource?: 'precise' | 'ip' | null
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


export type AppFeedbackType = 'Fallo de la app' | 'Sugerencia'
export type AppFeedbackStatus = 'Nuevo' | 'En revisión' | 'Resuelto'

export const FEEDBACK_SECTIONS = [
  'Inicio',
  'Topología',
  'Incidentes',
  'Ajustes y reglas',
  'Isla y apariencia',
  'Mi cuenta',
  'General',
] as const

export type FeedbackSection = (typeof FEEDBACK_SECTIONS)[number]

export const FEEDBACK_SUBTOPICS: Record<AppFeedbackType, Record<FeedbackSection, readonly string[]>> = {
  'Fallo de la app': {
    Inicio: [
      'No cargan los datos o gráficas',
      'Los números no coinciden',
      'Tarda demasiado en cargar',
      'Algo se ve desalineado',
      'Otro problema',
    ],
    Topología: [
      'No carga el mapa de servicios',
      'Un servicio muestra mal su estado',
      'Un botón de acción no responde',
      'Algo se ve cortado o superpuesto',
      'Otro problema',
    ],
    Incidentes: [
      'No cargan los incidentes',
      'No funciona aprobar o rechazar',
      'Falta información del diagnóstico',
      'La alerta no se actualiza',
      'Otro problema',
    ],
    'Ajustes y reglas': [
      'No guarda mis cambios',
      'Un filtro o tabla no responde',
      'Error al configurar app o regla',
      'Problema con Drive o el modelo',
      'Otro problema',
    ],
    'Isla y apariencia': [
      'La Isla Dinámica se corta o traba',
      'Problema con modo claro u oscuro',
      'Colores o contraste difíciles de leer',
      'Error con el menú lateral',
      'Otro problema',
    ],
    'Mi cuenta': [
      'Problema al iniciar o cerrar sesión',
      'No guarda mi foto o mis datos',
      'Error en sesiones o ubicación',
      'Otro problema',
    ],
    General: [
      'La app va lenta o se congela',
      'Un botón no hace nada',
      'Error inesperado en pantalla',
      'Otro problema',
    ],
  },
  Sugerencia: {
    Inicio: [
      'Nueva métrica o gráfica',
      'Mejorar lectura de las tarjetas',
      'Personalizar la vista',
      'Otra idea',
    ],
    Topología: [
      'Más detalle por servicio',
      'Mejorar navegación del mapa',
      'Nuevas acciones rápidas',
      'Otra idea',
    ],
    Incidentes: [
      'Mejorar el flujo de aprobación',
      'Más contexto en el diagnóstico',
      'Nuevos filtros o alertas',
      'Otra idea',
    ],
    'Ajustes y reglas': [
      'Simplificar la configuración',
      'Nuevas reglas o plantillas',
      'Mejorar conexiones e integraciones',
      'Otra idea',
    ],
    'Isla y apariencia': [
      'Nuevo control en la Isla Dinámica',
      'Mejorar diseño o animaciones',
      'Más opciones de accesibilidad',
      'Otra idea',
    ],
    'Mi cuenta': [
      'Más opciones de seguridad',
      'Mejorar gestión de perfil',
      'Otra idea',
    ],
    General: [
      'Nueva función para HealOps',
      'Hacer la app más rápida',
      'Mejorar textos o claridad',
      'Otra idea',
    ],
  },
}

export function formatFeedbackCategory(section: FeedbackSection, subtopic: string): string {
  return `${section} — ${subtopic}`
}

export function parseFeedbackCategory(raw: string): { section: string; subtopic: string | null } {
  const parts = raw.split(' — ')
  if (parts.length >= 2) {
    return { section: parts[0].trim(), subtopic: parts.slice(1).join(' — ').trim() }
  }
  return { section: raw.trim() || 'General', subtopic: null }
}

export interface AppFeedbackItem {
  id: string
  userId: string
  authorName: string
  authorUsername: string
  type: AppFeedbackType
  category: string
  message: string
  screenshot: string | null
  locationLabel: string | null
  latitude: number | null
  longitude: number | null
  route: string
  theme: 'light' | 'dark'
  accentColor: string
  viewport: string
  status: AppFeedbackStatus
  createdAt: string
}

export interface CreateAppFeedbackRequest {
  type: AppFeedbackType
  category: string
  message: string
  screenshot?: string | null
  locationLabel?: string | null
  latitude?: number | null
  longitude?: number | null
  route: string
  theme: 'light' | 'dark'
  accentColor: string
  viewport: string
}

export interface AppFeedbackListResponse {
  items: AppFeedbackItem[]
}

export type LokiLogLevel = 'info' | 'warn' | 'error' | 'debug'

export interface LokiLogEntry {
  id: string
  timestamp: string
  level: LokiLogLevel
  service: string
  message: string
  labels: Record<string, string>
  structuredJson: unknown | null
}

export interface LokiQueryResponse {
  connected: boolean
  query: string
  entries: LokiLogEntry[]
  error?: string | null
}

export interface LokiLabelsResponse {
  connected: boolean
  labels: string[]
  error?: string | null
}

export interface LokiLabelValuesResponse {
  connected: boolean
  values: string[]
  error?: string | null
}

export interface AuditLogItem {
  id: string
  actorId: string | null
  actorName?: string | null
  actorUsername: string
  actorRole: string
  action: string
  resource: string
  details: string | null
  clientIp: string | null
  locationLabel: string | null
  createdAt: string
}

export interface AuditLogListResponse {
  items: AuditLogItem[]
  actors: string[]
  actions: string[]
}

export type ManagedUserRole = 'ADMIN' | 'DESARROLLADOR' | 'OPERADOR'

export interface ManagedUserItem {
  id: string
  username: string
  displayName?: string | null
  role: ManagedUserRole
  active: boolean
  createdAt: string
  modulePermissions?: AppModuleKey[] | null
}

export interface ManagedUserListResponse {
  items: ManagedUserItem[]
}

export interface CreateManagedUserRequest {
  username: string
  password: string
  role: ManagedUserRole
}

export interface RolePermissionsItem {
  role: ManagedUserRole
  modulePermissions: AppModuleKey[]
  userCount: number
  isCustomized?: boolean
  updatedAt?: string
}

export interface RolePermissionsListResponse {
  items: RolePermissionsItem[]
}
