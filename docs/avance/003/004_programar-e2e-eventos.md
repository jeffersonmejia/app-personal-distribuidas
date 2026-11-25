# 003-004 — programar e2e eventos

Estado: **PENDIENTE** · Prioridad: **P0 / orden 004**

Dependencias: 001. Responsable: Integrador + subagente E2E.

## Objetivo

Programar recorrido reproducible React→Rust→PostgreSQL para incidente y reconexión.

## Trabajo

Aprovechar Playwright existente; autenticar real, obtener ticket, recibir frame tipado, desconectar, nuevo ticket, actualizar REST. Fixture Prometheus solo en pruebas y loopback.

## Criterio de finalización

Prueba permanente verifica UI/frame, ticket distinto y estado al reconectar; limpieza de recursos propios.

## Modelo

No requiere ML.

## Validación y evidencia

Fixture sintético demuestra integración, no representa telemetría real ni aceptación ML.

## Diseño revisado

- Reutilizar `quality/tests/integration/aiops-client-e2e/`. Su README aún describe Spring; actualizarlo al programar el recorrido Rust.
- API Rust 127.0.0.1:8080, Vite 5173, PostgreSQL desechable aislado; origen exacto 127.0.0.1:5173. No ocupar listeners ajenos.
- Fixture Prometheus en Rust bajo el harness de pruebas, loopback 9090 (allowlist actual del collector); control tipado UP/DOWN fuera del backend de producción. Respuestas vector/matrix según queries reales; `up`/timestamp usan job y el resto application.
- Login real; registrar frames WebSocket sin persistir tickets/tokens. Cambiar products a DOWN, validar evento y REST/UI. Cerrar socket desde instrumentación de prueba, observar ticket nuevo y reconexión; transición UP persistida y REST autoritativo al reconectar.
- Para probar evento perdido, sincronizar explícitamente ventana desconectada y commit RESUELTO antes de permitir reconectar; no confiar en sleeps ni en el primer intento de backoff.
- Implementar fixture y runner con limpieza de procesos/volúmenes propios. La interfaz de control pertenece solo al fixture de test, nunca a rutas de producción.
- Chromium/dependencias locales, secretos de prueba válidos y puertos libres son precondiciones de 005. El diseño no es prueba ejecutada.
