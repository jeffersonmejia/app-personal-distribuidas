# Checkpoint de continuidad

Leer después de `requerimientos.md` y las etapas 001–006. Revalidar rama, archivos y procesos antes de seguir; este checkpoint no sustituye evidencia actual.

## Estado actual

- Objetivo de esta sesión: completar solo la etapa 002.
- Estado: etapa 002 VERIFICADO 100% (6/6 criterios del alcance de laboratorio), integrada en `main` mediante PR #8 (`67bb9c9089d3bd1532e9b590490618d8aa2e29e2`). Etapa 001 permanece VERIFICADO; etapas 003–006 siguen pendientes.
- Checkout principal: rama `main`, commit `67bb9c9`; la rama local `feat/etapa-003-observabilidad` se conserva en su worktree, sin cambios de esta sesión.
- Evidencia nueva 2026-11-22: backend Maven 40/40; contratos PASS; React test 6/6, build/lint PASS, auditoría npm 0 vulnerabilidades; PostgreSQL runtime con tres DBs/roles segregados; servicios rootless readiness UP en 18081–18084; los cinco escenarios reprodujeron PASS en `docs/avance/evidencias/etapa-002/fault-checks-20261122-154653Z.json`.
- Limitación explícita: runner reporta `t1` no disponible, parada/reinicio manual tomó 116 732 ms; no declara recuperación automática ni cumple límites de etapa 005. Cross-origin de build estático queda pendiente hasta que exista origen desplegado; el cliente de desarrollo funciona por proxy Vite same-origin.
- No cerrar el resto de AIOps: detección, autorización automatizada, recuperación y umbrales globales dependen de 003–005.
- `/status` más reciente consultado en esta sesión: 37% usado / 63% restante de ventana de 5 h y 14% semanal.
- Servicios de prueba rootless detenidos: Auth, Products, Orders y Auth verificación. `wsl --terminate Ubuntu` confirmó Ubuntu `Stopped`; sin listeners en 5173 ni 18081–18084. PostgreSQL preexistente de Docker Desktop continúa saludable en loopback 55436/55437 y quedó intacto.
- Próxima acción: iniciar etapa 003 respetando las dependencias; resolver CORS cross-origin cuando exista origen desplegado. No declarar detección ni recuperación automática hasta contar con evidencia de etapas 003–005.
