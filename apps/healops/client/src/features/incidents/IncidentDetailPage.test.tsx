import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getIncident } from '../../shared/api/client'
import { MemoryRouter, Route, Routes } from 'react-router'
import type { IncidentDetail, IncidentStatusEvent } from '../../shared/api/contracts'
import { IncidentDetailPage } from './IncidentDetailPage'

const auth = vi.hoisted(() => ({
  session: {
    accessToken: 'memory-token',
    userId: 'operator-1',
    username: 'operator',
    role: 'OPERADOR' as const,
    expiresAtMs: 1,
  },
}))

const live = vi.hoisted(() => ({
  lastEvent: {
    type: 'incident.status.v1',
    schemaVersion: 1,
    incidentId: '3c984873-2a0d-4f35-a1f5-33ea0d3e0327',
    correlationId: '99fc6eb8-5f3c-49fb-9db9-ae882bb58381',
    occurredAt: '2026-11-24T10:00:00Z',
    payload: { status: 'DETECTADO' },
  } as IncidentStatusEvent,
  connection: 'connected' as const,
}))

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, getIncident: vi.fn() }
})
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../events/LiveEventsContext', () => ({ useLiveEvents: () => live }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function incident(detail: Partial<IncidentDetail> = {}): IncidentDetail {
  return {
    id: '3c984873-2a0d-4f35-a1f5-33ea0d3e0327',
    correlationId: '99fc6eb8-5f3c-49fb-9db9-ae882bb58381',
    serviceId: 'microservices-orders',
    severity: 'CRITICAL',
    status: 'DETECTADO',
    title: 'Pedidos no responde',
    firstObservedAt: '2026-11-24T10:00:00Z',
    lastObservedAt: '2026-11-24T10:00:00Z',
    probableCause: null,
    confidence: null,
    affectedServices: ['microservices-orders'],
    timeline: [],
    ...detail,
  }
}

function renderDetail() {
  return render(
    <MemoryRouter initialEntries={['/incidents/3c984873-2a0d-4f35-a1f5-33ea0d3e0327']}>
      <Routes>
        <Route path="/incidents/:incidentId" element={<IncidentDetailPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('incident detail diagnosis refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  it('loads a persisted DIAGNOSIS update by REST polling without a new WebSocket status', async () => {
    const diagnosis = {
      at: '2026-11-24T10:00:03Z',
      kind: 'DIAGNOSIS' as const,
      summary: 'Posible origen upstream en Productos; evidencia advisory; sin confianza asignada.',
    }
    vi.mocked(getIncident)
      .mockResolvedValueOnce(incident())
      .mockResolvedValueOnce(incident({
        probableCause: diagnosis.summary,
        timeline: [diagnosis],
      }))

    const eventBeforePolling = live.lastEvent
    renderDetail()
    await act(async () => {
      await Promise.resolve()
      await vi.advanceTimersByTimeAsync(500)
    })

    expect(getIncident).toHaveBeenCalledTimes(1)
    expect(getIncident).toHaveBeenLastCalledWith('memory-token', '3c984873-2a0d-4f35-a1f5-33ea0d3e0327')
    expect(screen.getByText('Pérdida de respuesta detectada automáticamente por el colector de telemetría.')).toBeTruthy()
    expect(screen.queryByText('Diagnóstico')).toBeNull()
    expect(screen.getByText('Detectado')).toBeTruthy()

    await act(async () => { await vi.advanceTimersByTimeAsync(2_499) })
    expect(getIncident).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })

    expect(getIncident).toHaveBeenCalledTimes(2)
    expect(screen.getAllByText(diagnosis.summary)).toHaveLength(2)
    expect(screen.getByText('Causa probable').closest('section')?.textContent).toContain(diagnosis.summary)
    expect(screen.getByText('Diagnóstico')).toBeTruthy()
    expect(screen.getByText('Detectado')).toBeTruthy()
    expect(screen.queryByText('EN_DIAGNOSTICO')).toBeNull()
    expect(live.lastEvent).toBe(eventBeforePolling)
  })
})
