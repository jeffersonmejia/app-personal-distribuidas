import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createApplication,
  deleteApplication,
  deleteApplicationSecret,
  evaluateRules,
  getOverview,
  getRuleAssessment,
  getRules,
  listApplications,
  parseIncidentEvent,
  upsertApplicationSecret,
} from './client'

afterEach(() => vi.unstubAllGlobals())

describe('observability API client', () => {
  it('calls only the contracted overview path with a memory bearer token', async () => {
    const response = {
      collectionStatus: 'UNKNOWN', observedAt: null, metricsAgeSeconds: null,
      requestsPerSecond: null, http5xxRate: null, httpP50Milliseconds: null,
      httpP95Milliseconds: null, httpP99Milliseconds: null,
      processCpuUsageRatio: null, systemMemoryUsageRatio: null, jvmHeapUsageRatio: null, activeIncidentCount: null,
      resolvedIncidentCount24h: null, recoveryCount24h: null, recoveryDataStatus: 'NOT_IMPLEMENTED',
      requestHistory: [], errorHistory: [], latencyHistory: [], latencyP50History: [], latencyP99History: [],
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(response), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('crypto', { randomUUID: () => 'c950efb0-42e1-4dd2-b677-74f3fd150472' })

    await expect(getOverview('access-token-memory-only')).resolves.toEqual(response)

    expect(fetchMock).toHaveBeenCalledOnce()
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/api/v1/observability/overview')
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access-token-memory-only')
    expect(new Headers(init.headers).get('X-Correlation-Id')).toBe('c950efb0-42e1-4dd2-b677-74f3fd150472')
    expect(init.credentials).toBe('include')
    expect(localStorage.length).toBe(0)
  })
})

describe('rules and applications API client', () => {
  it('loads rule catalog, assessment, and evaluates rules with JSON body + CSRF', async () => {
    const catalog = { items: [] }
    const assessment = {
      status: 'AVAILABLE',
      riskLevel: 'LOW',
      riskScore: 0.1,
      horizonSeconds: 60,
      eligibleForDecision: true,
      observedAt: null,
      summary: 'Sin anomalías',
      matchedRules: [],
    }
    const evaluation = {
      serviceId: 'microservices-orders',
      state: 'DEGRADED',
      severity: 'CRITICAL',
      riskLevel: 'HIGH',
      riskScore: 0.82,
      probableCauseCode: 'HTTP_5XX_SPIKE',
      probableCause: 'Tasa HTTP 5xx por encima del umbral.',
      recommendedAction: 'Inspeccionar registros de Pedidos.',
      evaluatedAt: '2026-12-24T19:45:00Z',
      thresholdsUsed: {
        http5xxRateThreshold: 0.01,
        latencyP95MsThreshold: 500,
        cpuUsageThreshold: 0.85,
        memoryUsageThreshold: 0.85,
        staleAfterSeconds: 15,
      },
      matchedRules: [],
    }

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(catalog), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(assessment), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(evaluation), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('crypto', { randomUUID: () => 'c950efb0-42e1-4dd2-b677-74f3fd150472' })

    await expect(getRules('token-1')).resolves.toEqual(catalog)
    await expect(getRuleAssessment('token-1')).resolves.toEqual(assessment)
    await expect(evaluateRules('token-1', 'csrf-1', {
      serviceId: 'microservices-orders',
      serviceUp: true,
      requestsPerSecond: 20,
      http5xxRate: 0.14,
      httpP95Milliseconds: 200,
      cpuUsageRatio: 0.3,
      memoryUsageRatio: 0.4,
      dependencyFailureRatio: 0,
    })).resolves.toEqual(evaluation)

    const [evalUrl, evalInit] = fetchMock.mock.calls[2] as [string, RequestInit]
    expect(evalUrl).toContain('/api/v1/rules/evaluate')
    expect(evalInit.method).toBe('POST')
    expect(new Headers(evalInit.headers).get('Content-Type')).toBe('application/json')
    expect(new Headers(evalInit.headers).get('X-CSRF-TOKEN')).toBe('csrf-1')
    expect(JSON.parse(String(evalInit.body))).toMatchObject({ serviceId: 'microservices-orders', http5xxRate: 0.14 })
  })

  it('supports application CRUD and encrypted secrets with PUT/DELETE + CSRF', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'app-1', slug: 'demo' }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'sec-1', secretKey: 'API_KEY', maskedPreview: '••••7890', keyVersion: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('crypto', { randomUUID: () => 'c950efb0-42e1-4dd2-b677-74f3fd150472' })

    await expect(listApplications('token-1')).resolves.toEqual({ items: [] })
    await expect(createApplication('token-1', 'csrf-1', {
      slug: 'demo',
      name: 'Demo',
      environment: 'LOCAL',
      enabled: true,
      prometheusBaseUrl: 'http://127.0.0.1:9090',
      scrapeIntervalSeconds: 5,
      thresholds: {
        http5xxRateThreshold: 0.01,
        latencyP95MsThreshold: 500,
        cpuUsageThreshold: 0.85,
        memoryUsageThreshold: 0.85,
        staleAfterSeconds: 15,
      },
      services: [{
        serviceKey: 'demo-api',
        displayName: 'Demo API',
        kind: 'SERVICE',
        baseUrl: 'http://127.0.0.1:8081',
        healthPath: '/health',
        metricsPath: '/metrics',
        dependsOn: [],
      }],
    })).resolves.toMatchObject({ id: 'app-1', slug: 'demo' })

    await expect(upsertApplicationSecret('token-1', 'csrf-1', 'app-1', 'API_KEY', {
      value: 'super-secret-value',
      description: 'API key',
    })).resolves.toMatchObject({ secretKey: 'API_KEY', maskedPreview: '••••7890' })

    await expect(deleteApplicationSecret('token-1', 'csrf-1', 'app-1', 'API_KEY')).resolves.toBeUndefined()
    await expect(deleteApplication('token-1', 'csrf-1', 'app-1')).resolves.toBeUndefined()

    const [delSecretUrl, delSecretInit] = fetchMock.mock.calls[3] as [string, RequestInit]
    expect(delSecretUrl).toContain('/api/v1/applications/app-1/secrets/API_KEY')
    expect(delSecretInit.method).toBe('DELETE')
    expect(new Headers(delSecretInit.headers).get('X-CSRF-TOKEN')).toBe('csrf-1')

    const [delAppUrl, delAppInit] = fetchMock.mock.calls[4] as [string, RequestInit]
    expect(delAppUrl).toContain('/api/v1/applications/app-1')
    expect(delAppInit.method).toBe('DELETE')
  })
})

describe('incident event schema guard', () => {
  const validEvent = {
    type: 'incident.status.v1',
    schemaVersion: 1,
    incidentId: 'c950efb0-42e1-4dd2-b677-74f3fd150472',
    correlationId: '37e771a8-6579-4a19-a91f-f7cb73ce3d3d',
    occurredAt: '2026-11-22T16:00:00Z',
    payload: { status: 'DETECTADO' },
  }

  it('accepts a valid typed incident status event', () => {
    expect(parseIncidentEvent(JSON.stringify(validEvent))).toEqual(validEvent)
  })

  it('rejects uncontracted event values, malformed UUIDs, and extra fields', () => {
    expect(parseIncidentEvent(JSON.stringify({ ...validEvent, type: 'incident.created.v1' }))).toBeNull()
    expect(parseIncidentEvent(JSON.stringify({ ...validEvent, incidentId: 'not-a-uuid' }))).toBeNull()
    expect(parseIncidentEvent(JSON.stringify({ ...validEvent, payload: { status: 'UP' } }))).toBeNull()
    expect(parseIncidentEvent(JSON.stringify({ ...validEvent, secret: 'must-not-occur' }))).toBeNull()
    expect(parseIncidentEvent('{bad json')).toBeNull()
  })
})
