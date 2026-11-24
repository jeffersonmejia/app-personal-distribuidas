import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'

const live = vi.hoisted(() => ({ connection: 'connecting' as 'offline' | 'connecting' | 'connected' | 'reconnecting' }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ session: null, signOut: vi.fn() }) }))
vi.mock('../events/LiveEventsContext', () => ({ useLiveEvents: () => live }))

afterEach(cleanup)

describe('application shell accessibility', () => {
  it('announces live connection updates and keeps a single page heading hierarchy', () => {
    const view = render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    expect(screen.getByRole('heading', { level: 1, name: 'AIOps' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Inicio' })).toBeTruthy()
    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toContain('Conectando')

    live.connection = 'reconnecting'
    view.rerender(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)
    expect(screen.getByRole('status').textContent).toContain('Reconectando')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})
