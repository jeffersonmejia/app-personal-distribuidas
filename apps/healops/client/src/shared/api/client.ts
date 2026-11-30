import type {
  AccessTokenResponse,
  ApiProblem,
  CsrfTokenResponse,
  EventTicket,
  IncidentDetail,
  IncidentPage,
  IncidentStatus,
  ModelList,
  NotificationPage,
  ObservabilityOverview,
  PredictionResponse,
  ServiceTopology,
} from './contracts'

const apiBase = ((import.meta.env.VITE_AIOPS_API_BASE_URL as string | undefined) ?? '').replace(/\/$/, '')

export interface ContainerSnapshot {
  mode: 'containers'
  checkedAt: string | null
  items: { name: string; label: string; kind: 'service' | 'database'; engine: string; dependsOn: string[]; state: 'RUNNING' | 'STOPPED' | 'MISSING' | 'UNKNOWN'; observedAt: string | null; changedAt: string | null; affectedBy: string[]; metadata?: { containerId: string; image: string; health: string | null; startedAt: string | null; restartCount: number; restartPolicy: string; exitCode: number | null; oomKilled: boolean; observedAt: string | null } | null }[]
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
  ips: { ip: string; requests: number; blocked: number; rateLimited: number; serverErrors: number; averageLatencyMs: number; services: string[] }[]
  timeline: { minute: number; requests: number; blocked: number; serverErrors: number }[]
}

export function getNetwork(token: string): Promise<NetworkSnapshot> {
  return request('/api/v1/network', { token })
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly correlationId: string | null

  constructor(
    status: number,
    code: string,
    correlationId: string | null,
  ) {
    super(`La solicitud falló (${status}).`)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.correlationId = correlationId
  }
}

interface RequestOptions {
  token?: string | null
  csrf?: string | null
  method?: 'GET' | 'POST' | 'PUT'
  body?: unknown
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: 'application/json', 'X-Correlation-Id': crypto.randomUUID() })
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.csrf) headers.set('X-CSRF-TOKEN', options.csrf)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')

  const response = await fetch(`${apiBase}${path}`, {
    method: options.method ?? 'GET',
    credentials: 'include',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  if (response.status === 204) return undefined as T
  const body = (await response.json().catch(() => null)) as ApiProblem | T | null
  if (!response.ok) {
    const problem = body as ApiProblem | null
    throw new ApiError(response.status, problem?.code ?? 'REQUEST_FAILED', problem?.correlationId ?? null)
  }
  return body as T
}

export async function loadCsrfToken(): Promise<string> {
  const csrf = await request<CsrfTokenResponse>('/api/v1/auth/csrf')
  return csrf.token
}

export async function login(username: string, password: string, csrf: string): Promise<AccessTokenResponse> {
  const response = await fetch(`${apiBase}/api/v1/auth/login`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-CSRF-TOKEN': csrf,
      'X-Correlation-Id': crypto.randomUUID(),
    },
    body: JSON.stringify({ username, password }),
  })
  const body = (await response.json().catch(() => null)) as AccessTokenResponse | ApiProblem | null
  if (!response.ok || !body || !('accessToken' in body)) {
    const problem = body as ApiProblem | null
    throw new ApiError(response.status, problem?.code ?? 'LOGIN_FAILED', problem?.correlationId ?? null)
  }
  return body
}

export function restoreSession(csrf: string): Promise<AccessTokenResponse> {
  return request('/api/v1/auth/refresh', { method: 'POST', csrf })
}

export function logout(csrf: string): Promise<void> {
  return request('/api/v1/auth/logout', { method: 'POST', csrf })
}

export function getOverview(token: string): Promise<ObservabilityOverview> {
  return request('/api/v1/observability/overview', { token })
}

export function getTopology(token: string): Promise<ServiceTopology> {
  return request('/api/v1/services', { token })
}

export function getIncidents(token: string, page: number, status?: IncidentStatus): Promise<IncidentPage> {
  const query = new URLSearchParams({ page: String(page), size: '20' })
  if (status) query.set('status', status)
  return request(`/api/v1/incidents?${query}`, { token })
}

export function getIncident(token: string, id: string): Promise<IncidentDetail> {
  return request(`/api/v1/incidents/${encodeURIComponent(id)}`, { token })
}

export function getModels(token: string): Promise<ModelList> {
  return request('/api/v1/ai/models', { token })
}

export function getPredictions(token: string): Promise<PredictionResponse> {
  return request('/api/v1/ai/predictions', { token })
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
