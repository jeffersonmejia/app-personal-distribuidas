# 003-008 — integrar onnx desarrollo

Estado: **PENDIENTE** · Prioridad: **P0 / orden 008**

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
