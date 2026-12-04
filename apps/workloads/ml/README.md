# Entrenamiento y evaluación ML AIOps

## Modelos

El código de entrenamiento, evaluación, features y validadores está en `src/`; las regresiones están en `tests/`. Los manifiestos (`pyproject.toml`, `uv.lock`, `requirements-colab.txt`) permanecen en la raíz del proyecto. Las operaciones de Colab se invocan con `dev-tools ml colab`; sus salidas se guardan bajo `runs/colab-orchestrator/`. Los temporales generales van a `runs/temp/` y los resultados reproducibles de cada corrida a `runs/<tipo>/<run_id>/`; ambas salidas están ignoradas por Git.

Para un prototipo CRISP-DM de detección de anomalías con telemetría exportada de HealOps, abre el [cuaderno de Colab](notebooks/healops_telemetry_anomaly_crisp_dm.ipynb). Entrena por servicio a partir de un período saludable revisado; no se incluye un dataset operacional.

`src/train_synthetic.py` genera dos Random Forest de desarrollo: diagnóstico actual y alerta de incidente dentro de 60 s, con ventanas de 30 s. `src/train_hybrid.py` entrena con episodios sintéticos y RCAEval RE1-OB, reservando RE2-OB como holdout externo. Los artefactos sintéticos e híbridos previos son solo de desarrollo y no se deben activar.

La segunda evaluación RCAEval obtuvo F1 macro de diagnóstico 0,1713, recall de fallos 0,8417 y F1 predictivo 0,0504; no alcanza los umbrales P0 (0,85/0,90/0,80). RE2-OB no contiene etiquetas HTTP 5xx. El benchmark no representa la telemetría del producto y muestrea cada 5 s frente al scrape objetivo de 1 s.

## Evaluación OpenRCA 2.0

La evaluación usa la revisión `581eba39d0bfd2d397eded6cd7cbe3303255521a` de `anon-ops/ops-lite`. Extrae features solo de cuatro parquet de telemetría; después agrega etiquetas de `label.json` y tiempos de `env.json`. Los folds dejan un sistema completo fuera del entrenamiento. Diagnóstico y predicción se evalúan por separado, con cobertura por sistema y clases de entrenamiento/test reportadas. El evaluador guarda un manifiesto de cobertura aun cuando no hay folds suficientes; esa salida no equivale a métricas aceptadas.

Una corrida CPU Standard procesó los 455 casos en aproximadamente 25 minutos, pero no calculó métricas: el evaluador conjunto terminó con `no leave-one-system-out fold had sufficient training/evaluation classes`. Esa versión no reportaba por separado qué tarea o sistema impedía evaluar. No hubo resultado de aceptación ni modelos finales de esa corrida. La revisión del evaluador y las regresiones pasan; la nueva evaluación completa sigue pendiente.

Aunque una corrida produzca métricas y ONNX, los candidatos permanecen `acceptance_eligible=false` y `production_eligible=false`. Los tres sistemas externos son evidencia limitada, no datos operativos del producto. No reducir umbrales ni inferir causalidad desde Random Forest. El schema OpenRCA de cinco features no coincide con el schema Java actual.

## Ejecutar en Colab desde WSL2

Usar la cuenta estándar con CPU; GPU, duración y disponibilidad no están garantizadas. No se requieren secretos ni telemetría identificable. Reemplazar el identificador de salida por uno nuevo para cada corrida:

```sh
run_id=openrca2-581eba39-run3
remote_output="/content/ml-runs/$run_id"
local_output="apps/workloads/ml/runs/colab/$run_id"
colab --auth=adc install -s ml -r apps/workloads/ml/requirements-colab.txt
colab --auth=adc upload -s ml apps/workloads/ml/src/evaluate_openrca2.py /content/evaluate_openrca2.py
colab --auth=adc upload -s ml apps/workloads/ml/src/openrca2_features.py /content/openrca2_features.py
colab --auth=adc upload -s ml apps/workloads/ml/src/train_hybrid.py /content/train_hybrid.py
printf '%s\n' '!python /content/evaluate_openrca2.py' | colab --auth=adc exec -s ml --timeout 0 --env "AIOPS_ML_OUTPUT_DIR=$remote_output" --env 'AIOPS_ML_HARDWARE=CPU Standard'
mkdir -p "$local_output"
colab --auth=adc download -s ml "$remote_output/manifest.json" "$local_output/manifest.json"
colab --auth=adc download -s ml "$remote_output/diagnosis_rf_openrca2.onnx" "$local_output/diagnosis_rf_openrca2.onnx"
colab --auth=adc download -s ml "$remote_output/prediction_rf_openrca2.onnx" "$local_output/prediction_rf_openrca2.onnx"
uv run --project apps/workloads/ml python apps/workloads/ml/src/validate_openrca2_artifacts.py "$local_output" --output "quality/evidence/model/openrca2-validation-$run_id.json"
colab --auth=adc log -s ml -o "$local_output/AIOps_ML_OpenRCA2.ipynb"
colab --auth=adc stop -s ml
```

Si el evaluador termina con `NO_EVALUABLE_FOLDS`, descargar el `manifest.json` y el cuaderno de logs; no descargar ONNX que no se hayan generado. Detener Colab después de preservar la evidencia. Los artefactos y cuadernos locales quedan bajo `apps/workloads/ml/runs/` (ignorado por Git); los manifiestos y validaciones depurados se guardan en `quality/evidence/model/`.

`src/validate_openrca2_artifacts.py` comprueba checksums de código y modelos, schema y metadatos ONNX, ONNX checker e inferencia con ONNX Runtime CPU. También contrasta métricas con los umbrales P0, cobertura de clases y cobertura por sistema. La validación técnica no convierte candidatos en modelos aptos para producción.
