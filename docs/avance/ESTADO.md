# Estado de avance AIOps

Fuente de verdad de las etapas 001–006. Los porcentajes se calculan por criterios P0/P1 verificables registrados en `CRITERIOS.md`; el código inicial y la documentación por sí solos no cuentan como criterios aprobados.

| Etapa | Estado | Avance | Responsable | Dependencias | Siguiente acción |
|---|---|---:|---|---|---|
| 001 — Fundamentos y contratos | VERIFICADO | 100% (8/8 criterios) | Backend integrador | Ninguna | Iniciar etapa 002; mantener recuperación deshabilitada hasta que etapa 004 verifique el canal autenticado del executor. |
| 002 — Laboratorio y seguridad | VERIFICADO | 100% (6/6 criterios medibles de esta etapa) | Backend integrador | 001 | Mantener servicios locales y abrir etapa 003; detección t1, recuperación automática ≤30 s y evaluación integral pertenecen a etapas 003–005. |
| 003 — Observabilidad y diagnóstico | EN_PROGRESO | 44% (4/9 criterios P0 verificados) | Backend integrador | 001–002 | Los criterios de aceptación ML siguen pendientes; no iniciar entrenamiento/evaluación en esta conversación. Rust arrancó con PostgreSQL aislado, migraciones 1–4, REST/auth/revocación y WebSocket verificados; falta validar colección Prometheus y criterios restantes. Mantener modelos inelegibles y recuperación desactivada. |
| 004 — Recuperación y resiliencia | PENDIENTE | 0% | Backend integrador | 001–003 | Implementar executor aislado, su canal autenticado y verificar límites antes de recuperación. |
| 005 — Pruebas y calidad | PENDIENTE | 0% | Backend integrador | 001–004 | Ejecutar evaluaciones con resultados reproducibles. |
| 006 — Experiencia, integración y cierre | PENDIENTE | 0% | Backend integrador / Frontend | 001–005 | Integrar y cerrar cuando criterios P0 tengan evidencia. |

## Pendiente P0 de etapa 004

El Recovery Executor todavía no existe, así que no se puede demostrar el canal autenticado y aislado desde Windows al Docker Engine rootless en WSL. No se habilitará acción correctiva hasta completar esa prueba en la etapa 004. Esto no bloquea los entregables de fundamentos de 001. La unidad Docker rootless no tiene cuotas parentales; un ensayo de contenedor mostró que los límites por contenedor CPU/RAM/PIDs sí se aplican.
