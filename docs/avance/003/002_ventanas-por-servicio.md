# 003-002 — ventanas por servicio

Estado: **VERIFICADO** · Prioridad: **P0 / orden 002**

Dependencias: 001. Responsable: Subagente Rust.

## Objetivo

Crear buffer acotado para 30 muestras consecutivas de un mismo servicio.

## Trabajo

Reutilizar DiagnosisSample/from_window; rechazar duplicados y muestras antiguas, reiniciar gaps, limitar servicios y memoria.

## Criterio de finalización

Tests de aislamiento, continuidad, duplicados, límite y ausencia de features; módulo conectado a application, sin activar modelos.

## Modelo

No requiere entrenamiento.

## Validación y evidencia

Cargo tests dirigidos y compilación; no acredita inferencia operativa.

## Resultado

Implementado `apps/aiops/server/src/features/intelligence/application/diagnosis_window.rs`, exportado en `application/mod.rs`. API `new(max_services)`, `record`, `ready_window`, `remove_service`, `service_count`, `sample_count`. Límite de 30 muestras por servicio y máximo configurable de servicios, sin evicción implícita; hueco temporal reinicia, timestamp repetido/antiguo se rechaza. `None` se conserva y `from_window` rechaza entradas incompletas.

`cargo test --manifest-path apps/aiops/server/Cargo.toml --locked --offline diagnosis_window::tests` — PASS 7/7, incluye más de 30 muestras y recuperación cuando sale una muestra ausente. Primera corrida 6/7 por precisión float del fixture; se corrigió fixture .4 a .5 exacto, sin cambiar validadores, y reejecución final 7/7 PASS. Rustfmt de los dos archivos ejecutado. El buffer no se conecta aún al collector/runtime (008); no se ejecuta modelo.
