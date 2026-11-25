# Plataforma Autónoma de Diagnóstico y Recuperación de Sistemas Distribuidos

Monorepo para la plataforma AIOps y su laboratorio real de Auth, Productos y Pedidos, con bases segregadas y flujo de pedidos idempotente.

| Tecnología | Uso verificado |
|---|---|
| Java 25, Spring Boot 4.1.2 | AIOps y servicios Auth, Productos y Pedidos |
| PostgreSQL 18.7, Flyway, JPA | Persistencia local segregada por servicio |
| React 19, TypeScript 7, Vite 8 | Cliente AIOps y cliente del laboratorio |
| Docker Engine rootless 29.9.3, WSL2 | Contenedores del laboratorio |

| SOLID | Ejemplo y ubicación |
|---|---|
| S | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/services/OrderApplicationService.java` concentra casos de uso de pedidos. |
| O | `laboratorio/productos/src/main/java/ec/com/jeffersonmejia/laboratorio/productos/features/catalog/application/services/ProductCatalogService.java` usa `ProductCatalogRepository` y admite otro adaptador sin cambiar el servicio. |
| L | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/infrastructure/persistence/JpaOrderRepositoryAdapter.java` implementa el puerto `OrderRepository` consumido por la aplicación. |
| I | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/ports/OrderRepository.java` mantiene un contrato pequeño para historial, idempotencia y persistencia. |
| D | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/services/OrderApplicationService.java` depende de `OrderRepository` y `ProductCatalogPort`, no de adaptadores. |

| ACID | Ejemplo y ubicación |
|---|---|
| A | `JpaOrderRepositoryAdapter.save` persiste pedido e ítems dentro de una transacción local. |
| C | `laboratorio/pedidos/src/main/resources/db/migration/V1__laboratory_orders.sql` aplica checks de cantidad, total, moneda y clave idempotente única por usuario. |
| I | `OrderControllerTest` cubre dos solicitudes concurrentes con la misma clave; la restricción única mantiene un solo pedido. |
| D | El pedido confirmado permanece en PostgreSQL y aparece en historial/detalle tras su creación REST. |

| Seguimiento del experimento OpenRCA | Evidencia |
|---|---|
| Ejecución | `openrca2-581eba39-run3` |
| Entorno de ejecución | Colab CLI; CPU; Shape `Standard`; Variant `DEFAULT` |
| Estado observado al iniciar | `BUSY` |
| Dataset | `anon-ops/ops-lite`, revisión `581eba39d0bfd2d397eded6cd7cbe3303255521a` |
| Inicio observado | `2026-11-24 09:28:46 -05:00` |
| Runtime observado | Colab CPU / `Standard` / `DEFAULT`; `Linux-6.6.159+-x86_64-with-glibc2.39`; Python `3.13.18`; 2 CPUs lógicas; memoria total `13605810176` bytes (≈ `12.67 GiB`, equivalencia calculada) |
| Fin / duración | Fin exacto no capturado; ~23 min observados hasta la pérdida de conexión |
| Métricas y ONNX | No disponibles; no se obtuvo manifest ni artefactos ONNX |
| Resultado | Fallo de transporte: `colab exec` devolvió `RuntimeError: Connection was lost`. No representa un fallo de métricas ni del modelo. |
| Evidencia terminal | `colab status` posterior: `IDLE`; descarga directa del manifest: `File or directory not found`; inspección Python del directorio remoto: `RUN_FILES []` |
| Reintento `openrca2-581eba39-run4` | Ejecución concluida; inicio alrededor de `2026-11-24 09:55:11 -05:00`; Colab CPU / `Standard` / `DEFAULT`; host `Linux-6.6.159+-x86_64-with-glibc2.39`, Python `3.13.18`, 2 CPUs lógicas, memoria total `13605810176` bytes (≈ `12.67 GiB`, equivalencia calculada); `python -u`; dataset `anon-ops/ops-lite`, revisión `581eba39d0bfd2d397eded6cd7cbe3303255521a`; SHA-256 de scripts remotos coincide con locales. Resumen: 455/455 casos procesados, 274 ventanas; sistemas evaluados diagnóstico `[]`, predicción `[]`; 0 omitidos, 30 exclusiones diagnósticas; 201843 filas de diagnóstico y 182966 de predicción. Estado de evaluación `NO_EVALUABLE_FOLDS`; `acceptance_eligible=false`; sin métricas finales ni modelos afirmados. El resumen remoto referencia `/content/ml-runs/openrca2-581eba39-run4/manifest.json`, aún no descargado. Hora final y duración exacta no registradas. |

## Entrenamiento OpenRCA con Colab

El código ML está agrupado en `apps/ml/src/`, las pruebas en `apps/ml/tests/` y la interfaz shell heredada en `apps/ml/scripts/`; sus manifiestos y guía permanecen en `apps/ml/`. El orquestador reutilizable está separado en `tooling/scripts/ml/colab_openrca2.py`; los temporales generales van a `apps/ml/runs/temp/`, y cada corrida guarda su propia evidencia en `apps/ml/runs/colab-orchestrator/<run_id>/`.

Desde la raíz del repositorio en WSL2, el orquestador ejecuta una corrida identificada automáticamente en la sesión `ml`, que debe estar en estado `IDLE`:

```bash
python3 tooling/scripts/ml/colab_openrca2.py run --session ml
```

Si la sesión no existe, crearla con CPU por defecto:

```bash
python3 tooling/scripts/ml/colab_openrca2.py run --session ml --create-session
```

Comprobar ADC antes de ejecutar; si falta, `auth --login` inicia desde WSL2 `gcloud auth application-default login` con los scopes `openid`, `https://www.googleapis.com/auth/cloud-platform`, `https://www.googleapis.com/auth/userinfo.email` y `https://www.googleapis.com/auth/colaboratory`. Después, el orquestador verifica acceso a la API de Colab:

```bash
python3 tooling/scripts/ml/colab_openrca2.py auth
python3 tooling/scripts/ml/colab_openrca2.py auth --login
```

Una GPU se solicita explícitamente solo al crear una sesión nueva, por ejemplo `python3 tooling/scripts/ml/colab_openrca2.py run --session ml-t4 --create-session --gpu T4`.

Consultar o recuperar una corrida sin volver a ejecutar entrenamiento:

```bash
python3 tooling/scripts/ml/colab_openrca2.py status --run-id <run_id>
python3 tooling/scripts/ml/colab_openrca2.py resume --run-id <run_id>
```

El estado persistente, bitácora de eventos, metadatos del runtime, notebook, descargas, validación y archivos temporales se guardan en `apps/ml/runs/colab-orchestrator/<run_id>/` (ignorado por Git); `state.json` registra el estado de Colab, la sonda del runtime y hashes SHA-256 del código y requisitos. El resumen registra solo métricas/estados emitidos por el evaluador. ONNX se valida con `uv` solo si están todos los artefactos y coinciden los hashes; de lo contrario se guarda el motivo `NOT_RUN`. Los resultados temporales remotos se escriben bajo `/content/ml-runs/<run_id>/`.
