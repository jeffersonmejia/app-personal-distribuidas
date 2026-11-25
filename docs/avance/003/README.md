# Etapa 003 — microtareas de ejecución

Base: commit `094d6c1`, worktree principal, rama `codex/monorepo-layout-review`. Estado de etapa: **56% (5/9 P0)** según [ESTADO](../ESTADO.md) y [CRITERIOS](../CRITERIOS.md). El índice organiza trabajo; no reemplaza esas fuentes ni convierte progreso de código en aceptación.

## Orden y dependencias

| ID | Microtarea | Estado | Depende de |
|---|---|---|---|
| [003-001](001_base-y-criterios.md) | base y criterios | VERIFICADO | ninguna |
| [003-002](002_ventanas-por-servicio.md) | ventanas por servicio | VERIFICADO | 001 |
| [003-003](003_contrato-de-senales.md) | contrato de senales | VERIFICADO | 001 |
| [003-004](004_programar-e2e-eventos.md) | programar e2e eventos | VERIFICADO | 001 |
| [003-005](005_ejecutar-e2e-eventos.md) | ejecutar e2e eventos | VERIFICADO | 004 |
| [003-006](006_productores-y-telemetria-real.md) | productores y telemetria real | EN_PROGRESO | 003 |
| [003-007](007_accesibilidad-y-grafo.md) | accesibilidad y grafo | EN_PROGRESO | 005, 006 |
| [003-008](008_integrar-onnx-desarrollo.md) | integrar onnx desarrollo | EN_PROGRESO | 002, 003, 006 |
| [003-009](009_diagnostico-hibrido.md) | diagnostico hibrido | EN_PROGRESO | 006, 008 |
| [003-010](010_modelo-y-evaluacion-externa.md) | modelo y evaluacion externa | PENDIENTE | 003; usuario aporta artefactos cuando corresponda |
| [003-011](011_cierre-y-evidencia.md) | cierre y evidencia | PENDIENTE | 005, 007, 008, 009, 010 |

## Ejecución y comunicación

- Priorizar cambios de código y pruebas permanentes. Buscar/leer con `rg`.
- Hasta cuatro subagentes por trabajo independiente, respetando el máximo de la sesión (aquí: integrador + tres subagentes simultáneos). Un propietario por archivo; integrar y comprobar desde el principal.
- En paralelo inicialmente: 002 (buffer Rust), 003 (contrato de señales) y diseño de 004. Ejecutar las tareas dependientes después de su precondición; no esperar ML para trabajar en WS/accesibilidad/lógica aislada.
- Avisar al usuario al iniciar/finalizar microtarea, ante fallo o dependencia externa; citar ID y resultado. No inventar porcentajes. El contador de microtareas se comunica separado del 5/9 P0 vigente.
- No iniciar entrenamiento ni evaluación ML. Si se necesita nuevo modelo, entregar al usuario el contrato de entrada/salida, incompatibilidad concreta y artefactos requeridos; él lo realiza independientemente.
- ONNX actual: desarrollo sintético, `acceptance_eligible=false`. No activa acciones automáticas. Un fixture de integración es sintético y debe etiquetarse.
- Mantener Spring del laboratorio y `aiops/legacy`. No arrancar servicios ni modificar recursos ajenos sin comprobar estado y finalidad.

## Criterios pendientes a los que aporta cada tarea

| P0 pendiente | Tareas |
|---|---|
| Interfaz de cinco vistas, grafo y accesibilidad | 004–007 |
| Inferencia ONNX CPU diagnóstico/predicción | 002, 003, 006, 008 |
| Evaluación externa independiente | 003, 010 |
| Diagnóstico híbrido | 006, 008, 009 |
| Notificaciones WebSocket integradas con React | 004, 005 |

## Avance vigente

**5/11 microtareas** terminadas: 001–005. 004/005 tienen E2E desktop y móvil PASS, entrega/reconexión y lectura independiente ADMIN/OPERADOR. Etapa: **56% (5/9 P0)** al cerrar notificaciones WebSocket; quedan cuatro criterios de etapa pendientes. 006 en progreso (pool implementado, productores y verificación real pendientes). Próxima acción: 006; 008/009 dependen de sus señales, 007 también requiere grafo con datos reales. 010 depende de los artefactos/evaluación del usuario si hace falta nuevo modelo.
