# Incident WebSocket contract v1

The Rust AIOps backend in `apps/aiops/server` owns and publishes this contract for the React dashboard. Spring Boot remains limited to the laboratory services.

- WebSocket path: `/api/v1/events/incidents` on the authenticated AIOps origin.
- The client first obtains a single-use ticket from `POST /api/v1/events/tickets` with its in-memory access JWT and CSRF header.
- The ticket expires after 30 seconds and is consumed exactly once by the handshake. It grants only this event stream and is never valid for REST.
- The browser offers subprotocols `aiops.events.v1` and `aiops-ticket.<ticket>`. The server selects only `aiops.events.v1`; it does not echo the ticket.
- The server accepts only configured exact origins (no wildcard). A missing/expired/reused ticket or invalid origin rejects the handshake.
- Messages are UTF-8 JSON and validate against `incident-status.schema.json`. `correlationId` is preserved from the incident event. No access token, refresh token, password, or ticket is sent in a message.
- Events are notifications only. A received status does not mean a recovery occurred or was verified.
