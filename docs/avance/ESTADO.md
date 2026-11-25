# Estado de avance AIOps

Fuente de verdad de las etapas 001–006. Los porcentajes se calculan por criterios P0/P1 verificables registrados en `CRITERIOS.md`; el código inicial y la documentación por sí solos no cuentan como criterios aprobados.

Ejecución detallada de etapa 003: [microtareas por prioridad y dependencias](003/README.md). El conteo de microtareas es seguimiento de trabajo y no sustituye el porcentaje de aceptación P0.

| Etapa | Estado | Avance | Responsable | Dependencias | Siguiente acción |
|---|---|---:|---|---|---|
| 001 — Fundamentos y contratos | VERIFICADO | 100% (8/8 criterios) | Backend integrador | Ninguna | Iniciar etapa 002; mantener recuperación deshabilitada hasta que etapa 004 verifique el canal autenticado del executor. |
| 002 — Laboratorio y seguridad | VERIFICADO | 100% (6/6 criterios medibles de esta etapa) | Backend integrador | 001 | Mantener servicios locales y abrir etapa 003; detección t1, recuperación automática ≤30 s y evaluación integral pertenecen a etapas 003–005. |
| 003 — Observabilidad y diagnóstico | EN_PROGRESO | 56% (5/9 criterios P0 verificados) | Backend integrador | 001–002 | 003-004/005 cerradas: E2E React↔Rust desktop/móvil PASS con evento, reconexión y lectura independiente. Seguir 003-006: productores reales de 14 señales/ventana 30 s; luego ONNX, diagnóstico híbrido, accesibilidad y evaluación externa del usuario. |
| 004 — Recuperación y resiliencia | EN_PROGRESO | 0% verificado | Backend integrador | 001–003; 003 conserva pendientes | Por instrucción del usuario, avanzar código de 004: verificación de recuperación y puerto tipado del executor. Sin compilar ni habilitar recuperación; canal autenticado y evidencia real pendientes. |
| 005 — Pruebas y calidad | PENDIENTE | 0% | Backend integrador | 001–004 | Ejecutar evaluaciones con resultados reproducibles. |
| 006 — Experiencia, integración y cierre | PENDIENTE | 0% | Backend integrador / Frontend | 001–005 | Integrar y cerrar cuando criterios P0 tengan evidencia. |

## Pendiente P0 de etapa 004

El Recovery Executor todavía no existe, así que no se puede demostrar el canal autenticado y aislado desde Windows al Docker Engine rootless en WSL. No se habilitará acción correctiva hasta completar esa prueba en la etapa 004. Esto no bloquea los entregables de fundamentos de 001. La unidad Docker rootless no tiene cuotas parentales; un ensayo de contenedor mostró que los límites por contenedor CPU/RAM/PIDs sí se aplican.
