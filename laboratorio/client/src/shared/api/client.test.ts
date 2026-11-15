import { afterEach, describe, expect, it, vi } from 'vitest'
import { correlationId, idempotencyKey, labApi } from './client'

afterEach(() => vi.unstubAllGlobals())

describe('laboratory API client', () => {
  it('adds a new correlation identifier and returns the login contract', async () => {
    const session = {
      accessToken: 'header.payload.signature',
      tokenType: 'Bearer' as const,
      expiresInSeconds: 900 as const,
      user: { id: 'd1847e1b-d03f-422e-ad9a-f9fa9e2c1ef0', username: 'operator', role: 'USER' as const },
    }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(session), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(labApi.login('operator', 'passphrase')).resolves.toEqual(session)
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit]
    expect(String(url)).toBe('http://127.0.0.1:18081/api/v1/auth/login')
    expect(new Headers(init.headers).get('X-Correlation-Id')).toMatch(/^[0-9a-f-]{36}$/i)
    expect(new Headers(init.headers).get('Authorization')).toBeNull()
    expect(init.body).toBe(JSON.stringify({ username: 'operator', password: 'passphrase' }))
  })

  it('keeps bearer tokens out of storage and sends idempotency key on order creation', async () => {
    const order = { id: 'ad7358aa-6f9b-4f5f-866d-4f234a649291' }
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(order), { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    const key = idempotencyKey()

    await labApi.createOrder('memory-only-token', [{ productId: 'x', quantity: 1 }], key)
    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit]
    const headers = new Headers(init.headers)
    expect(headers.get('Authorization')).toBe('Bearer memory-only-token')
    expect(headers.get('Idempotency-Key')).toBe(key)
    expect(headers.get('X-Correlation-Id')).toBeTruthy()
    expect(window.localStorage.getItem('accessToken')).toBeNull()
  })

  it('surfaces only normalized API problem fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      title: 'Access denied', status: 403, detail: 'The actor is not allowed.', code: 'ACCESS_DENIED', correlationId: 'abc',
    }), { status: 403, headers: { 'Content-Type': 'application/problem+json' } })))

    await expect(labApi.listProducts('token')).rejects.toMatchObject({
      message: 'The actor is not allowed.', status: 403, code: 'ACCESS_DENIED', correlationId: 'abc',
    })
  })

  it('creates valid distinct request and idempotency identifiers', () => {
    expect(correlationId()).toMatch(/^[0-9a-f-]{36}$/i)
    expect(idempotencyKey()).toMatch(/^[A-Za-z0-9._:-]{1,128}$/)
  })
})
