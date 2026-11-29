import { randomUUID } from 'node:crypto'
import { expect, request, test, type APIRequestContext, type Page } from '@playwright/test'

const username = process.env.AIOPS_E2E_USERNAME
const password = process.env.AIOPS_E2E_PASSWORD
const incidentFlowEnabled = process.env.AIOPS_E2E_INCIDENT_FLOW === '1'
const prometheusFixtureUrl = 'http://127.0.0.1:9090/__test/state'

type IncidentStatusEvent = {
  type: 'incident.status.v1'
  schemaVersion: 1
  incidentId: string
  correlationId: string
  occurredAt: string
  payload: { status: 'DETECTADO' | 'EN_DIAGNOSTICO' | 'PENDIENTE_APROBACION' | 'EN_RECUPERACION' | 'RESUELTO' | 'FALLIDO' }
}

type IncidentPageResponse = {
  items: Array<{ id: string; serviceId: string; status: string }>
}

type NotificationPageResponse = {
  items: Array<{ id: string; incidentId: string; read: boolean }>
  unreadCount: number
}

declare global {
  interface Window {
    __aiopsTestSockets?: WebSocket[]
  }
}

async function setFixtureState(page: Page, state: 'UP' | 'DOWN') {
  const response = await page.request.post(prometheusFixtureUrl, { data: { state } })
  expect(response.ok()).toBeTruthy()
}

async function getNotifications(api: APIRequestContext, token: string) {
  const response = await api.get('http://127.0.0.1:8080/api/v1/notifications?page=0&size=100', {
    headers: { authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}` },
  })
  expect(response.status()).toBe(200)
  return await response.json() as NotificationPageResponse
}

test('Rust delivers a typed incident event and the React client reconnects and reloads resolved state', async ({ page }) => {
  test.skip(!incidentFlowEnabled, 'Set AIOPS_E2E_INCIDENT_FLOW=1 to enable the controlled incident flow.')
  test.skip(!username || !password, 'Set ephemeral AIOPS_E2E_USERNAME and AIOPS_E2E_PASSWORD values.')

  const receivedEvents: IncidentStatusEvent[] = []
  const ticketValues: string[] = []
  let bearerForReadback: string | undefined
  let adminCsrfToken: string | undefined
  let operatorApi: APIRequestContext | undefined
  let incidentListRequests = 0
  let incidentListResponses = 0
  let resolvedIncidentListResponses = 0
  let currentIncidentId: string | undefined
  let reconnectTicketGateArmed = false
  let reconnectTicketBlocked = false
  let ticketRouteRequests = 0
  let websocketConnections = 0
  const ticketResponseStatuses: number[] = []
  const pageErrorNames: string[] = []

  let markSecondTicketSeen!: () => void
  const secondTicketSeen = new Promise<void>((resolve) => { markSecondTicketSeen = resolve })
  let releaseSecondTicket!: () => void
  const secondTicketGate = new Promise<void>((resolve) => { releaseSecondTicket = resolve })

  await page.addInitScript(() => {
    const nativeWebSocket = window.WebSocket
    const observedSockets: WebSocket[] = []
    const observedWebSocket = new Proxy(nativeWebSocket, {
      construct(target, argumentsList) {
        const socket = Reflect.construct(target, argumentsList) as WebSocket
        // Vite also opens an HMR socket; track only the application event stream.
        if (new URL(String(argumentsList[0]), window.location.href).pathname === '/api/v1/events/incidents') {
          observedSockets.push(socket)
        }
        return socket
      },
    })
    window.__aiopsTestSockets = observedSockets
    window.WebSocket = observedWebSocket
  })

  await page.route('**/api/v1/events/tickets', async (route) => {
    ticketRouteRequests += 1
    if (reconnectTicketGateArmed && !reconnectTicketBlocked) {
      reconnectTicketBlocked = true
      markSecondTicketSeen()
      await secondTicketGate
    }
    await route.continue()
  })

  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/incidents' && request.method() === 'GET') {
      incidentListRequests += 1
      bearerForReadback ??= request.headers().authorization
    }
  })

  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path === '/api/v1/events/tickets') ticketResponseStatuses.push(response.status())
    if (path === '/api/v1/events/tickets' && response.status() === 201) {
      void response.json().then((body: { ticket?: unknown }) => {
        if (typeof body.ticket === 'string') ticketValues.push(body.ticket)
      }).catch(() => undefined)
    }
    if (path === '/api/v1/auth/csrf' && response.status() === 200) {
      void response.json().then((body: { token?: unknown }) => {
        if (typeof body.token === 'string') adminCsrfToken = body.token
      }).catch(() => undefined)
    }
    if (path === '/api/v1/incidents' && response.status() === 200) {
      incidentListResponses += 1
      void response.json().then((body: IncidentPageResponse) => {
        if (body.items.some((incident) => incident.id === currentIncidentId && incident.status === 'RESUELTO')) {
          resolvedIncidentListResponses += 1
        }
      }).catch(() => undefined)
    }
  })

  page.on('pageerror', (error) => pageErrorNames.push(error.name))

  page.on('websocket', (socket) => {
    websocketConnections += 1
    socket.on('framereceived', (frame) => {
      const payload = typeof frame.payload === 'string' ? frame.payload : String(frame.payload)
      try {
        const event = JSON.parse(payload) as IncidentStatusEvent
        if (event.type === 'incident.status.v1') receivedEvents.push(event)
      } catch {
        // Ignore non-JSON or unrelated frames; the assertion below requires the contract event.
      }
    })
  })

  try {
    await setFixtureState(page, 'UP')
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
    await page.getByLabel('Usuario').fill(username!)
    await page.getByLabel('Contraseña').fill(password!)
    await page.getByRole('button', { name: 'Entrar' }).click()

    await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible()
    await expect(page.getByText('Eventos en vivo', { exact: true })).toBeVisible()
    await expect.poll(() => ticketValues.length).toBeGreaterThan(0)
    await page.waitForFunction(() => window.__aiopsTestSockets?.some((socket) => socket.readyState === WebSocket.OPEN) === true)
    const activeSocketBeforeClose = await page.evaluate(() => window.__aiopsTestSockets?.findIndex((socket) => socket.readyState === WebSocket.OPEN) ?? -1)
    expect(activeSocketBeforeClose).toBeGreaterThanOrEqual(0)
    expect(await page.evaluate((index) => window.__aiopsTestSockets?.[index]?.protocol, activeSocketBeforeClose)).toBe('aiops.events.v1')

    await page.getByRole('link', { name: 'Incidentes', exact: true }).click()
    await expect(page.getByRole('heading', { level: 2, name: 'Incidentes', exact: true })).toBeVisible()

    await setFixtureState(page, 'DOWN')
    await expect.poll(() => receivedEvents.some((event) => event.payload?.status === 'DETECTADO')).toBeTruthy()
    const detectedEvent = receivedEvents.find((event) => event.payload.status === 'DETECTADO')!
    currentIncidentId = detectedEvent.incidentId
    expect(Object.keys(detectedEvent).sort()).toEqual(['correlationId', 'incidentId', 'occurredAt', 'payload', 'schemaVersion', 'type'])
    expect(Object.keys(detectedEvent.payload).sort()).toEqual(['status'])
    expect(detectedEvent.type).toBe('incident.status.v1')
    expect(detectedEvent.schemaVersion).toBe(1)
    expect(detectedEvent.payload.status).toBe('DETECTADO')
    expect(detectedEvent.incidentId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(detectedEvent.correlationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(Number.isNaN(Date.parse(detectedEvent.occurredAt))).toBe(false)
    const currentIncidentLink = page.getByRole('main').locator(`a[href="/incidents/${detectedEvent.incidentId}"]`)
    const currentIncidentCard = page.getByRole('main').locator('.incident-card').filter({
      has: page.locator(`a[href="/incidents/${detectedEvent.incidentId}"]`),
    })
    await expect(currentIncidentLink).toHaveText('Productos no responde')
    await expect(currentIncidentLink).toBeVisible()
    await expect(currentIncidentCard.getByText('DETECTADO', { exact: true })).toBeVisible()

    const ticketCountBeforeReconnect = ticketValues.length
    const socketCountBeforeReconnect = await page.evaluate(() => window.__aiopsTestSockets?.length ?? 0)
    reconnectTicketGateArmed = true
    await page.evaluate((index) => window.__aiopsTestSockets?.[index]?.close(4001, 'controlled reconnect check'), activeSocketBeforeClose)
    await expect(page.getByText('Reconectando', { exact: true })).toBeVisible()
    await secondTicketSeen
    expect(reconnectTicketBlocked).toBe(true)

    await setFixtureState(page, 'UP')
    await expect.poll(async () => {
      if (!bearerForReadback) return false
      const response = await page.context().request.get('http://127.0.0.1:8080/api/v1/incidents?page=0&size=100', {
        headers: { authorization: bearerForReadback },
      })
      if (!response.ok()) return false
      const body = await response.json() as IncidentPageResponse
      return body.items.some((incident) => incident.serviceId === 'microservices-products' && incident.id === detectedEvent.incidentId && incident.status === 'RESUELTO')
    }, { timeout: 20_000 }).toBe(true)
    expect(receivedEvents.some((event) => event.incidentId === detectedEvent.incidentId && event.payload.status === 'RESUELTO')).toBe(false)

    const listRequestsBeforeReconnect = incidentListRequests
    releaseSecondTicket()
    await expect.poll(() => page.evaluate((start) => window.__aiopsTestSockets?.findIndex((socket, index) => index >= start && socket.readyState === WebSocket.OPEN) ?? -1, socketCountBeforeReconnect)).toBeGreaterThanOrEqual(0)
    await expect.poll(() => ticketValues.length).toBeGreaterThan(ticketCountBeforeReconnect)
    expect(ticketValues[ticketValues.length - 1] !== ticketValues[ticketCountBeforeReconnect - 1]).toBe(true)
    await expect(page.getByText('Eventos en vivo', { exact: true })).toBeVisible()
    await expect.poll(() => incidentListRequests).toBeGreaterThan(listRequestsBeforeReconnect)
    await expect.poll(() => incidentListResponses).toBeGreaterThan(0)
    await expect.poll(() => resolvedIncidentListResponses).toBeGreaterThan(0)
    await expect(currentIncidentCard.getByText('RESUELTO', { exact: true })).toBeVisible()

    await expect.poll(() => typeof adminCsrfToken === 'string' && adminCsrfToken.length > 0).toBe(true)
    expect(bearerForReadback).toBeTruthy()

    const operatorUsername = `e2e-${randomUUID()}`
    const operatorPassword = `${randomUUID()}Aa1!`
    const createOperator = await page.context().request.post('http://127.0.0.1:8080/api/v1/auth/users', {
      headers: { authorization: bearerForReadback!, 'x-csrf-token': adminCsrfToken! },
      data: { username: operatorUsername, password: operatorPassword, role: 'OPERADOR' },
    })
    expect(createOperator.status()).toBe(201)

    const adminNotificationsBefore = await getNotifications(page.context().request, bearerForReadback!)
    const targetNotification = adminNotificationsBefore.items.find((item) => item.incidentId === detectedEvent.incidentId)
    expect(targetNotification?.read).toBe(false)

    operatorApi = await request.newContext()
    const operatorCsrfResponse = await operatorApi.get('http://127.0.0.1:8080/api/v1/auth/csrf')
    expect(operatorCsrfResponse.status()).toBe(200)
    const operatorCsrfBody = await operatorCsrfResponse.json() as { token: string }
    const operatorLogin = await operatorApi.post('http://127.0.0.1:8080/api/v1/auth/login', {
      headers: { 'x-csrf-token': operatorCsrfBody.token },
      data: { username: operatorUsername, password: operatorPassword },
    })
    expect(operatorLogin.status()).toBe(200)
    const operatorSession = await operatorLogin.json() as { accessToken: string; role: string }
    expect(operatorSession.role).toBe('OPERADOR')

    const operatorNotificationsBefore = await getNotifications(operatorApi, operatorSession.accessToken)
    const operatorCopyBefore = operatorNotificationsBefore.items.find((item) => item.id === targetNotification?.id)
    expect(operatorCopyBefore?.read).toBe(false)

    const adminMarkRead = await page.context().request.put(`http://127.0.0.1:8080/api/v1/notifications/${targetNotification!.id}/read`, {
      headers: { authorization: bearerForReadback!, 'x-csrf-token': adminCsrfToken! },
    })
    expect(adminMarkRead.status()).toBe(204)
    const adminNotificationsAfter = await getNotifications(page.context().request, bearerForReadback!)
    const adminCopyAfter = adminNotificationsAfter.items.find((item) => item.id === targetNotification!.id)
    expect(adminCopyAfter?.read).toBe(true)

    const operatorNotificationsAfterAdminRead = await getNotifications(operatorApi, operatorSession.accessToken)
    const operatorCopyAfterAdminRead = operatorNotificationsAfterAdminRead.items.find((item) => item.id === targetNotification!.id)
    expect(operatorCopyAfterAdminRead?.read).toBe(false)

    const operatorMarkRead = await operatorApi.put(`http://127.0.0.1:8080/api/v1/notifications/${targetNotification!.id}/read`, {
      headers: { authorization: `Bearer ${operatorSession.accessToken}`, 'x-csrf-token': operatorCsrfBody.token },
    })
    expect(operatorMarkRead.status()).toBe(204)
    const operatorNotificationsAfter = await getNotifications(operatorApi, operatorSession.accessToken)
    const operatorCopyAfter = operatorNotificationsAfter.items.find((item) => item.id === targetNotification!.id)
    expect(operatorCopyAfter?.read).toBe(true)
    const adminNotificationsAfterOperatorRead = await getNotifications(page.context().request, bearerForReadback!)
    const adminCopyAfterOperatorRead = adminNotificationsAfterOperatorRead.items.find((item) => item.id === targetNotification!.id)
    expect(adminCopyAfterOperatorRead?.read).toBe(true)
  } catch (error) {
    const socketReadyStates = await page.evaluate(() => window.__aiopsTestSockets?.map((socket) => socket.readyState) ?? []).catch(() => [])
    await test.info().attach('incident-reconnect-sanitized-diagnostics.json', {
      contentType: 'application/json',
      body: JSON.stringify({
        ticketRouteRequests,
        ticketResponseStatuses,
        ticketResponseCount: ticketValues.length,
        websocketConnections,
        socketReadyStates,
        pageErrorNames,
      }),
    })
    throw error
  } finally {
    await operatorApi?.dispose().catch(() => undefined)
    releaseSecondTicket()
    await setFixtureState(page, 'UP').catch(() => undefined)
    await page.unroute('**/api/v1/events/tickets').catch(() => undefined)
  }
})
