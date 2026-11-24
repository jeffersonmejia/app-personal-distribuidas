# 005 — Evaluaciones, rendimiento, seguridad y calidad

**Prioridad:** P0. **Dependencias:** 001–004. **Estado:** pendiente. **Sin fechas.**

## Suites separadas
1. **Unitarias críticas:** autorización, reglas de política, causalidad, idempotencia y estados (JUnit/Mockito, Vitest).
2. **Integración:** Testcontainers PostgreSQL cuando viable; repositorios, seguridad, REST, WebSocket, contratos, flujo de laboratorio, fallos de BDD y executor (con sandbox aislado).
3. **k6 por módulo:** Auth, Productos, Pedidos, API AIOps, WebSocket cuando sea posible. Metas nominales configurables `K6_TARGET_VUS=100`, `K6_HTTP_P95_MS=500`, `K6_HTTP_ERROR_RATE=0.01` con error **estrictamente menor** a 1%. Medir también RPS sin inventar umbral mínimo, p50/p99, CPU/RAM, tasas por endpoint, percentiles y duración. Rampa y fase sostenida explícitas; carga nominal no contiene fallos inducidos.
4. **Cinco escenarios de fallos inducidos:** caída, latencia, HTTP 5xx, dependencia y saturación, cada uno repetible, con `t0` fallo efectivo, `t1` detección, `t2` verificación; `t1-t0 ≤5 s`, `t2-t0 ≤30 s` para rutas de recuperación automática aplicables. Alertar sin reparación cuando esta no sea segura. Aprobación humana reportada aparte.
5. **Integral combinada:** k6 generando tráfico mientras ocurre fallo controlado. Etiquetar por separado errores esperados inducidos e inesperados, evitando declarar que cumple el umbral nominal de carga durante el caos sin segmentarlo.

## Módulo Evaluaciones en AIOps
`Ajustes > Evaluaciones`: ADMIN puede iniciar/cancelar suites predefinidas y supervisar avances/resultados por WebSocket. Ejecutor de pruebas aislado, objetivos limitados a laboratorio autorizado, sin comandos ni URLs arbitrarios, no superponer pruebas incompatibles, límites configurables VUs/duración/CPU/RAM, cancelar con limpieza. Guardar ejecución, entorno, versiones/umbrales y reportes, sin falsear resultados.

## SonarQube + CI
GitHub Actions en PR: compilación, pruebas, OpenAPI, detección de secretos, análisis SonarQube cuando servidor y secretos reales accesibles. Quality Gate: cobertura de código nuevo ≥80%, duplicación ≤3%, 0 vulnerabilidades críticas nuevas, otros controles según configuración. JaCoCo + cobertura frontend instrumentada; no contar k6 como cobertura. Bloquear merge en pruebas/quality gate exigidos; indicar claramente cuando CI de Sonar está no disponible en lugar de fingir éxito.

## Seguridad
OWASP Top 10:2025 y controles verificables en backend y frontend: inyección SQL, XSS, SSRF, auth/session, CSRF para cookies, RBAC, CORS, control de origen WS, gestión de secretos, dependencias y cabeceras; recuperación y Docker como superficie privilegiada. Pruebas de casos negativos obligatorias.

## Criterios estrictos
**No se declara P0 terminado sin** todos los flujos reales funcionando, las metas definidas cumplidas y pruebas/reporte reproducibles. Umbrales configurables vía `.env` como topes de seguridad y por ADMIN dentro de ellos; registrar snapshot por ejecución, sin autoajustarlos para pasar pruebas. Un fallo medido es una no conformidad, no un resultado a ocultar.

## Evidencia de etapa
Resultados k6 por módulo e integral separados, JSON/CSV cuando aplique, reporte de escenarios con t0/t1/t2, métricas de ML independientes, quality gate real, capturas/logs no sensibles y lista de criterios aprobados/no aprobados.
