# Laboratory client

Mobile-first React client for the Laboratory Auth, Products and Orders APIs. It implements login, product browsing, order creation and the authenticated user's order history from the versioned OpenAPI contracts.

The access JWT lives only in React memory and is discarded on refresh or sign-out. Product and order requests send a fresh `X-Correlation-Id`; order creation sends an `Idempotency-Key` that is retained across retries until the cart changes or the order succeeds.

## Local API origins

Vite uses loopback defaults for local development. Override these origins at build time when the services use different local addresses:

```dotenv
VITE_LAB_AUTH_API_URL=http://127.0.0.1:18081
VITE_LAB_PRODUCTS_API_URL=http://127.0.0.1:18082
VITE_LAB_ORDERS_API_URL=http://127.0.0.1:18083
```

The APIs must allow the exact client origin via their existing CORS configuration. The client does not provide a fake API or seeded browser data.

Run `npm install`, `npm run dev`, `npm test`, and `npm run build` from this directory.
