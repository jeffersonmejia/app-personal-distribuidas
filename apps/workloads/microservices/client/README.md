# Microservices client

Mobile-first React client for the Microservices Auth, Products and Orders APIs. It implements login, product browsing, order creation and the authenticated user's order history from the versioned OpenAPI contracts.

The access JWT lives only in React memory and is discarded on refresh or sign-out. Product and order requests send a fresh `X-Correlation-Id`; order creation sends an `Idempotency-Key` that is retained across retries until the cart changes or the order succeeds.

The Vite development server binds to `127.0.0.1:5173` and proxies `/lab-api/auth`, `/lab-api/products` and `/lab-api/orders` to the protected loopback gateway on port `18280`. The targets can be changed locally with `LAB_AUTH_PROXY_TARGET`, `LAB_PRODUCTS_PROXY_TARGET` and `LAB_ORDERS_PROXY_TARGET`. Start the [local protection stack](../../../../infrastructure/network/README.md) before using the client. Development and production builds default to same-origin `/lab-api/<service>` routes; the production web server must forward these paths to the gateway.

## Production API origins

Override the same-origin defaults only when using a separately configured gateway:

```dotenv
VITE_LAB_AUTH_API_URL=https://gateway.example.invalid/lab-api/auth
VITE_LAB_PRODUCTS_API_URL=https://gateway.example.invalid/lab-api/products
VITE_LAB_ORDERS_API_URL=https://gateway.example.invalid/lab-api/orders
```

The APIs must allow the exact client origin via their existing CORS configuration. The client does not provide a fake API or seeded browser data.

Run `pnpm install`, `pnpm dev`, `pnpm test`, and `pnpm build` from this directory.
