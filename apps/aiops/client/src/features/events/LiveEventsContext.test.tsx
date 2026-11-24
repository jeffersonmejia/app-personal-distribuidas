import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEventTicket } from '../../shared/api/client'
import { LiveEventsProvider, useLiveEvents } from './LiveEventsContext'

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, createEventTicket: vi.fn() }
})
const authState = vi.hoisted(() => ({
  session: { accessToken: 'memory-token', userId: 'user-1', username: 'operator', role: 'OPERADOR', expiresAtMs: 1 },
  csrfToken: 'csrf-token',
}))
vi.mock('../auth/AuthContext', () => ({
  useAuth: () => authState,
}))

class MockWebSocket {
  static instances: MockWebSocket[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((message: { data: unknown }) => void) | null = null
  readonly url: string
  readonly protocols: string[]
  constructor(url: string, protocols: string[]) {
    this.url = url
    this.protocols = protocols
    MockWebSocket.instances.push(this)
  }
  close() {}
}

function LiveStatus() {
  const { connection, lastEvent } = useLiveEvents()
  return <div><span>{connection}</span><span>{lastEvent?.payload.status ?? 'no event'}</span></div>
}

describe('authenticated live event connection', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    MockWebSocket.instances = []
  })

  it('uses a short lived ticket, parses events and increases reconnect delay', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', MockWebSocket)
    vi.mocked(createEventTicket).mockResolvedValue({
      ticket: 'one-time-ticket',
      expiresInSeconds: 30,
      webSocketPath: '/api/v1/events/incidents',
      subprotocol: 'aiops.events.v1',
    })
    const view = render(<LiveEventsProvider><LiveStatus /></LiveEventsProvider>)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(createEventTicket).toHaveBeenCalledWith('memory-token', 'csrf-token')
    expect(MockWebSocket.instances).toHaveLength(1)
    expect(MockWebSocket.instances[0].protocols).toEqual(['aiops.events.v1', 'aiops-ticket.one-time-ticket'])

    await act(async () => {
      MockWebSocket.instances[0].onopen?.()
      MockWebSocket.instances[0].onmessage?.({ data: JSON.stringify({
        type: 'incident.status.v1', schemaVersion: 1,
        incidentId: '3c984873-2a0d-4f35-a1f5-33ea0d3e0327',
        correlationId: '99fc6eb8-5f3c-49fb-9db9-ae882bb58381',
        occurredAt: '2026-11-22T10:00:00Z', payload: { status: 'EN_DIAGNOSTICO' },
      }) })
    })
    expect(screen.getByText('EN_DIAGNOSTICO')).toBeTruthy()

    await act(async () => { MockWebSocket.instances[0].onclose?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(999) })
    expect(MockWebSocket.instances).toHaveLength(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1); await Promise.resolve(); await Promise.resolve() })
    expect(MockWebSocket.instances).toHaveLength(2)

    await act(async () => { MockWebSocket.instances[1].onclose?.() })
    await act(async () => { await vi.advanceTimersByTimeAsync(1_999) })
    expect(MockWebSocket.instances).toHaveLength(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(1); await Promise.resolve(); await Promise.resolve() })
    expect(MockWebSocket.instances).toHaveLength(3)
    view.unmount()
  })
})
