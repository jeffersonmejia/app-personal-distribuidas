# Estado de avance AIOps

Fuente de verdad de las etapas 001–006. Los porcentajes se calculan por criterios P0/P1 verificables registrados en `CRITERIOS.md`; el código inicial y la documentación por sí solos no cuentan como criterios aprobados.

| Etapa | Estado | Avance | Responsable | Dependencias | Siguiente acción |
|---|---|---:|---|---|---|
| 001 — Fundamentos y contratos | VERIFICADO | 100% (8/8 criterios) | Backend integrador | Ninguna | Iniciar etapa 002; mantener recuperación deshabilitada hasta que etapa 004 verifique el canal autenticado del executor. |
| 002 — Laboratorio y seguridad | EN_PROGRESO | 50% (3/6 criterios) | Backend integrador | 001 | Implementar Auth, Productos y Pedidos reales con BDD segregadas; el bootstrap, login/JWT/RBAC y refresh rotativo están verificados. |
| 003 — Observabilidad y diagnóstico | PENDIENTE | 0% | Backend integrador | 001–002 | Al completar dependencias P0, preparar dataset y script reproducible en Windows, ejecutarlo con `colab exec` desde WSL2 usando CPU como base y validar artefactos/ONNX antes de integrarlos. La sesión Colab CPU está creada según salida aportada; el entrenamiento no se ha ejecutado. |
| 004 — Recuperación y resiliencia | PENDIENTE | 0% | Backend integrador | 001–003 | Implementar executor aislado, su canal autenticado y verificar límites antes de recuperación. |
| 005 — Pruebas y calidad | PENDIENTE | 0% | Backend integrador | 001–004 | Ejecutar evaluaciones con resultados reproducibles. |
| 006 — Experiencia, integración y cierre | PENDIENTE | 0% | Backend integrador / Frontend | 001–005 | Integrar y cerrar cuando criterios P0 tengan evidencia. |

## Pendiente P0 de etapa 004

El Recovery Executor todavía no existe, así que no se puede demostrar el canal autenticado y aislado desde Windows al Docker Engine rootless en WSL. No se habilitará acción correctiva hasta completar esa prueba en la etapa 004. Esto no bloquea los entregables de fundamentos de 001. La unidad Docker rootless no tiene cuotas parentales; un ensayo de contenedor mostró que los límites por contenedor CPU/RAM/PIDs sí se aplican.
