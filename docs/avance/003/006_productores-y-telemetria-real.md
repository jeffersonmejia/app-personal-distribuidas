# 003-006 — productores y telemetria real

Estado: **EN_PROGRESO** · Prioridad: **P0 / orden 006**

Dependencias: 003. Responsable: Backend.

## Objetivo

Implementar/adquirir las señales faltantes con su semántica correcta.

## Trabajo

Añadir queries/puertos/productores necesarios conservando el laboratorio Java; validar scrape objetivo 1 s y unidades; no confundir up con estado de contenedor.

## Criterio de finalización

Muestras reales por servicio para features aplicables, trazabilidad y huecos explícitos; grafo muestra relaciones reales.

## Modelo

Avisar si el artefacto no admite señales Rust o necesita schema distinto.

## Validación y evidencia

Ejecutar contra servicios reales; no sustituir con métricas de prueba.

## Avance parcial

Commit `2a86787`: queries/cache de ocupación pool active/max, con origen `rust` o `hikari`, prioridad Rust y fallback sin sumar fuentes incompatibles. Solo combina origen/timestamps iguales y frescos; rechaza máximo cero, ausencias y ratios inválidos; caché vacía también caduca. Getter interno, sin alterar DTO público ni renombrar la columna ONNX. Pruebas de query, ratio y expiración PASS dentro de suite completa.

Pendiente: comprobar estas queries contra Prometheus real y pool real, instrumentar fallos de dependencia y estado de contenedor, alinear ventanas y conectar DiagnosisSample. No cerrar 006 con el fixture sintético de 004/005.

### Instrumentación en integración — 2026-11-24 20:12 -05:00

- Implementados contador Micrometer Orders→Products (intentos reales success/failure), lector Rust de estado Docker rootless con inventario fijo y timestamp, exporter loopback y queries/cache de dependencia/contenedor. El observador no muta contenedores ni expone el socket Docker a HTTP.
- Maven `verify` de Pedidos PASS 12 pruebas; suite Cargo all-features PASS 106 lib + 6 fixture, tres integraciones explícitas omitidas. Hay cambios posteriores de ensamblado/puertos pendientes de validación final.
- Run real `stage003-signals-20261125010606-bc8a49af`: FAIL al conectar Windows→Auth `127.0.0.1:18081`. Los tres contenedores alcanzaron healthy dentro del namespace rootless; eso no demuestra acceso desde Windows. Runner retiró los tres contenedores nuevos y las dos BDD/volúmenes/red de prueba. No se declara verificada ninguna señal real por este intento.
- Preparadas pruebas Rust de pool Rust/Hikari, caída controlada de Products, fallo de dependencia y retorno HTTP autenticado. Evidencia detallada solo se emite tras PASS; tiempos del test no equivalen a aceptación t0/t1.
- Sigue pendiente contrato temporal: tasas de 1m/percentiles de 5m no se presentan como muestras independientes de 1s. Modelo sin cambios, sin entrenamiento/evaluación.
