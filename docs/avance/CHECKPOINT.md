# Checkpoint de continuidad

Leer al iniciar una sesión de trabajo después de `requerimientos.md` y las seis etapas. Confirmar siempre estado real del repositorio, worktree, procesos y herramientas antes de reanudar.

## Sesión activa

- Objetivo: iniciar etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Estado de etapa 003: EN_PROGRESO, 50% verificado (2/4 criterios P0); 002 sigue EN_PROGRESO (50%), así que aún no se puede considerar validada la aceptación ML de extremo a extremo.
- Codex `/status`: tras el reinicio de ventana observado en esta sesión, última lectura disponible fue 1% usado / 99% restante en ventana de 5 horas. Volver a consultar `/status` periódicamente y detener el trabajo al llegar a 5% restante; actualizar este checkpoint con la lectura real antes de parar.
- Colab: `colab --auth=adc new -s ml` devolvió `Session READY`. El lanzador consultó el estado antes de entrenar y registró CPU/Standard/DEFAULT/IDLE. `google-colab-cli` v0.8.0 y `gcloud` 593.0.0 están instalados en Ubuntu WSL. ADC funcionó con `--auth=adc`. No se requiere `.pem`. El último estado reportado por el usuario fue IDLE después de la ejecución; no es consulta remota en vivo.
- Requisitos activos: CRISP-DM, dos tareas ML (diagnóstico y predicción a 60 s), ventana de 30 s, datos sintéticos más evaluación externa real independiente, exportación ONNX y ejecución local CPU; cuenta Colab estándar gratuita, CPU como base, sin garantía de acelerador/duración.
- Estado de implementación 003: Prometheus y script local implementados, pero scrape runtime pendiente por `.env`/secretos locales ausentes; Grafana tiene dashboard JSON de seis paneles/3 s, aún sin importación ni series reales. Entrenamiento sintético Colab completado en CPU/Standard, run `20261115T195118Z` (10.128 ventanas, ventana 30 s, horizonte 60 s). Se descargaron manifiesto, dataset, ambos ONNX y el notebook a `ml-runs/colab/20261115T195118Z/`; `ml/validate_artifacts.py` verificó hashes, ONNX checker e inferencia CPU de ambos modelos — PASS. El notebook no se subió a Drive/Colab web. Manifiesto marca `development_only_synthetic` y `acceptance_eligible=false`.
- Bloqueos/dependencias: scrape runtime requiere configuración local válida y Prometheus; dashboard requiere Grafana/datasource/series reales. Faltan etapa 002 y secuencias reales independientes, por tanto las métricas sintéticas no permiten declarar aceptación ni activar ONNX. No enviar datos sensibles a Colab.
- Próximo paso: terminar servicios/datos de 002; luego verificar scrape Prometheus y dashboard Grafana con series reales y ejecutar evaluación independiente. Mantener los modelos sintéticos solo como artefactos de desarrollo.
- Rama actual al crear checkpoint: `feat/etapa-003-observabilidad` (revalidar antes de continuar).
- Últimos commits de etapa 003: `6cf98c950b675896be89d3071d1e60be34e56695` (Prometheus), `bd9c6e3a44d963744ef6f9dd06cfe83981d4e484` (pipeline sintético), `1faadcbebeebd5ad59d33c63e8aa32b91304f68d` (dashboard Grafana), `e226e63dd67e2e17a7a2477693200da2cdf55e90` (puerto de scrape configurable).
- Trabajo local pendiente de commit: `ml/train_synthetic.py`, `ml/README.md`, `ml/run_colab_training.sh`, `ml/validate_artifacts.py` y documentación de avance. Los artefactos generados en `ml-runs/` están ignorados y son locales.
