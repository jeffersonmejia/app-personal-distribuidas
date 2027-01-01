import { readStoredLocation } from '../security/useDeviceLocation'
import type {
  AccessTokenResponse,
  ActiveSessionList,
  ApiProblem,
  AppFeedbackItem,
  AppFeedbackListResponse,
  AppFeedbackStatus,
  AppModuleKey,
  ApplicationSecretList,
  ApplicationSecretMetadata,
  AuditLogListResponse,
  CreateAppFeedbackRequest,
  CreateManagedUserRequest,
  CreateRuleRequest,
  CsrfTokenResponse,
  EventTicket,
  IncidentDetail,
  IncidentPage,
  IncidentStatus,
  LokiLabelsResponse,
  LokiLabelValuesResponse,
  LokiQueryResponse,
  ManagedUserItem,
  ManagedUserListResponse,
  ManagedUserRole,
  MetricTimeRange,
  NotificationPage,
  ObservabilityHistoryResponse,
  ObservabilityOverview,
  RolePermissionsItem,
  RolePermissionsListResponse,
  RuleAssessmentResponse,
  RuleCatalog,
  RuleDefinition,
  RuleEvaluationRequest,
  RuleEvaluationResult,
  ServiceActionResponse,
  ServiceLifecycleAction,
  DatabaseMetricsList,
  ServiceRuntimeInfoList,
  ServicesHistoryList,
  ServiceTopology,
  SupervisedApplicationDetail,
  SupervisedApplicationList,
  SupervisedApplicationSummary,
  UpsertApplicationSecretRequest,
  UpsertSupervisedApplicationRequest,
} from './contracts'

const apiBase = ((import.meta.env.VITE_AIOPS_API_BASE_URL as string | undefined) ?? '').replace(/\/$/, '')

export const DEFAULT_REQUEST_TIMEOUT_MS = 12_000
export const LONG_REQUEST_TIMEOUT_MS = 60_000

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly correlationId: string | null

  constructor(
    status: number,
    code: string,
    correlationId: string | null,
    message?: string,
  ) {
    super(message ?? `La solicitud falló (${status}).`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.correlationId = correlationId
  }
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (error instanceof Error && error.name === 'AbortError') return true
  return false
}

export interface RequestOptions {
  token?: string | null
  csrf?: string | null
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  timeoutMs?: number
  signal?: AbortSignal
  _csrfRetried?: boolean
}

function resolveDefaultTimeoutMs(path: string): number {
  if (
    path.startsWith('/api/v1/rules/fire-test')
    || path.startsWith('/api/v1/training/colab-cli/')
    || path.startsWith('/api/v1/training/datasets/')
    || path.startsWith('/api/v1/training/artifacts/')
    || path.startsWith('/api/v1/training/integrations/test-drive')
  ) {
    return LONG_REQUEST_TIMEOUT_MS
  }
  return DEFAULT_REQUEST_TIMEOUT_MS
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  correlationId: string,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController()
  let timedOut = false

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason)
  }

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : DEFAULT_REQUEST_TIMEOUT_MS

  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, effectiveTimeout)

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new ApiError(
        408,
        'REQUEST_TIMEOUT',
        correlationId,
        'La solicitud excedió el tiempo máximo de espera.',
      )
    }
    throw error
  } finally {
    window.clearTimeout(timer)
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }
}

let activeCsrfToken: string | null = null

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const correlationId = crypto.randomUUID()
  const headers = new Headers({ Accept: 'application/json', 'X-Correlation-Id': correlationId })
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  const csrfHeader = options.csrf ? (activeCsrfToken ?? options.csrf) : null
  if (csrfHeader) headers.set('X-CSRF-TOKEN', csrfHeader)
  const method = options.method ?? 'GET'
  if (method !== 'GET') {
    const storedLocation = readStoredLocation()
    if (storedLocation?.label) {
      headers.set('X-HealOps-Location', encodeURIComponent(storedLocation.label))
    }
  }
  let serializedBody: string | undefined
  if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json')
    serializedBody = JSON.stringify(options.body)
  }

  const timeoutMs = options.timeoutMs ?? resolveDefaultTimeoutMs(path)
  const response = await fetchWithTimeout(
    `${apiBase}${path}`,
    {
      method,
      credentials: 'include',
      headers,
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
    },
    timeoutMs,
    correlationId,
    options.signal,
  )
  if (response.status === 403 && options.csrf && !options._csrfRetried) {
    const freshCsrf = await loadCsrfToken().catch(() => null)
    if (freshCsrf) {
      return request<T>(path, { ...options, csrf: freshCsrf, _csrfRetried: true })
    }
  }
  if (response.status === 204) return undefined as T
  const body = (await response.json().catch(() => null)) as ApiProblem | T | null
  if (!response.ok) {
    const problem = body as ApiProblem | null
    throw new ApiError(response.status, problem?.code ?? 'REQUEST_FAILED', problem?.correlationId ?? correlationId)
  }
  return body as T
}

export async function loadCsrfToken(): Promise<string> {
  const csrf = await request<CsrfTokenResponse>('/api/v1/auth/csrf')
  activeCsrfToken = csrf.token
  return csrf.token
}

export async function login(username: string, password: string, csrf: string): Promise<AccessTokenResponse> {
  const correlationId = crypto.randomUUID()
  const response = await fetchWithTimeout(
    `${apiBase}/api/v1/auth/login`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': csrf,
        'X-Correlation-Id': correlationId,
      },
      body: JSON.stringify({ username, password }),
    },
    DEFAULT_REQUEST_TIMEOUT_MS,
    correlationId,
  )
  const body = (await response.json().catch(() => null)) as AccessTokenResponse | ApiProblem | null
  if (!response.ok || !body || !('accessToken' in body)) {
    const problem = body as ApiProblem | null
    throw new ApiError(response.status, problem?.code ?? 'LOGIN_FAILED', problem?.correlationId ?? correlationId)
  }
  return body
}

export function restoreSession(csrf: string): Promise<AccessTokenResponse> {
  return request('/api/v1/auth/refresh', { method: 'POST', csrf })
}

export function logout(csrf: string): Promise<void> {
  return request('/api/v1/auth/logout', { method: 'POST', csrf })
}

export function listActiveSessions(token: string): Promise<ActiveSessionList> {
  return request('/api/v1/auth/sessions', { token })
}

export function revokeActiveSession(token: string, csrf: string, sessionId: string): Promise<void> {
  return request(`/api/v1/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE', token, csrf })
}

export function listManagedUsers(token: string): Promise<ManagedUserListResponse> {
  return request('/api/v1/auth/users', { token })
}

export function createManagedUser(
  token: string,
  csrf: string,
  payload: CreateManagedUserRequest,
): Promise<ManagedUserItem> {
  return request('/api/v1/auth/users', { method: 'POST', token, csrf, body: payload })
}

export function updateManagedUserRole(
  token: string,
  csrf: string,
  userId: string,
  role: ManagedUserRole,
): Promise<ManagedUserItem> {
  return request(`/api/v1/auth/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    token,
    csrf,
    body: { role },
  })
}

export function setManagedUserActive(
  token: string,
  csrf: string,
  userId: string,
  active: boolean,
): Promise<ManagedUserItem> {
  return request(`/api/v1/auth/users/${encodeURIComponent(userId)}/active`, {
    method: 'PATCH',
    token,
    csrf,
    body: { active },
  })
}

export function updateManagedUserPermissions(
  token: string,
  csrf: string,
  userId: string,
  modulePermissions: AppModuleKey[] | null,
): Promise<ManagedUserItem> {
  return request(`/api/v1/auth/users/${encodeURIComponent(userId)}/permissions`, {
    method: 'PATCH',
    token,
    csrf,
    body: { modulePermissions },
  })
}

export function listRolePermissions(token: string): Promise<RolePermissionsListResponse> {
  return request('/api/v1/auth/roles/permissions', { token })
}

export function updateRolePermissions(
  token: string,
  csrf: string,
  role: ManagedUserRole,
  modulePermissions: AppModuleKey[] | null,
): Promise<RolePermissionsItem> {
  return request(`/api/v1/auth/roles/${encodeURIComponent(role)}/permissions`, {
    method: 'PATCH',
    token,
    csrf,
    body: { modulePermissions },
  })
}

export function getOverview(token: string): Promise<ObservabilityOverview> {
  return request('/api/v1/observability/overview', { token })
}

export function getTopology(token: string): Promise<ServiceTopology> {
  return request('/api/v1/services', { token })
}

export function getServicesRuntimeInfo(token: string): Promise<ServiceRuntimeInfoList> {
  return request('/api/v1/services/runtime-info', { token })
}

export function getDatabaseMetrics(token: string): Promise<DatabaseMetricsList> {
  return request('/api/v1/observability/databases', { token })
}

export function getObservabilityHistory(
  token: string,
  range: MetricTimeRange = '1h',
): Promise<ObservabilityHistoryResponse> {
  return request(`/api/v1/observability/history?range=${encodeURIComponent(range)}`, { token })
}

export function getServicesHistory(
  token: string,
  range: MetricTimeRange = '1h',
): Promise<ServicesHistoryList> {
  return request(`/api/v1/observability/services-history?range=${encodeURIComponent(range)}`, { token })
}

export function executeServiceAction(
  token: string,
  csrf: string,
  serviceId: string,
  action: ServiceLifecycleAction,
): Promise<ServiceActionResponse> {
  return request(`/api/v1/services/${encodeURIComponent(serviceId)}/actions`, {
    method: 'POST',
    token,
    csrf,
    body: { action },
  })
}

export function getIncidents(token: string, page: number, status?: IncidentStatus, size = 20): Promise<IncidentPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (status) query.set('status', status)
  return request(`/api/v1/incidents?${query}`, { token })
}

export function getIncident(token: string, id: string): Promise<IncidentDetail> {
  return request(`/api/v1/incidents/${encodeURIComponent(id)}`, { token })
}

export function getRules(token: string): Promise<RuleCatalog> {
  return request('/api/v1/rules', { token })
}

export function createRule(token: string, csrf: string, payload: CreateRuleRequest): Promise<RuleDefinition> {
  return request('/api/v1/rules', { method: 'POST', token, csrf, body: payload })
}

export function deleteRule(token: string, csrf: string, ruleId: string): Promise<void> {
  return request(`/api/v1/rules/${encodeURIComponent(ruleId)}`, { method: 'DELETE', token, csrf })
}

export function getRuleAssessment(token: string): Promise<RuleAssessmentResponse> {
  return request('/api/v1/rules/assessment', { token })
}

export function evaluateRules(
  token: string,
  csrf: string,
  payload: RuleEvaluationRequest,
): Promise<RuleEvaluationResult> {
  return request('/api/v1/rules/evaluate', { method: 'POST', token, csrf, body: payload })
}

export function listApplications(token: string): Promise<SupervisedApplicationList> {
  return request('/api/v1/applications', { token })
}

export function getApplication(token: string, applicationId: string): Promise<SupervisedApplicationDetail> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}`, { token })
}

export function createApplication(
  token: string,
  csrf: string,
  payload: UpsertSupervisedApplicationRequest,
): Promise<SupervisedApplicationDetail> {
  return request('/api/v1/applications', { method: 'POST', token, csrf, body: payload })
}

export function updateApplication(
  token: string,
  csrf: string,
  applicationId: string,
  payload: UpsertSupervisedApplicationRequest,
): Promise<SupervisedApplicationDetail> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}`, { method: 'PUT', token, csrf, body: payload })
}

export function updateApplicationAccentColor(
  token: string,
  csrf: string,
  applicationId: string,
  accentColor: string,
): Promise<SupervisedApplicationSummary> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}/accent-color`, {
    method: 'PUT',
    token,
    csrf,
    body: { accentColor },
  })
}

export function updateApplicationRefreshInterval(
  token: string,
  csrf: string,
  applicationId: string,
  scrapeIntervalSeconds: number,
): Promise<SupervisedApplicationSummary> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}/refresh-interval`, {
    method: 'PUT',
    token,
    csrf,
    body: { scrapeIntervalSeconds },
  })
}

export function deleteApplication(token: string, csrf: string, applicationId: string): Promise<void> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}`, { method: 'DELETE', token, csrf })
}

export function listApplicationSecrets(token: string, applicationId: string): Promise<ApplicationSecretList> {
  return request(`/api/v1/applications/${encodeURIComponent(applicationId)}/secrets`, { token })
}

export function upsertApplicationSecret(
  token: string,
  csrf: string,
  applicationId: string,
  secretKey: string,
  payload: UpsertApplicationSecretRequest,
): Promise<ApplicationSecretMetadata> {
  return request(
    `/api/v1/applications/${encodeURIComponent(applicationId)}/secrets/${encodeURIComponent(secretKey)}`,
    { method: 'PUT', token, csrf, body: payload },
  )
}

export function deleteApplicationSecret(
  token: string,
  csrf: string,
  applicationId: string,
  secretKey: string,
): Promise<void> {
  return request(
    `/api/v1/applications/${encodeURIComponent(applicationId)}/secrets/${encodeURIComponent(secretKey)}`,
    { method: 'DELETE', token, csrf },
  )
}

export function getNotifications(token: string, page = 0): Promise<NotificationPage> {
  return request(`/api/v1/notifications?page=${page}&size=20`, { token })
}

export function markNotificationRead(token: string, csrf: string, id: string): Promise<void> {
  return request(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT', token, csrf })
}

export function createEventTicket(token: string, csrf: string): Promise<EventTicket> {
  return request('/api/v1/events/tickets', { method: 'POST', token, csrf })
}

export async function uploadProfileAvatar(
  token: string,
  csrf: string,
  file: File,
): Promise<{ avatarUrl: string }> {
  const send = async (csrfValue: string) => {
    const correlationId = crypto.randomUUID()
    const headers = new Headers({
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'X-CSRF-TOKEN': csrfValue,
      'X-Correlation-Id': correlationId,
      'Content-Type': file.type || 'application/octet-stream',
    })
    return fetchWithTimeout(
      `${apiBase}/api/v1/auth/profile/avatar`,
      {
        method: 'PUT',
        credentials: 'include',
        headers,
        body: file,
      },
      30_000,
      correlationId,
    )
  }

  let response = await send(activeCsrfToken ?? csrf)
  if (response.status === 403) {
    const fresh = await loadCsrfToken().catch(() => null)
    if (fresh) response = await send(fresh)
  }
  const body = (await response.json().catch(() => null)) as { avatarUrl?: string; message?: string; code?: string } | null
  if (!response.ok || !body?.avatarUrl) {
    throw new ApiError(response.status, body?.code ?? 'AVATAR_UPLOAD_FAILED', null)
  }
  return { avatarUrl: body.avatarUrl }
}

export interface UserProfilePayload {
  firstNames: string
  lastNames: string
  email: string
  phone: string
}

export function getUserProfile(token: string): Promise<UserProfilePayload> {
  return request('/api/v1/auth/profile', { token })
}

export function updateUserProfile(
  token: string,
  csrf: string,
  payload: UserProfilePayload,
): Promise<UserProfilePayload> {
  return request('/api/v1/auth/profile', {
    method: 'PUT',
    token,
    csrf,
    body: JSON.stringify(payload),
  })
}

export interface ServiceProbeResult {
  serviceId: string
  reachable: boolean
  protocol: 'HTTP' | 'TCP'
  target: string
  httpStatus: number | null
  latencyMs: number
  message: string
}

export function probeService(
  token: string,
  csrf: string,
  serviceId: string,
): Promise<ServiceProbeResult> {
  return request(`/api/v1/services/${encodeURIComponent(serviceId)}/probe`, {
    method: 'POST',
    token,
    csrf,
  })
}

export function deleteProfileAvatar(token: string, csrf: string): Promise<void> {
  return request('/api/v1/auth/profile/avatar', { method: 'DELETE', token, csrf })
}

export interface ContainerSnapshot {
  mode: 'containers'
  checkedAt: string | null
  items: {
    name: string
    label: string
    kind: 'service' | 'database'
    engine: string
    dependsOn: string[]
    state: 'RUNNING' | 'STOPPED' | 'MISSING' | 'UNKNOWN'
    observedAt: string | null
    changedAt: string | null
    affectedBy: string[]
    metadata?: {
      containerId: string
      image: string
      health: string | null
      startedAt: string | null
      restartCount: number
      restartPolicy: string
      exitCode: number | null
      oomKilled: boolean
      observedAt: string | null
    } | null
  }[]
}

export function getContainers(token: string): Promise<ContainerSnapshot> {
  return request('/api/v1/containers', { token })
}

export interface NetworkSnapshot {
  configured: boolean
  observedAt: string
  windowSeconds: number
  logAvailable: boolean
  proxyAvailable: boolean
  bouncerAvailable: boolean
  activeDecisions: number | null
  sampled: boolean
  requests: number
  blocked: number
  rateLimited: number
  serverErrors: number
  uniqueIps: number
  ips: {
    ip: string
    requests: number
    blocked: number
    rateLimited: number
    serverErrors: number
    averageLatencyMs: number
    services: string[]
  }[]
  timeline: { minute: number; requests: number; blocked: number; serverErrors: number }[]
}

export function getNetwork(token: string): Promise<NetworkSnapshot> {
  return request('/api/v1/network', { token })
}

export interface FireTestPayload {
  testType: string
  serviceId: string
  virtualUsers: number
  durationSeconds: number
  rampUpSeconds?: number
  thinkTimeMs?: number
  targetRps?: number
  maxP95Ms?: number
  maxErrorRatePct?: number
  confirmNonProduction: boolean
}

export interface FireThresholdResult {
  metric: string
  label: string
  measured: number
  threshold: number
  unit: string
  passed: boolean
}

export interface FireTimelinePoint {
  second: number
  requests: number
  p95LatencyMs: number
  errors: number
}

export interface ServiceResourceSnapshot {
  cpuUsagePct: number | null
  cpuQuotaVcpus: number
  heapUsedMb: number | null
  memoryQuotaMb: number
  heapUsagePct: number | null
  liveThreads: number | null
  estimatedMaxRps: number | null
  estimatedSafeVus: number | null
  bottleneckResource: string
  quotaSource: string
  methodology: string
}

export interface FireTestResult {
  engine: string
  testType: string
  serviceId: string
  targetUrl: string
  k6Script: string | null
  virtualUsers: number
  workerConcurrency?: number
  durationSeconds: number
  totalRequests: number
  success2xx: number
  errors4xx: number
  errors5xx: number
  networkErrors: number
  requestsPerSecond: number
  avgLatencyMs: number
  p95LatencyMs: number
  maxLatencyMs: number
  summary: string
  timeline?: FireTimelinePoint[]
  serviceResources?: ServiceResourceSnapshot | null
  rampUpSeconds?: number
  thinkTimeMs?: number
  targetRps?: number | null
  thresholdsPassed?: boolean
  thresholdResults?: FireThresholdResult[]
}

export function runFireTest(
  token: string,
  csrf: string,
  payload: FireTestPayload,
  options?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<FireTestResult> {
  const estimatedMs = ((payload.durationSeconds ?? 10) + (payload.rampUpSeconds ?? 0) + 25) * 1000
  const timeoutMs = options?.timeoutMs ?? Math.max(30_000, estimatedMs)
  return request('/api/v1/rules/fire-test', {
    method: 'POST',
    token,
    csrf,
    body: payload,
    timeoutMs,
    signal: options?.signal,
  })
}

export function createAppFeedback(
  token: string,
  csrf: string,
  payload: CreateAppFeedbackRequest,
): Promise<AppFeedbackItem> {
  return request('/api/feedback', { method: 'POST', token, csrf, body: payload })
}

export function listAppFeedback(
  token: string,
  filters?: { q?: string; type?: string; category?: string; status?: string },
): Promise<AppFeedbackListResponse> {
  const params = new URLSearchParams()
  if (filters?.q?.trim()) params.set('q', filters.q.trim())
  if (filters?.type && filters.type !== 'ALL') params.set('type', filters.type)
  if (filters?.category && filters.category !== 'ALL') params.set('category', filters.category)
  if (filters?.status && filters.status !== 'ALL') params.set('status', filters.status)
  const suffix = params.toString() ? `?${params.toString()}` : ''
  return request(`/api/feedback${suffix}`, { token })
}

export function updateAppFeedbackStatus(
  token: string,
  csrf: string,
  id: string,
  status: AppFeedbackStatus,
): Promise<AppFeedbackItem> {
  return request(`/api/feedback/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    token,
    csrf,
    body: { status },
  })
}

export function deleteAppFeedback(
  token: string,
  csrf: string,
  id: string,
): Promise<void> {
  return request(`/api/feedback/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
    csrf,
  })
}

export function listLokiLabels(token: string): Promise<LokiLabelsResponse> {
  return request('/api/v1/logs/labels', { token })
}

export function listLokiLabelValues(token: string, label: string): Promise<LokiLabelValuesResponse> {
  return request(`/api/v1/logs/labels/${encodeURIComponent(label)}/values`, { token })
}

export function queryLokiLogs(
  token: string,
  params: {
    q?: string
    service?: string
    level?: string
    range?: '15m' | '1h' | '6h' | '24h'
    limit?: number
    logql?: string
  },
): Promise<LokiQueryResponse> {
  const search = new URLSearchParams()
  if (params.q?.trim()) search.set('q', params.q.trim())
  if (params.service?.trim()) search.set('service', params.service.trim())
  if (params.level?.trim()) search.set('level', params.level.trim())
  if (params.range) search.set('range', params.range)
  if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
    search.set('limit', String(params.limit))
  }
  if (params.logql?.trim()) search.set('logql', params.logql.trim())
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return request(`/api/v1/logs/query${suffix}`, { token })
}

export function listAuditLogs(
  token: string,
  params?: {
    q?: string
    actor?: string
    role?: string
    module?: string
    action?: string
    from?: string
    to?: string
    limit?: number
  },
): Promise<AuditLogListResponse> {
  const search = new URLSearchParams()
  if (params?.q?.trim()) search.set('q', params.q.trim())
  if (params?.actor?.trim()) search.set('actor', params.actor.trim())
  if (params?.role?.trim()) search.set('role', params.role.trim())
  if (params?.module?.trim()) search.set('module', params.module.trim())
  if (params?.action?.trim()) search.set('action', params.action.trim())
  if (params?.from?.trim()) search.set('from', params.from.trim())
  if (params?.to?.trim()) search.set('to', params.to.trim())
  if (typeof params?.limit === 'number' && Number.isFinite(params.limit)) {
    search.set('limit', String(params.limit))
  }
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return request(`/api/v1/audit${suffix}`, { token })
}

export function eventWebSocketUrl(path: string): string {
  const url = new URL(path, apiBase || window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

export function parseIncidentEvent(raw: string): import('./contracts').IncidentStatusEvent | null {
  try {
    const event: unknown = JSON.parse(raw)
    if (!event || typeof event !== 'object' || Array.isArray(event)) return null
    const candidate = event as Record<string, unknown>
    const payload = candidate.payload as Record<string, unknown> | null
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    const isoDateTime = typeof candidate.occurredAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(candidate.occurredAt) &&
      !Number.isNaN(Date.parse(candidate.occurredAt))
    const statuses: IncidentStatus[] = [
      'DETECTADO',
      'EN_DIAGNOSTICO',
      'PENDIENTE_APROBACION',
      'EN_RECUPERACION',
      'RESUELTO',
      'FALLIDO',
    ]
    if (
      candidate.type !== 'incident.status.v1' ||
      candidate.schemaVersion !== 1 ||
      typeof candidate.incidentId !== 'string' || !uuidPattern.test(candidate.incidentId) ||
      typeof candidate.correlationId !== 'string' || !uuidPattern.test(candidate.correlationId) ||
      !isoDateTime ||
      Object.keys(candidate).some((key) => !['type', 'schemaVersion', 'incidentId', 'correlationId', 'occurredAt', 'payload'].includes(key)) ||
      !payload || typeof payload !== 'object' || Array.isArray(payload) ||
      Object.keys(payload).some((key) => key !== 'status') ||
      !statuses.includes(payload.status as IncidentStatus)
    ) return null
    return event as import('./contracts').IncidentStatusEvent
  } catch {
    return null
  }
}

export function parseTrainingProgressEvent(raw: string): import('./contracts').TrainingProgressEvent | null {
  try {
    const event: unknown = JSON.parse(raw)
    if (!event || typeof event !== 'object' || Array.isArray(event)) return null
    const candidate = event as Record<string, unknown>
    if (
      candidate.type !== 'training_progress' ||
      typeof candidate.runId !== 'string' ||
      candidate.runId.trim().length === 0 ||
      typeof candidate.phaseIndex !== 'number' ||
      !Number.isFinite(candidate.phaseIndex) ||
      typeof candidate.totalPhases !== 'number' ||
      !Number.isFinite(candidate.totalPhases) ||
      (candidate.progress !== null &&
        (typeof candidate.progress !== 'number' || !Number.isFinite(candidate.progress))) ||
      (candidate.state !== 'running' && candidate.state !== 'success' && candidate.state !== 'error') ||
      typeof candidate.title !== 'string' ||
      (candidate.detail !== undefined && typeof candidate.detail !== 'string')
    ) {
      return null
    }
    return {
      type: 'training_progress',
      runId: candidate.runId,
      phaseIndex: candidate.phaseIndex,
      totalPhases: candidate.totalPhases,
      progress: candidate.progress as number | null,
      state: candidate.state,
      title: candidate.title,
      ...(typeof candidate.detail === 'string' ? { detail: candidate.detail } : {}),
    }
  } catch {
    return null
  }
}
