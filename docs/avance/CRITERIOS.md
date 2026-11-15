# Matriz de criterios P0/P1 — evidencia actual

Última verificación: 2026-11-14. Ningún criterio funcional se marca como verificado; solo existen documentos de requerimientos y el repositorio inicial.

| Etapa/criterio | Prioridad | Estado | Evidencia disponible | Evidencia necesaria / siguiente acción |
|---|---|---|---|---|
| Repositorio Git local y remoto privado | P0 habilitador | VERIFICADO | `gh repo view` confirmó `PRIVATE`, URL y rama `main`; `git status` confirmó `main...origin/main`; commit publicado `9c268577e0898c32a3684c7c4ff917e6c3b4ccbe`. | Ninguna para la inicialización; proteger `main` según política cuando se acuerde el flujo de PR. |
| 001 — arquitectura, layout, configuración Windows y PostgreSQL localhost | P0 | PENDIENTE | Requisitos descritos en `001_fundamentos_y_contratos.md`; sin código. | Estructura, build Windows, Compose PostgreSQL limitado a localhost y pruebas reproducibles. |
| 001 — OpenAPI/eventos/error DTO, seguridad base y separación dominio/adaptadores | P0 | PENDIENTE | Contratos requeridos documentados; no hay implementación que inspeccionar. | Contratos versionados, revisión y pruebas/análisis reproducibles. |
| 002 — Auth, Productos, Pedidos reales con BDD segregadas y flujo funcional | P0 | PENDIENTE | Especificación en `002_laboratorio_y_seguridad.md`; no hay servicios. | Código, bases y pruebas de integración reproducibles. |
| 002 — Auth AIOps/laboratorio separados, RBAC, JWT/refresh y bootstrap seguro | P0 | PENDIENTE | Reglas documentadas; no hay implementación ni configuración verificable. | Pruebas de seguridad positivas/negativas y revisión del ciclo de tokens. |
| 002 — cinco mecanismos de fallo y recuperación/verificación adecuada | P0 | PENDIENTE | Casos definidos; no hay mecanismos ejecutables ni mediciones. | Ensayos controlados con `t0/t1/t2`, logs y resultado por escenario. |
| Etapas 003–006 — criterios restantes | P0/P1 | PENDIENTE | Solo especificación normativa; etapas previas aún no implementadas. | Respetar dependencias y prioridades al abordar trabajo futuro. |
