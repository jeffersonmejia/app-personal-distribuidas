import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './specs',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: 'line',
  use: {
    baseURL: process.env.AIOPS_E2E_BASE_URL ?? 'http://127.0.0.1:5173',
    browserName: 'chromium',
    headless: true,
    trace: 'off',
    screenshot: 'off',
    ...(process.env.AIOPS_E2E_VIEWPORT_WIDTH && process.env.AIOPS_E2E_VIEWPORT_HEIGHT
      ? { viewport: {
          width: Number(process.env.AIOPS_E2E_VIEWPORT_WIDTH),
          height: Number(process.env.AIOPS_E2E_VIEWPORT_HEIGHT),
        } }
      : {}),
  },
})
