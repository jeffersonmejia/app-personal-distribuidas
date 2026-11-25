# 003-004 — programar e2e eventos

Estado: **VERIFICADO** · Prioridad: **P0 / orden 004**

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

## Evidencia de cierre

Commit `1f6719f`: fixture Rust gated por `stage003-test-fixture`, runner `tooling/scripts/Test-Stage003Client.ps1`, spec permanente `incident-reconnect.spec.ts`. Ejecutado contra API Rust, PostgreSQL aislado y Vite: desktop 1440×1000 PASS 1/1 (12,7 s), móvil 390×844 PASS 1/1 (12,9 s). Valida bootstrap/login, evento tipado exacto, UI, reconexión con ticket nuevo y REST autoritativo tras perder RESUELTO; además ADMIN/OPERADOR marcan lectura sin afectar al otro usuario. Tokens y passwords solo en memoria, sin traces/screenshots.

La telemetría es fixture sintético; persistencia/auth/eventos/API/browser son reales. No acredita fuentes de telemetría real, rendimiento, inferencia ML ni umbrales de detección/recuperación. El runner retiró contenedores/volúmenes/red/procesos propios; puertos 8080/9090/5173/55441 libres tras finalizar. Reporte depurado en `docs/avance/evidencias/etapa-003/rust-browser-events-20261125.json`.
