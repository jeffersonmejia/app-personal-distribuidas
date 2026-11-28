import { afterEach, describe, expect, it, vi } from 'vitest'
import { getOverview, parseIncidentEvent } from './client'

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
