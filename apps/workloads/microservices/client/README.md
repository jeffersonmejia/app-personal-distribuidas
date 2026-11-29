# Microservices client

Mobile-first React client for the Microservices Auth, Products and Orders APIs. It implements login, product browsing, order creation and the authenticated user's order history from the versioned OpenAPI contracts.

The access JWT lives only in React memory and is discarded on refresh or sign-out. Product and order requests send a fresh `X-Correlation-Id`; order creation sends an `Idempotency-Key` that is retained across retries until the cart changes or the order succeeds.

The Vite development server binds to `127.0.0.1:5173` and proxies `/lab-api/auth`, `/lab-api/products` and `/lab-api/orders` only to loopback service ports. Defaults are `18081`, `18082` and `18083`; the targets can be changed locally with `LAB_AUTH_PROXY_TARGET`, `LAB_PRODUCTS_PROXY_TARGET` and `LAB_ORDERS_PROXY_TARGET`. This keeps browser API requests same-origin during local development. Production builds use the service origins below and require each service's CORS allowlist to include the exact static-client origin.

## Production API origins

Production builds use loopback defaults. Override these origins at build time when the services use different addresses:

```dotenv
VITE_LAB_AUTH_API_URL=http://127.0.0.1:18081
VITE_LAB_PRODUCTS_API_URL=http://127.0.0.1:18082
VITE_LAB_ORDERS_API_URL=http://127.0.0.1:18083
```

The APIs must allow the exact client origin via their existing CORS configuration. The client does not provide a fake API or seeded browser data.

Run `pnpm install`, `pnpm dev`, `pnpm test`, and `pnpm build` from this directory.
