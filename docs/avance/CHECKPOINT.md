# Checkpoint de continuidad

Leer al iniciar una sesión de trabajo después de `requerimientos.md` y las seis etapas. Confirmar siempre estado real del repositorio, worktree, procesos y herramientas antes de reanudar.

## Sesión activa

- Objetivo: iniciar etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Estado de etapa 003: EN_PROGRESO, 0% verificado; 002 sigue EN_PROGRESO (50%), por lo que los entregables de 003 no pueden considerarse integrados ni validados de extremo a extremo.
- Codex `/status`: consulta más reciente realizada en esta sesión; ventana de 5 horas 87% usado / 13% restante. Umbral solicitado para detenerse: 5% restante. Volver a consultar antes de detener o cuando avance un bloque sustancial.
- Colab: usuario reautorizó desde Ubuntu, pero la salida indicó que la sesión remota `ml` no existía y se podó metadato local stale. Se indicó crearla con `source "$HOME/.local/bin/env" && colab new -s ml`. La revalidación de Codex volvió a pedir OAuth porque el keyring no persiste token y terminó `Aborted`; el estado remoto actual NO está verificado.
- Requisitos activos: CRISP-DM, dos tareas ML (diagnóstico y predicción a 60 s), ventana de 30 s, datos sintéticos más evaluación externa real independiente, exportación ONNX y ejecución local CPU; cuenta Colab estándar gratuita, CPU como base, sin garantía de acelerador/duración.
- Estado de implementación 003: Micrometer/Prometheus y script local están en `6cf98c9`; `mvnw verify` y prueba Prometheus pasan. Pipeline sintético de dos tareas y exportación/verificación ONNX CPU preparado en `ml/train_synthetic.py`; lock/requirements generados; parse AST e imports pasan. Dashboard JSON de seis paneles/3 s parsea correctamente. No se ha entrenado ni exportado modelo, ni se ha importado dashboard a Grafana.
- Bloqueos/dependencias: runtime scrape no verificado porque faltan `.env` y secretos locales de app/bootstrap/JWT; no se arrancó API ni Prometheus. Colab CLI pidió OAuth otra vez por keyring sin backend y no pudo confirmar sesión. Falta etapa 002/secuencias reales; no se pueden declarar métricas de aceptación ni activar ONNX. No enviar datos sensibles a Colab.
- Próximo paso: confirmar la salida de `colab new -s ml`; ejecutar el pipeline sintético en Colab CPU y guardar artefactos como desarrollo no aceptable. Después verificar scrape y dashboard al disponer de configuración local coherente y recoger evaluación externa real.
- Rama actual al crear checkpoint: `feat/etapa-003-observabilidad` (revalidar antes de continuar).
- Últimos commits de etapa 003: `6cf98c950b675896be89d3071d1e60be34e56695` (Prometheus), `bd9c6e3a44d963744ef6f9dd06cfe83981d4e484` (pipeline sintético), `1faadcbebeebd5ad59d33c63e8aa32b91304f68d` (dashboard Grafana), `e226e63dd67e2e17a7a2477693200da2cdf55e90` (puerto de scrape configurable).
