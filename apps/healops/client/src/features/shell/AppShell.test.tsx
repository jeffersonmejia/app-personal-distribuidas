import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from './AppShell'

const authState = vi.hoisted(() => ({
  session: null as { accessToken: string; username: string; role: 'ADMIN' | 'OPERADOR'; userId: string } | null,
  signOut: vi.fn(),
}))

vi.mock('../auth/AuthContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth/AuthContext')>()
  return { ...actual, useAuth: () => authState }
})
vi.mock('../../shared/api/client', () => ({
  getOverview: vi.fn().mockResolvedValue(null),
  getIncidents: vi.fn().mockResolvedValue({ items: [] }),
  getApplication: vi.fn().mockResolvedValue(null),
  getUserProfile: vi.fn().mockResolvedValue(null),
  request: vi.fn().mockResolvedValue({ decisions: [] }),
}))
vi.mock('../../shared/theme/initializeTheme', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../shared/theme/initializeTheme')>()
  return {
    ...actual,
    applyColorScheme: (scheme: 'light' | 'dark') => { document.documentElement.dataset.colorScheme = scheme },
    toggleColorSchemeWithCircle: (scheme: 'light' | 'dark') => {
      document.documentElement.dataset.colorScheme = scheme
      localStorage.setItem('aiops.color-scheme', scheme)
    },
  }
})

afterEach(() => {
  cleanup()
  authState.session = null
  localStorage.removeItem('aiops.color-scheme')
  document.documentElement.dataset.colorScheme = 'light'
})

describe('application shell accessibility', () => {
  it('keeps a single page heading hierarchy without the live events badge', () => {
    render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    expect(screen.getByRole('heading', { level: 1, name: 'HealOps' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'Inicio' })).toBeTruthy()
    expect(screen.queryByText(/Eventos en vivo|Conectando|Reconectando/)).toBeNull()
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
    authState.session = { accessToken: 'tok', username: 'admin', role: 'ADMIN', userId: 'u-1' }
    document.documentElement.dataset.colorScheme = 'light'
    render(<MemoryRouter initialEntries={['/']}>
      <Routes><Route element={<AppShell />}><Route index element={<h2>Inicio</h2>} /></Route></Routes>
    </MemoryRouter>)

    fireEvent.click(screen.getByRole('button', { name: /Centro de Control/ }))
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
