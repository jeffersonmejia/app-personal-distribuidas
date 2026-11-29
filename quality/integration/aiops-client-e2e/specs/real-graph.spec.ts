import { expect, test } from '@playwright/test'

const enabled = process.env.AIOPS_E2E_REAL_GRAPH === '1'
const username = process.env.AIOPS_E2E_USERNAME
const password = process.env.AIOPS_E2E_PASSWORD
const apiBaseUrl = 'http://127.0.0.1:8080'
const requiredMicroservicesServices = [
  'microservices-auth',
  'microservices-products',
  'microservices-orders',
] as const

type ServiceNode = {
  id: string
  name: string
  kind: 'APPLICATION' | 'SERVICE' | 'DATABASE'
  state: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN'
  observedAt: string | null
  requestsPerSecond: number | null
  httpP50Milliseconds: number | null
  httpP95Milliseconds: number | null
  httpP99Milliseconds: number | null
  http5xxRate: number | null
  processCpuUsageRatio: number | null
  systemMemoryUsageRatio: number | null
  jvmHeapUsageRatio: number | null
}

type ServiceEdge = {
  source: string
  target: string
  relation: 'CALLS' | 'PERSISTS_TO' | 'SCRAPES'
}

type ServiceTopology = {
  observedAt: string | null
  nodes: ServiceNode[]
  edges: ServiceEdge[]
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function expectRatio(value: number | null, label: string) {
  expect(value, `${label} must be measured`).not.toBeNull()
  expect(Number.isFinite(value), `${label} must be finite`).toBe(true)
  expect(value).toBeGreaterThanOrEqual(0)
  expect(value).toBeLessThanOrEqual(1)
}

function expectNonNegative(value: number | null, label: string) {
  expect(value, `${label} must be measured`).not.toBeNull()
  expect(Number.isFinite(value), `${label} must be finite`).toBe(true)
  expect(value).toBeGreaterThanOrEqual(0)
}

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const dimensions = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }))
  expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport)
}

test('authenticated services view shows fresh lab metrics and the configured Orders-to-Products CALLS edge', async ({ page }) => {
  test.skip(!enabled, 'Set AIOPS_E2E_REAL_GRAPH=1 in the real-signals runner to enable this E2E.')
  test.skip(!username || !password, 'Set ephemeral AIOPS_E2E_USERNAME and AIOPS_E2E_PASSWORD values.')

  test.info().annotations.push({
    type: 'graph-semantics',
    description: 'The edge assertion verifies the declared read-only topology in the API. It does not claim automatic discovery or request-trace validation.',
  })

  let bearer: string | undefined
  let refreshGateArmed = false
  let pausedRefreshCount = 0
  let releaseRefreshGate!: () => void
  const refreshGate = new Promise<void>((resolve) => { releaseRefreshGate = resolve })
  const permittedServicesInFlight = new Set<import('@playwright/test').Request>()
  type TopologySnapshot = { status: number; authorization?: string; body: ServiceTopology }
  let latestTopologySnapshot: TopologySnapshot | undefined
  const topologyCaptures: Promise<void>[] = []
  let resolveFirstTopologyResponse!: () => void
  const firstTopologyResponse = new Promise<void>((resolve) => {
    resolveFirstTopologyResponse = resolve
  })

  await page.route('**/api/v1/services', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname !== '/api/v1/services' || route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    if (refreshGateArmed) {
      pausedRefreshCount += 1
      await refreshGate
    }
    await route.continue()
  })

  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname === '/api/v1/services') {
      if (!refreshGateArmed) permittedServicesInFlight.add(request)
      const authorization = request.headers().authorization
      if (authorization?.startsWith('Bearer ')) bearer = authorization
    }
  })
  const clearPermittedRequest = (request: import('@playwright/test').Request) => {
    if (new URL(request.url()).pathname === '/api/v1/services') {
      permittedServicesInFlight.delete(request)
    }
  }
  page.on('requestfinished', clearPermittedRequest)
  page.on('requestfailed', clearPermittedRequest)
  page.on('response', (response) => {
    if (new URL(response.url()).pathname !== '/api/v1/services') return
    // Freeze subsequent browser refreshes after this same response is consumed by React.
    refreshGateArmed = true
    const capture = response.json().then((body: ServiceTopology) => {
      latestTopologySnapshot = {
        status: response.status(),
        authorization: response.request().headers().authorization,
        body,
      }
      resolveFirstTopologyResponse()
    }).catch(() => {
      latestTopologySnapshot = {
        status: response.status(),
        authorization: response.request().headers().authorization,
        body: { observedAt: null, nodes: [], edges: [] },
      }
      resolveFirstTopologyResponse()
    })
    topologyCaptures.push(capture)
  })

  try {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
    await page.getByLabel('Usuario').fill(username!)
    await page.getByLabel('Contraseña').fill(password!)
    await page.getByRole('button', { name: 'Entrar' }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Inicio', exact: true })).toBeVisible()

    await page.getByRole('link', { name: 'Servicios', exact: true }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Servicios', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Exploración accesible' })).toBeVisible()
    await expect.poll(() => Boolean(
      bearer?.startsWith('Bearer ') && bearer.length > 'Bearer '.length,
    )).toBe(true)

    await firstTopologyResponse
    await expect.poll(() => pausedRefreshCount, { timeout: 8_000 }).toBeGreaterThan(0)
    await expect.poll(() => permittedServicesInFlight.size).toBe(0)
    await Promise.all(topologyCaptures)
    const snapshot = latestTopologySnapshot!
    expect(snapshot.status).toBe(200)
    expect(Boolean(bearer && snapshot.authorization === bearer)).toBe(true)
    const topology = snapshot.body

    const services = new Map(topology.nodes.map((service) => [service.id, service]))
    const now = Date.now()
    for (const serviceId of requiredMicroservicesServices) {
      const service = services.get(serviceId)
      expect(service, `API must include ${serviceId}`).toBeDefined()
      expect(service!.kind).toBe('SERVICE')
      expect(service!.observedAt, `${serviceId} needs a real observation timestamp`).not.toBeNull()
      const observedAt = Date.parse(service!.observedAt!)
      expect(Number.isFinite(observedAt), `${serviceId} observedAt must parse`).toBe(true)
      expect(now - observedAt, `${serviceId} observation must be fresh`).toBeGreaterThanOrEqual(-1_000)
      expect(now - observedAt, `${serviceId} observation must be fresh`).toBeLessThanOrEqual(15_000)
      expectNonNegative(service!.requestsPerSecond, `${serviceId} RPS`)
      expectRatio(service!.processCpuUsageRatio, `${serviceId} CPU`)
      expectRatio(service!.systemMemoryUsageRatio, `${serviceId} RAM`)
      expectRatio(service!.jvmHeapUsageRatio, `${serviceId} JVM heap`)
    }

    const orders = services.get('microservices-orders')!
    const products = services.get('microservices-products')!
    expect(topology.edges).toContainEqual({
      source: orders.id,
      target: products.id,
      relation: 'CALLS',
    })

    const alternative = page.getByRole('region', { name: 'Exploración accesible' })
    const ordersButton = alternative.getByRole('button', {
      name: new RegExp(`^${escapeRegExp(orders.name)} — `),
    })
    await ordersButton.focus()
    await page.keyboard.press('Enter')
    await expect(ordersButton).toHaveAttribute('aria-pressed', 'true')

    const ordersCard = page.locator('.service-node').filter({
      has: page.getByText(orders.name, { exact: true }),
    }).first()
    await expect(ordersCard.locator('.node-metrics dd').nth(0)).toHaveText(orders.requestsPerSecond!.toFixed(2))
    await expect(ordersCard.locator('.node-metrics dd').nth(5)).toHaveText(`${(orders.systemMemoryUsageRatio! * 100).toFixed(1)}%`)

    const serviceDetail = page.getByRole('complementary')
    await expect(serviceDetail.getByRole('heading', { name: orders.name, exact: true })).toBeVisible()
    await expect(serviceDetail.getByText(`CPU: ${(orders.processCpuUsageRatio! * 100).toFixed(1)}%`, { exact: true })).toBeVisible()
    await expect(serviceDetail.getByText(`Heap JVM: ${(orders.jvmHeapUsageRatio! * 100).toFixed(1)}%`, { exact: true })).toBeVisible()
    const localizedObservedAt = await page.evaluate((value) => new Date(value).toLocaleString(), orders.observedAt!)
    await expect(serviceDetail.getByText(`Última observación: ${localizedObservedAt}`, { exact: true })).toBeVisible()

    const relationRow = alternative.locator('li').filter({
      has: page.getByText(orders.name, { exact: true }),
    }).filter({ has: page.getByText(products.name, { exact: true }) })
    await expect(relationRow).toContainText('calls')
    await expect(relationRow.getByText(orders.name, { exact: true })).toBeVisible()
    await expect(relationRow.getByText(products.name, { exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  } finally {
    releaseRefreshGate()
  }
})
