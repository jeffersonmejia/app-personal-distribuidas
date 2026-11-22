# Checkpoint de continuidad

Leer después de `requerimientos.md` y las etapas 001–006. Revalidar rama, archivos y procesos antes de seguir; este checkpoint no sustituye evidencia actual.

## Estado actual

- Objetivo de esta sesión: completar solo la etapa 002.
- Estado: etapa 002 VERIFICADO 100% (6/6 criterios del alcance de laboratorio), ver matriz `CRITERIOS.md`. Etapa 001 permanece VERIFICADO; las demás etapas siguen pendientes.
- Rama de trabajo `feat/etapa-002-laboratory-services`, worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`; base local `5b39f5359f4f355628faf23c2f74fccab509ffce`. Hay cambios de documentación/README y un reporte de fallos sin commit al momento de esta captura.
- Evidencia nueva 2026-11-22: backend Maven 40/40; contratos PASS; React test 6/6, build/lint PASS, auditoría npm 0 vulnerabilidades; PostgreSQL runtime con tres DBs/roles segregados; servicios rootless readiness UP en 18081–18084; los cinco escenarios reprodujeron PASS en `docs/avance/evidencias/etapa-002/fault-checks-20261122-154653Z.json`.
- Limitación explícita: runner reporta `t1` no disponible, parada/reinicio manual tomó 116 732 ms; no declara recuperación automática ni cumple límites de etapa 005. Cross-origin de build estático queda pendiente hasta que exista origen desplegado; el cliente de desarrollo funciona por proxy Vite same-origin.
- No cerrar el resto de AIOps: detección, autorización automatizada, recuperación y umbrales globales dependen de 003–005.
- `/status` más reciente consultado en esta sesión: 37% usado / 63% restante de ventana de 5 h y 14% semanal.
- Servicios de prueba rootless detenidos: Auth, Products, Orders y Auth verificación. `wsl --terminate Ubuntu` confirmó Ubuntu `Stopped`; sin listeners en 5173 ni 18081–18084. PostgreSQL preexistente de Docker Desktop continúa saludable en loopback 55436/55437 y quedó intacto.
- Próxima acción: terminar revisión `git diff --check`, commit semántico de evidencia/README y PR de seguimiento de los commits finales contra `main`; revisar y fusionar sin saltarse protección. Después dejar la raíz del proyecto en `main` para mostrar etapa 002 integrada.
