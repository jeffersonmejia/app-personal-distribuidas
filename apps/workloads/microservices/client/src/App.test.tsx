import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('./shared/theme/theme', () => ({
  applyColorScheme: vi.fn(),
  initialColorScheme: () => 'light',
}))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

describe('microservices client sign-in screen', () => {
  let root: ReturnType<typeof createRoot> | undefined
  let container: HTMLDivElement | undefined

  afterEach(() => {
    if (root) act(() => root?.unmount())
    container?.remove()
    root = undefined
    container = undefined
  })

  it('renders a semantic sign-in form without restoring a stored access token', () => {
    window.localStorage.removeItem('accessToken')
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)

    act(() => root?.render(<App />))

    expect(container.querySelector('h1')?.textContent).toBe('Iniciar sesión')
    expect(container.querySelector('input[name="username"]')).not.toBeNull()
    expect(container.querySelector('input[name="password"]')).not.toBeNull()
    expect(container.querySelector('form button[type="submit"]')?.textContent).toContain('Entrar')
  })

  it('uses the returned session in memory after sign-in without persisting the JWT', async () => {
    const session = {
      accessToken: 'temporary-jwt', tokenType: 'Bearer', expiresInSeconds: 900,
      user: { id: 'd1847e1b-d03f-422e-ad9a-f9fa9e2c1ef0', username: 'operator', role: 'USER' },
    }
    let submittedBody: string | undefined
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).endsWith('/api/v1/auth/login')) {
        submittedBody = String(init?.body)
        return new Response(JSON.stringify(session), { status: 200 })
      }
      return new Response(JSON.stringify({ items: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    act(() => root?.render(<App />))

    const username = container.querySelector<HTMLInputElement>('input[name="username"]')!
    const password = container.querySelector<HTMLInputElement>('input[name="password"]')!
    username.value = 'operator'
    password.value = 'private-passphrase'
    await act(async () => {
      container?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => window.setTimeout(resolve, 0))
    })

    expect(container.querySelector('h1')?.textContent).toContain('Explora el catálogo')
    expect(submittedBody).toBe(JSON.stringify({ username: 'operator', password: 'private-passphrase' }))
    expect(window.localStorage.getItem('accessToken')).toBeNull()
    const productCall = fetchMock.mock.calls.find(([input]) => String(input).includes('/api/v1/products'))
    expect(new Headers(productCall?.[1]?.headers).get('Authorization')).toBe('Bearer temporary-jwt')
  })
})
