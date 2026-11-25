import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import App from './App'

afterEach(() => vi.unstubAllGlobals())

vi.mock('./shared/theme/initializeTheme', () => ({
  applyColorScheme: (scheme: 'light' | 'dark') => { document.documentElement.dataset.colorScheme = scheme },
}))

describe('application authentication bootstrap', () => {
  it('rotates refresh at most once when React StrictMode replays effects', async () => {
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/v1/auth/csrf')) {
        return Promise.resolve(new Response(JSON.stringify({ token: 'csrf-memory', headerName: 'X-CSRF-TOKEN' }), { status: 200 }))
      }
      if (url.endsWith('/api/v1/auth/refresh')) {
        return Promise.resolve(new Response(JSON.stringify({ status: 401, code: 'UNAUTHORIZED', correlationId: 'c950efb0-42e1-4dd2-b677-74f3fd150472' }), { status: 401 }))
      }
      throw new Error(`Unexpected endpoint ${url}`)
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('crypto', { randomUUID: () => 'c950efb0-42e1-4dd2-b677-74f3fd150472' })

    render(<StrictMode><App /></StrictMode>)

    expect(await screen.findByRole('heading', { name: 'Iniciar sesión' })).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/v1/auth/refresh'))).toHaveLength(1)
  })
})
