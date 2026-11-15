# Checkpoint de continuidad

Leer al iniciar una sesión de trabajo después de `requerimientos.md` y las seis etapas. Confirmar siempre estado real del repositorio, worktree, procesos y herramientas antes de reanudar.

## Sesión activa

- Objetivo: iniciar etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Estado de etapa 003: EN_PROGRESO, 0% verificado; 002 sigue EN_PROGRESO (50%), por lo que los entregables de 003 no pueden considerarse integrados ni validados de extremo a extremo.
- Codex `/status`: consulta más reciente realizada en esta sesión; ventana de 5 horas 82% usado / 18% restante. Umbral solicitado para detenerse: 5% restante. Volver a consultar antes de detener o cuando avance un bloque sustancial.
- Colab: según salida compartida anteriormente, CLI instalado en WSL y sesión `ml` READY/IDLE en CPU; esta sesión aún no ha vuelto a comprobar ni ejecutar el runtime.
- Requisitos activos: CRISP-DM, dos tareas ML (diagnóstico y predicción a 60 s), ventana de 30 s, datos sintéticos más evaluación externa real independiente, exportación ONNX y ejecución local CPU; cuenta Colab estándar gratuita, CPU como base, sin garantía de acelerador/duración.
- Estado de implementación 003: Micrometer Prometheus añadido; Actuator expone `health,prometheus`; Prometheus scrapea loopback cada segundo; script PowerShell fija retención de 7 días y listener loopback. Pruebas `mvnw verify` y `SecurityConfigurationTest` pasan; sintaxis de script y `git diff --check` pasan. Sin dashboard Grafana ni modelos ML todavía.
- Bloqueos/dependencias: runtime scrape no verificado porque faltan `.env` y secretos locales de app/bootstrap/JWT; no se arrancó API ni Prometheus. Faltan servicios laboratorio y secuencias reales; no se pueden declarar métricas de aceptación ni integrar ONNX operativo. No enviar datos sensibles a Colab.
- Próximo paso: preparar dataset/esquema y pipeline ML reproducible, sintético claramente etiquetado, y construir dashboard con series reales después de comprobar scrape; mantener resultados de modelo y cumplimiento pendientes hasta evaluación independiente real.
- Rama actual al crear checkpoint: `feat/etapa-003-observabilidad` (revalidar antes de continuar).
