import { expect, test } from '@playwright/test'

const username = process.env.AIOPS_E2E_USERNAME
const password = process.env.AIOPS_E2E_PASSWORD

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const dimensions = await page.evaluate(() => ({
    viewportWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
  }))
  expect(dimensions.documentWidth).toBeLessThanOrEqual(dimensions.viewportWidth)
}

async function expectThemeContrast(page: import('@playwright/test').Page, scheme: 'light' | 'dark') {
  const result = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement)
    const parse = (value: string) => {
      const color = value.trim()
      const hex = color.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]
      if (hex) {
        const expanded = hex.length === 3 ? [...hex].map((digit) => `${digit}${digit}`).join('') : hex
        return [0, 2, 4].map((offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16))
      }
      const channels = color.match(/[\d.]+/g)
      if (!channels || channels.length < 3) return null
      return channels.slice(0, 3).map(Number)
    }
    const luminance = (color: number[]) => {
      const channels = color.map((channel) => {
        const normalized = channel / 255
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
    }
    const pairs = [
      ['surface', 'on-surface'],
      ['surface', 'on-surface-variant'],
      ['primary', 'on-primary'],
      ['secondary-container', 'on-secondary-container'],
    ] as const
    return {
      scheme: document.documentElement.dataset.colorScheme,
      ratios: pairs.map(([background, foreground]) => {
      const backgroundRgb = parse(root.getPropertyValue(`--md-sys-color-${background}`))
      const foregroundRgb = parse(root.getPropertyValue(`--md-sys-color-${foreground}`))
      if (!backgroundRgb || !foregroundRgb) return { pair: `${foreground}/${background}`, ratio: 0 }
      const values = [luminance(backgroundRgb), luminance(foregroundRgb)].sort((left, right) => right - left)
      return { pair: `${foreground}/${background}`, ratio: (values[0] + 0.05) / (values[1] + 0.05) }
      }),
    }
  })
  expect(result.scheme).toBe(scheme)
  for (const pair of result.ratios) expect(pair.ratio, `${scheme} ${pair.pair}`).toBeGreaterThanOrEqual(4.5)
}

async function signIn(page: import('@playwright/test').Page) {
  test.skip(!username || !password, 'Set ephemeral AIOPS_E2E_USERNAME and AIOPS_E2E_PASSWORD values.')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible()
  await page.getByLabel('Usuario').fill(username!)
  await page.getByLabel('Contraseña').fill(password!)
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Inicio', exact: true })).toBeVisible()
}

test('keyboard navigation, contrast tokens and mobile layout cover the five client views', async ({ page }) => {
  await signIn(page)

  const themeToggle = page.getByRole('button', { name: 'Tema oscuro' })
  if (await themeToggle.getAttribute('aria-pressed') === 'true') await themeToggle.click()
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'light')

  // A document navigation gives the browser a fresh sequential-focus start.
  // This verifies the first Tab stop directly instead of assuming blur resets it.
  await page.goto('/services')
  await expect(page.getByRole('heading', { level: 2, name: 'Servicios', exact: true })).toBeVisible()
  await page.keyboard.press('Tab')
  const skipLink = page.getByRole('link', { name: 'Saltar al contenido principal' })
  await expect(skipLink).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  expect(await page.getByRole('main').evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe('none')
  await expectNoHorizontalOverflow(page)
  await expectThemeContrast(page, 'light')

  await themeToggle.click()
  await expect(themeToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark')
  await expectThemeContrast(page, 'dark')

  for (const [label, title] of [
    ['Inicio', 'Inicio'],
    ['Servicios', 'Servicios'],
    ['Incidentes', 'Incidentes'],
    ['Ajustes', 'Ajustes'],
    ['IA', 'IA'],
  ] as const) {
    const navigationLink = page.getByRole('link', { name: label, exact: true })
    await navigationLink.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 2, name: title, exact: true })).toBeVisible()
    await expect(navigationLink).toHaveAttribute('aria-current', 'page')
    if (label === 'Servicios') {
      await expect(page.getByRole('heading', { name: 'Exploración accesible' })).toBeVisible()
    }
    if (label === 'Incidentes') {
      await expect(page.getByLabel('Filtrar por estado')).toBeVisible()
    }
    await expectNoHorizontalOverflow(page)
  }

  await expect(page.getByRole('heading', { name: 'Predicción en los próximos 60 segundos' })).toBeVisible()
  const notificationTrigger = page.getByRole('button', { name: /Notificaciones/ })
  await notificationTrigger.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: 'Historial de notificaciones' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Historial de notificaciones' })).toHaveCount(0)
  await expect(notificationTrigger).toBeFocused()
})

test('incident detail is navigable and named when backed by an observed incident', async ({ page }) => {
  await signIn(page)
  await page.getByRole('link', { name: 'Incidentes', exact: true }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'Incidentes', exact: true })).toBeVisible()

  const observedIncident = page.getByRole('main').locator('a[href^="/incidents/"]').first()
  if (process.env.AIOPS_E2E_INCIDENT_FLOW === '1') {
    await expect(observedIncident).toBeVisible()
  } else if (await observedIncident.count() === 0) {
    test.skip(true, 'No hay incidentes reales observados para recorrer su detalle en este runtime.')
  }
  await observedIncident.click()
  await expect(page.getByRole('heading', { level: 2, name: 'Incidente', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 3, name: 'Cronología', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Volver a incidentes' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
})
