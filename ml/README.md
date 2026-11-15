# Entrenamiento ML AIOps

`train_synthetic.py` prepara dos Random Forest de desarrollo (diagnóstico actual y alerta de incidente en los siguientes 60 segundos), usando ventanas de 30 s muestreadas a 1 s. La partición de evaluación reserva episodios completos para evitar compartir una secuencia entre entrenamiento y evaluación. Exporta ambos modelos a ONNX y comprueba predicciones/probabilidades con ONNX Runtime CPU.

El script genera datos sintéticos explícitos. Sus métricas sirven solo para comprobar el pipeline; el manifiesto establece `acceptance_eligible=false`. No usar esos valores para afirmar los umbrales P0 ni activar recuperación. La aceptación requiere evaluar contra secuencias reales independientes, con origen, incidentes, topología y cronología documentados. El esquema de features es provisional hasta mapearlo a las series reales de Prometheus.

Dependencias declaradas en `pyproject.toml`; generar/actualizar `uv.lock` con `uv lock` y exportar el conjunto para el CLI Colab con `uv export --locked --no-dev --format requirements-txt --output-file requirements-colab.txt`. Desde WSL2, en la raíz compartida del repositorio, ejecutar `colab install -s ml -r ml/requirements-colab.txt` y `colab exec -s ml -f ml/train_synthetic.py`. La salida se crea en `ml-runs/synthetic-development` dentro del runtime; descargarla con `colab download` antes de que la sesión efímera termine.

La ejecución en Colab todavía no se realizó. No subir secretos, datos personales ni telemetría identificable. Para evaluación real, la ingesta y procedencia de los datos se añadirán cuando los servicios del laboratorio produzcan secuencias utilizables.
