import type { AccessTokenResponse, ApiProblem, LabOrder, OrderPage, ProductPage } from './contracts'

const origins = {
  auth: import.meta.env.VITE_LAB_AUTH_API_URL ?? (import.meta.env.DEV ? '/lab-api/auth' : 'http://127.0.0.1:18081'),
  products: import.meta.env.VITE_LAB_PRODUCTS_API_URL ?? (import.meta.env.DEV ? '/lab-api/products' : 'http://127.0.0.1:18082'),
  orders: import.meta.env.VITE_LAB_ORDERS_API_URL ?? (import.meta.env.DEV ? '/lab-api/orders' : 'http://127.0.0.1:18083'),
}

export class LabApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly correlationId?: string,
  ) {
    super(message)
    this.name = 'LabApiError'
  }
}

export function correlationId(): string {
  return crypto.randomUUID()
}

export function idempotencyKey(): string {
  return crypto.randomUUID().replaceAll('-', '')
}

async function request<T>(base: string, path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  headers.set('X-Correlation-Id', correlationId())
  if (init.body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    const target = base.startsWith('/')
      ? new URL(`${base}${path}`, window.location.origin)
      : new URL(path, `${base.replace(/\/$/, '')}/`)
    response = await fetch(target, { ...init, headers })
  } catch {
    throw new LabApiError('No se pudo conectar con el servicio. Intenta nuevamente.', 0)
  }

  if (!response.ok) {
    let problem: ApiProblem = {}
    try {
      problem = (await response.json()) as ApiProblem
    } catch {
      // Do not expose raw server output when it is not a problem response.
    }
    throw new LabApiError(
      problem.detail || problem.title || friendlyStatus(response.status),
      response.status,
      problem.code,
      problem.correlationId || response.headers.get('X-Correlation-Id') || undefined,
    )
  }

  return (await response.json()) as T
}

function friendlyStatus(status: number): string {
  if (status === 401) return 'Tu sesión venció. Inicia sesión nuevamente.'
  if (status === 403) return 'Tu cuenta no tiene permiso para esta acción.'
  if (status === 404) return 'No encontramos el recurso solicitado.'
  if (status === 409) return 'La solicitud entra en conflicto con una operación anterior.'
  if (status === 503) return 'Un servicio del laboratorio no está disponible.'
  return 'Ocurrió un error al procesar la solicitud.'
}

export const labApi = {
  login(username: string, password: string): Promise<AccessTokenResponse> {
    return request(origins.auth, '/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    })
  },
  listProducts(token: string, page = 0): Promise<ProductPage> {
    return request(origins.products, `/api/v1/products?page=${page}&size=20`, {}, token)
  },
  createOrder(token: string, items: { productId: string; quantity: number }[], key: string): Promise<LabOrder> {
    return request(origins.orders, '/api/v1/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ items }),
    }, token)
  },
  listOrders(token: string, page = 0): Promise<OrderPage> {
    return request(origins.orders, `/api/v1/orders?page=${page}&size=20`, {}, token)
  },
  getOrder(token: string, id: string): Promise<LabOrder> {
    return request(origins.orders, `/api/v1/orders/${encodeURIComponent(id)}`, {}, token)
  },
}
