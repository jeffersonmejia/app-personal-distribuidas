import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/lab-api/auth': {
          target: environment.LAB_AUTH_PROXY_TARGET ?? 'http://127.0.0.1:18280',
          rewrite: (path) => path.replace(/^\/lab-api\/auth/, ''),
        },
        '/lab-api/products': {
          target: environment.LAB_PRODUCTS_PROXY_TARGET ?? 'http://127.0.0.1:18280',
          rewrite: (path) => path.replace(/^\/lab-api\/products/, ''),
        },
        '/lab-api/orders': {
          target: environment.LAB_ORDERS_PROXY_TARGET ?? 'http://127.0.0.1:18280',
          rewrite: (path) => path.replace(/^\/lab-api\/orders/, ''),
        },
      },
    },
    test: { environment: 'happy-dom', restoreMocks: true },
  }
})
