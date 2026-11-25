# 003-009 — diagnostico hibrido

Estado: **PENDIENTE** · Prioridad: **P0 / orden 009**

Dependencias: 006, 008. Responsable: Backend Rust.

## Objetivo

Combinar salida del modelo, dependencias y cronología como causa probable.

## Trabajo

Conservar evidencia y precedencia temporal; tratar ambigüedad/ausencia de modelo; no declarar causalidad ni recuperación por circuit breaker.

## Criterio de finalización

Casos de dependencia/primera anomalía y límites del diagnóstico reproducibles con datos persistidos.

## Modelo

Puede desarrollarse lógica con modelo de desarrollo; aceptación usa 010.

## Validación y evidencia

Pruebas Rust + fallos reales controlados; registrar t0/t1 sin atribuir recuperación.
