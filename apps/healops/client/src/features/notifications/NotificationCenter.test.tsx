import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IncidentStatusEvent, NotificationPage } from '../../shared/api/contracts'
import { getNotifications, markNotificationRead } from '../../shared/api/client'
import { NotificationCenter } from './NotificationCenter'

const auth = vi.hoisted(() => ({
  session: { accessToken: 'memory-token', userId: 'user-1', username: 'operator', role: 'OPERADOR' as const, expiresAtMs: 1 },
  csrfToken: 'csrf-token',
}))
const live = vi.hoisted(() => ({ lastEvent: null as IncidentStatusEvent | null }))

vi.mock('../../shared/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/api/client')>()
  return { ...actual, getNotifications: vi.fn(), markNotificationRead: vi.fn() }
})
vi.mock('../auth/AuthContext', () => ({ useAuth: () => auth }))
vi.mock('../events/LiveEventsContext', () => ({ useLiveEvents: () => live }))

afterEach(cleanup)

function page(index: number, read = false): NotificationPage {
  const item = {
    id: `notification-${index}`,
    incidentId: '3c984873-2a0d-4f35-a1f5-33ea0d3e0327',
    severity: 'WARNING' as const,
    title: `Aviso ${index}`,
    occurredAt: '2026-11-22T10:00:00Z',
    read,
    status: 'DETECTADO' as const,
  }
  return { items: [item], page: index, size: 20, totalElements: 21, totalPages: 2, unreadCount: read ? 0 : 1 }
}

function event(occurredAt: string): IncidentStatusEvent {
  return {
    type: 'incident.status.v1',
    schemaVersion: 1,
    incidentId: '3c984873-2a0d-4f35-a1f5-33ea0d3e0327',
    correlationId: '99fc6eb8-5f3c-49fb-9db9-ae882bb58381',
    occurredAt,
    payload: { status: 'EN_DIAGNOSTICO' },
  }
}

function renderCenter() {
  return render(<MemoryRouter><NotificationCenter /></MemoryRouter>)
}

describe('notification history', () => {
  beforeEach(() => {
    live.lastEvent = null
    vi.mocked(getNotifications).mockImplementation(async (_token, index = 0) => page(index))
    vi.mocked(markNotificationRead).mockResolvedValue(undefined)
  })

  it('refreshes history for each event, including repeated updates to the same incident', async () => {
    const view = renderCenter()
    await waitFor(() => expect(getNotifications).toHaveBeenCalledTimes(1))

    live.lastEvent = event('2026-11-22T10:00:01Z')
    view.rerender(<MemoryRouter><NotificationCenter /></MemoryRouter>)
    await waitFor(() => expect(getNotifications).toHaveBeenCalledTimes(2))

    live.lastEvent = event('2026-11-22T10:00:02Z')
    view.rerender(<MemoryRouter><NotificationCenter /></MemoryRouter>)
    await waitFor(() => expect(getNotifications).toHaveBeenCalledTimes(3))
  })

  it('shows unread state and unread count, then marks an item read and reloads', async () => {
    const view = renderCenter()
    fireEvent.click(screen.getByRole('button', { name: /notificaciones/i }))
    expect(await screen.findByText('Aviso 0')).toBeTruthy()
    expect(screen.getByText('1 sin leer')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Marcar como leída' }))
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith('memory-token', 'csrf-token', 'notification-0'))
    await waitFor(() => expect(getNotifications).toHaveBeenCalledTimes(2))

    vi.mocked(getNotifications).mockResolvedValue(page(0, true))
    live.lastEvent = event('2026-11-22T10:00:03Z')
    view.rerender(<MemoryRouter><NotificationCenter /></MemoryRouter>)
    expect(await screen.findByText('0 sin leer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Marcar como leída' })).toBeNull()
  })

  it('loads the next page and disables pagination at its boundary', async () => {
    renderCenter()
    fireEvent.click(screen.getByRole('button', { name: /notificaciones/i }))
    await screen.findByText('Aviso 0')
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }))
    await screen.findByText('Aviso 1')
    expect(getNotifications).toHaveBeenLastCalledWith('memory-token', 1)
    expect(screen.getByRole('button', { name: 'Siguiente' })).toHaveProperty('disabled', true)
  })

  it('closes the notification panel on Escape and restores focus to its trigger', async () => {
    renderCenter()
    const trigger = screen.getByRole('button', { name: /notificaciones/i })
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)).not.toBeNull()
    fireEvent.click(trigger)
    await screen.findByText('Aviso 0')
    screen.getByRole('button', { name: 'Marcar como leída' }).focus()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('region', { name: 'Historial de notificaciones' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })
})
