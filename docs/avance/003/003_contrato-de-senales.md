# 003-003 — contrato de senales

Estado: **VERIFICADO** · Prioridad: **P0 / orden 003**

Dependencias: 001. Responsable: Subagente señales.

## Objetivo

Precisar de dónde obtiene Rust cada una de las 14 features existentes.

## Trabajo

Tabla fuente/query, unidad, ventana, disponibilidad y responsable; diferenciar JVM/Hikari del laboratorio frente a AIOps Rust.

## Criterio de finalización

Cada feature tiene productor verificable o falta explícita; ninguna ausencia se transforma en cero/salud.

## Modelo

Si el schema requiere cambiar por Rust, avisar al usuario antes de requerir nuevo modelo.

## Validación y evidencia

Inspección de pipeline, manifiesto y productores; evidencia de señales se valida en 006.

## Resultado de inspección de código — 2026-11-24

Este cierre verifica el inventario del contrato; no verifica la producción real de sus señales (006).

Fuentes: `apps/aiops/server/src/features/observability/infrastructure/{prometheus.rs,collector.rs,exporter.rs}`, `features/intelligence/application/diagnosis_features.rs`, `apps/ml/src/train_synthetic.py`, manifiesto `apps/aiops/server/models/development-only/manifest.json`.

| Columna ONNX (orden fijo) | Unidad / agregado 30 muestras | Fuente actual y trabajo pendiente |
|---|---|---|
| requests_per_second_mean | solicitudes/s, media | HTTP counter rate[1m]; falta conexión a buffer y registrar suavizado |
| http_error_rate_mean | fracción 5xx, media | tasa 5xx / RPS, rate[1m]; no imputar falta de tráfico |
| http_p50_ms_mean | ms, media | quantile p50 de bucket rate[5m], conversión s→ms; alinear temporalidad |
| http_p95_ms_mean | ms, media | quantile p95 [5m]; alinear temporalidad |
| http_p95_ms_max | ms, máximo | mismo p95; agregador existe, conectar ventana |
| http_p99_ms_mean | ms, media | quantile p99 [5m]; alinear temporalidad |
| cpu_usage_ratio_mean | fracción, media | process_cpu_usage; documentar host/cgroup y muestreo |
| cpu_usage_ratio_max | fracción, máximo | misma fuente; conectar ventana |
| memory_usage_ratio_mean | fracción, media | system_memory_usage_ratio host/cgroup; comprobar runtime |
| memory_usage_ratio_max | fracción, máximo | misma fuente; conectar ventana |
| jvm_heap_usage_ratio_max | fracción heap JVM, máximo | jvm_memory_used_bytes/max heap, solo servicios Java. AIOps Rust no tiene JVM; prohibido sustituir con RSS/RAM |
| hikari_active_ratio_max | conexiones activas / máximo, máximo | Hikari existe en laboratorio; collector no obtiene active/max. Rust expone db_pool_connections_active/max, no etiquetar como Hikari sin versionar la semántica |
| dependency_failure_ratio | fracción de llamadas/probes fallidos, media | Falta productor caller-side; CALLS y HTTP 5xx global no prueban fallos de dependencia |
| container_running_ratio_min | estado runtime 0/1, mínimo | Falta productor tipado de estado contenedor con timestamp; up de Prometheus no equivale a contenedor ejecutándose |

El collector sondea a 1 s, pero las tasas 1m y percentiles 5m no equivalen a observaciones independientes de 1 s generadas por el modelo. Se requieren contrato temporal y procedencia explícitos antes de inferencia.

## Aviso sobre modelo al usuario

No hace falta entrenar para 002, 004, 005 ni para avanzar instrumentación. El ONNX existente sirve para desarrollo con su schema exacto. Si se decide cubrir AIOps Rust con un modelo sin JVM/Hikari, hace falta definir schema versionado y un modelo/exportación compatibles: avisar al usuario para su trabajo ML independiente. La decisión aún no está tomada; no se ha entrenado ni evaluado. Para aceptación siguen vigentes las metas y evaluación real de 010.
