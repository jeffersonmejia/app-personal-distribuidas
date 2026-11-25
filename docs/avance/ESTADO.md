# Estado de avance AIOps

Fuente de verdad de las etapas 001–006. Los porcentajes se calculan por criterios P0/P1 verificables registrados en `CRITERIOS.md`; el código inicial y la documentación por sí solos no cuentan como criterios aprobados.

Ejecución detallada de etapa 003: [microtareas por prioridad y dependencias](003/README.md). El conteo de microtareas es seguimiento de trabajo y no sustituye el porcentaje de aceptación P0.

| Etapa | Estado | Avance | Responsable | Dependencias | Siguiente acción |
|---|---|---:|---|---|---|
| 001 — Fundamentos y contratos | VERIFICADO | 100% (8/8 criterios) | Backend integrador | Ninguna | Iniciar etapa 002; mantener recuperación deshabilitada hasta que etapa 004 verifique el canal autenticado del executor. |
| 002 — Laboratorio y seguridad | VERIFICADO | 100% (6/6 criterios medibles de esta etapa) | Backend integrador | 001 | Mantener servicios locales y abrir etapa 003; detección t1, recuperación automática ≤30 s y evaluación integral pertenecen a etapas 003–005. |
| 003 — Observabilidad y diagnóstico | EN_PROGRESO | 44% (4/9 criterios P0 verificados) | Backend integrador | 001–002 | Collector Rust sondea snapshots cada 1 s. Test PostgreSQL→REST/WebSocket Rust PASS 1/1; falta E2E de navegador React↔Rust. Completar fuentes reales de 14 features/ventana 30 s, diagnóstico híbrido y evaluación independiente elegible. Conservar Java hasta comprobar paridad funcional. |
| 004 — Recuperación y resiliencia | PENDIENTE | 0% | Backend integrador | 001–003 | Implementar executor aislado, su canal autenticado y verificar límites antes de recuperación. |
| 005 — Pruebas y calidad | PENDIENTE | 0% | Backend integrador | 001–004 | Ejecutar evaluaciones con resultados reproducibles. |
| 006 — Experiencia, integración y cierre | PENDIENTE | 0% | Backend integrador / Frontend | 001–005 | Integrar y cerrar cuando criterios P0 tengan evidencia. |

## Pendiente P0 de etapa 004

El Recovery Executor todavía no existe, así que no se puede demostrar el canal autenticado y aislado desde Windows al Docker Engine rootless en WSL. No se habilitará acción correctiva hasta completar esa prueba en la etapa 004. Esto no bloquea los entregables de fundamentos de 001. La unidad Docker rootless no tiene cuotas parentales; un ensayo de contenedor mostró que los límites por contenedor CPU/RAM/PIDs sí se aplican.
