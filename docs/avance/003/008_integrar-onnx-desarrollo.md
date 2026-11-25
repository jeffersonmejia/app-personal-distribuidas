# 003-008 — integrar onnx desarrollo

Estado: **EN_PROGRESO** · Prioridad: **P0 / orden 008**

Dependencias: 002, 003, 006. Responsable: Backend Rust.

## Objetivo

Conectar las ventanas al adaptador ONNX CPU existente en modo desarrollo.

## Trabajo

Validar hash/schema y muestras antes de inferir; aislar coste CPU; conservar eligibility=false y mostrar datos de desarrollo solo conforme al contrato.

## Criterio de finalización

Diagnóstico y predicción CPU recorren entrada validada→modelo; entrada incompleta/artefacto inválido falla cerrado.

## Modelo

No entrenar; si no hay compatibilidad, entregar al usuario schema y requisitos del artefacto necesario.

## Validación y evidencia

Pruebas de integración y runtime; inferencia sintética no aprueba métricas P0 ni acciones.

## Avance parcial — 2026-11-24 20:16 -05:00

`DevelopmentWindowEngine` conecta el buffer por servicio con los dos adaptadores CPU existentes. Exige 30 muestras contiguas, valida antes de inferir, no publica un par parcial si falla una tarea y permite invalidar la ventana tras perder la fuente. No alimenta recuperación ni el proveedor operativo de predicción; salida siempre inelegible.

Prueba con los dos ONNX y manifiesto/hash reales de desarrollo: PASS dentro de 24 pruebas de inteligencia. Primer intento reveló que los adaptadores creaban dos entornos ONNX por proceso; se comparte uno mediante OnceLock y handles clonados. Segundo intento reveló error de redondeo con medias de constantes 0.2/0.4 superiores al máximo observado; promedio incremental corrige la agregación sin relajar validación ni cambiar el fixture a valores convenientes.

Pendiente: fuente temporal compatible de señales reales, worker CPU aislado y conexión runtime conforme al contrato. Esta prueba de inferencia no es entrenamiento, evaluación externa ni aceptación de métricas ML. No cerrar 008 por el test CPU aislado.
