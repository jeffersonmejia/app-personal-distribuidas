import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'

const live = vi.hoisted(() => ({ connection: 'connecting' as 'offline' | 'connecting' | 'connected' | 'reconnecting' }))
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ session: null, signOut: vi.fn() }) }))
vi.mock('../events/LiveEventsContext', () => ({ useLiveEvents: () => live }))
vi.mock('../../shared/theme/initializeTheme', () => ({
  applyColorScheme: (scheme: 'light' | 'dark') => { document.documentElement.dataset.colorScheme = scheme },
}))

afterEach(() => {
  cleanup()
  localStorage.removeItem('aiops.color-scheme')
  document.documentElement.dataset.colorScheme = 'light'
})

describe('application shell accessibility', () => {
  it('announces live connection updates and keeps a single page heading hierarchy', () => {
    const view = render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    expect(screen.getByRole('heading', { level: 1, name: 'HealOps' })).toBeTruthy()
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

  it('offers a keyboard skip link that targets the main content landmark', () => {
    render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    const skipLink = screen.getByRole('link', { name: 'Saltar al contenido principal' })
    const main = screen.getByRole('main')
    expect(skipLink.getAttribute('href')).toBe('#main-content')
    expect(main.id).toBe('main-content')
    expect(main.tabIndex).toBe(-1)
  })

  it('switches themes through the pressed-state control and persists only the visual preference', async () => {
    document.documentElement.dataset.colorScheme = 'light'
    render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    const themeToggle = screen.getByRole('button', { name: 'Tema oscuro' })
    expect(themeToggle.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(themeToggle)
    await waitFor(() => expect(themeToggle.getAttribute('aria-pressed')).toBe('true'))
    expect(document.documentElement.dataset.colorScheme).toBe('dark')
    expect(localStorage.getItem('aiops.color-scheme')).toBe('dark')

    fireEvent.click(themeToggle)
    await waitFor(() => expect(themeToggle.getAttribute('aria-pressed')).toBe('false'))
    expect(document.documentElement.dataset.colorScheme).toBe('light')
    expect(localStorage.getItem('aiops.color-scheme')).toBe('light')
  })
})
