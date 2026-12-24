import { expect, test } from '@playwright/test'

const username = process.env.AIOPS_E2E_USERNAME
const password = process.env.AIOPS_E2E_PASSWORD

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const dimensions = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
  }))
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
}

test('authenticates against the Rust AIOps runtime, connects WebSocket, and renders the five views', async ({ page }) => {
  test.skip(!username || !password, 'Set ephemeral AIOPS_E2E_USERNAME and AIOPS_E2E_PASSWORD values.')

  const apiResponses: Array<{ path: string; status: number }> = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.pathname.startsWith('/api/v1/')) apiResponses.push({ path: url.pathname, status: response.status() })
  })

  await page.goto('/')
  await expectNoHorizontalOverflow(page)
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
  await page.getByLabel('Usuario').fill(username!)
  await page.getByLabel('Contraseña').fill(password!)
  await page.getByRole('button', { name: 'Entrar' }).click()

  await expect(page.getByRole('heading', { name: 'Inicio' })).toBeVisible()
  await expect(page.getByText('Eventos en vivo')).toBeVisible()
  await expectNoHorizontalOverflow(page)

  for (const [label, heading] of [
    ['Servicios', 'Servicios'],
    ['Incidentes', 'Incidentes'],
    ['Reglas', 'Reglas'],
    ['Ajustes', 'Ajustes'],
  ] as const) {
    await page.getByRole('link', { name: label, exact: true }).click()
    await expect(page.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  }

  await page.getByRole('button', { name: /Notificaciones/ }).click()
  await expect(page.getByRole('heading', { name: 'Notificaciones', exact: true })).toBeVisible()
  await expect(page.getByText('No hay notificaciones.')).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Ajustes', exact: true })).toBeVisible()
  await expect(page.getByText('Eventos en vivo')).toBeVisible()
  await expectNoHorizontalOverflow(page)

  expect(apiResponses.filter((response) => response.status >= 400)).toEqual([
    { path: '/api/v1/auth/refresh', status: 401 },
  ])
  expect(apiResponses).toContainEqual({ path: '/api/v1/auth/refresh', status: 200 })
  expect(apiResponses.map((response) => response.path)).toEqual(expect.arrayContaining([
    '/api/v1/auth/csrf',
    '/api/v1/auth/login',
    '/api/v1/auth/refresh',
    '/api/v1/events/tickets',
    '/api/v1/observability/overview',
    '/api/v1/services',
    '/api/v1/incidents',
    '/api/v1/rules',
    '/api/v1/rules/assessment',
    '/api/v1/notifications',
  ]))
})
