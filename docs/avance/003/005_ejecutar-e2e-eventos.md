# 003-005 — ejecutar e2e eventos

Estado: **VERIFICADO** · Prioridad: **P0 / orden 005**

Dependencias: 004. Responsable: Integrador.

## Objetivo

Ejecutar E2E de evento/reconexión contra backend Rust y DB desechable.

## Trabajo

Comprobar puertos/servicios y origen exacto; ejecutar desktop/móvil, preservar resultados sin tokens; retirar recursos creados.

## Criterio de finalización

Evidencia real de ejecución con PASS/FAIL; reconciliar criterio notificaciones solo si todo su alcance se cumple.

## Modelo

No requiere ML.

## Validación y evidencia

Playwright con runtime y auth reales; registrar cuáles señales vienen de fixture.

## Evidencia de cierre

Commit `1f6719f`: fixture Rust gated por `stage003-test-fixture`, runner `tooling/scripts/Test-Stage003Client.ps1`, spec permanente `incident-reconnect.spec.ts`. Ejecutado contra API Rust, PostgreSQL aislado y Vite: desktop 1440×1000 PASS 1/1 (12,7 s), móvil 390×844 PASS 1/1 (12,9 s). Valida bootstrap/login, evento tipado exacto, UI, reconexión con ticket nuevo y REST autoritativo tras perder RESUELTO; además ADMIN/OPERADOR marcan lectura sin afectar al otro usuario. Tokens y passwords solo en memoria, sin traces/screenshots.

La telemetría es fixture sintético; persistencia/auth/eventos/API/browser son reales. No acredita fuentes de telemetría real, rendimiento, inferencia ML ni umbrales de detección/recuperación. El runner retiró contenedores/volúmenes/red/procesos propios; puertos 8080/9090/5173/55441 libres tras finalizar. Reporte depurado en `docs/avance/evidencias/etapa-003/rust-browser-events-20261125.json`.
