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
