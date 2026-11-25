# 003 — Observabilidad, incidentes, diagnóstico y predicción

**Prioridad:** P0. **Dependencias:** 001–002. **Estado:** pendiente. **Sin fechas.**

## Telemetría
Prometheus obtiene series temporales (retención 7 días, scrape inicial 1 segundo, ajustable); Grafana las visualiza. PostgreSQL guarda operaciones (90 días) y auditoría separada (365 días). Micrometer/Actuator y health checks; métricas RPS, errores HTTP, p50/p95/p99, CPU, RAM, JVM, Hikari, incidentes, detección y recuperación. Evitar cardinalidad excesiva. Dashboard agrega datos cada 3 segundos y eventos críticos llegan inmediatamente vía WebSocket. Ausencia de datos = desconocido/degradado, no saludable.

## Interfaz AIOps
Cinco rutas principales: **Inicio, Servicios, Incidentes, IA, Ajustes**. Inicio: salud, incidentes, recuperaciones, RPS, p95, errores y dos históricos. Servicios: detalle y grafo interactivo solo lectura React Flow, relaciones reales, estado, nodo probable origen y alternativa móvil. Incidentes: seis estados `DETECTADO`, `EN_DIAGNOSTICO`, `PENDIENTE_APROBACION`, `EN_RECUPERACION`, `RESUELTO`, `FALLIDO` (aprobar solo cuando proceda). IA: predicciones/modelos; Ajustes: usuarios, políticas, evaluaciones. Campana WebSocket con contador, notificaciones INFO/WARNING/CRITICAL, historial, marcas de lectura independientes de resolución.

## Entrenamiento e integración ML mediante Colab (P0)
Entrenar un Random Forest inicial con CRISP-DM en Google Colab usando el CLI oficial ejecutado desde Ubuntu en WSL2. El repositorio y la integración permanecen en Windows. La cuenta del proyecto es Colab estándar gratuita, sin Pro/Pro+: el runtime CPU es la base reproducible. Se puede solicitar GPU solo si la cuenta y Colab la asignan; su disponibilidad, cuotas, memoria y duración pueden variar y no son condición de aceptación ni se deben presentar como garantizadas. El entrenamiento debe poder completarse o reanudarse en CPU y guardar checkpoints/artefactos fuera del runtime efímero. No diseñar el flujo alrededor de SSH o servicios remotos persistentes.

Dataset híbrido: entrenamiento sintético con validación externa de secuencias reales independientes. Sin fuga de datos al particionar: separación por incidente/tiempo/escenario ANTES de cualquier transformación que pueda filtrar información. Balanceo solo sobre partición de entrenamiento; conservar prevalencia real en evaluación. No enviar a Colab secretos, credenciales, datos personales ni telemetría identificable; anonimizar o sintetizar antes de transferir. Registrar versión/hash del código y dataset, configuración, hardware realmente asignado, duración observada, interrupciones, métricas y artefactos. Colab es solo entrenamiento; inferencia CPU de diagnóstico y predicción pertenece al backend AIOps Rust conforme a la arquitectura vigente. Descargar los artefactos al repositorio mediante el flujo del CLI, revisar sus checksums y versionarlos según política de artefactos; no asumir que ONNX funciona sin prueba de compatibilidad. Exportar preprocesador/orden de features/labels.

- Ventana móvil de 30 s; horizonte predictivo 60 s; recolección 1 s; diagnóstico no espera a recopilar 30 segundos tras el fallo cuando hay contexto previo. No confundir clasificación actual con predicción futura.
- Diagnóstico causal híbrido = ML + mapa de dependencias + correlación temporal y evidencia; reportar **causa probable**, no causalidad probada. Priorización de la primera anomalía y dependencias afectadas; incidentes deduplicados.
- Revisión humana si confianza ≥ 0.70; considerar automatización si confianza ≥ 0.90 **y además** evidencia, políticas y auditoría válidas. Umbrales configurables y probabilidades calibradas. Nunca dar por válida una probabilidad como prueba suficiente.
- Metas P0 de evaluación real independiente: F1 macro diagnóstico ≥ 0.85; recall fallos ≥ 0.90; F1 predicción ≥ 0.80. Medir también falsos positivos, precisión por clase, matriz de confusión, anticipación efectiva y latencia de inferencia; no declarar cumplimiento sin evidencia.
- Modelos ONNX versionados, checksums, esquema de features, metadata y activación solo por ADMIN; rollback de versión previa P1. Prohibir carga arbitraria; solo artefactos validados. Si modelo no valida, bloquear recuperaciones basadas en ML, mantener monitorización segura.

## WebSocket/WebRTC
WebSocket autenticado para telemetría y señalización P2P, reintentos con backoff, mensajes tipados y control de origen. WebRTC DataChannel entre hasta dos OPERADORES en sala de incidente, sin vídeo/audio, P1. Nunca enviar tokens/contraseñas por el canal. Fallo de WebRTC no impide recuperación.

## Evidencia de etapa
Series reales, dashboard en vivo, secuencia incidente/causa probable, evaluación externa documentada, ONNX CPU probado, notificaciones en tiempo real, verificación de que no se simularon métricas.
