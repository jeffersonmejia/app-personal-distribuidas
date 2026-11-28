# AGENTS.md — Guía operativa de Codex

## 1. Misión, prioridad y límites

- Priorizar la plataforma AIOps sobre el laboratorio. P0 es estricto; P1 se implementa solo si no desplaza P0.
- La arquitectura objetivo mantiene AIOps en Rust, sus agentes como `features/agents` dentro de esa plataforma y los tres servicios del laboratorio en Spring Boot. Esta arquitectura documenta el destino, pero **no autoriza por sí sola a migrar código**.
- No iniciar ni continuar cambios de migración Java → Rust hasta que el usuario los solicite expresamente. Mientras estén pausados, preservar intactos los cambios Java/Rust preexistentes y no incluirlos en commits de otras tareas.
- No inventar endpoints, contraseñas, configuración, infraestructura, métricas, pruebas ni resultados. Si falta herramienta, credencial o permiso, informar `BLOQUEADO` con la causa y la acción necesaria.
- No retirar AIOps Java, habilitar recuperación ni declarar terminado un criterio sin paridad y evidencia verificables.

## 2. Fuentes de verdad y uso eficiente del contexto

- Para cualquier cambio de código, leer primero `docs/requerimientos.md` y las seis etapas `docs/etapas_aiops/001_...` a `006_...`; al inicio de la sesión, leer también `docs/avance/CHECKPOINT.md` si existe. El checkpoint orienta, pero no reemplaza la comprobación actual de Git, archivos y procesos.
- Consultar según el trabajo: `README.md` para el resumen público, `docs/avance/ESTADO.md` para el estado por etapa, `docs/avance/CRITERIOS.md` para aceptación y evidencia, `docs/avance/BITACORA.md` para historia de ejecuciones, y `docs/avance/DECISIONES.md` para decisiones arquitectónicas. Leer la entrada pertinente, no copiar toda la bitácora en el prompt.
- Usar los archivos del repositorio como memoria persistente. Dar actualizaciones breves con ruta y encabezado/criterio relevante; no volver a transcribir requisitos, logs ni resultados que ya estén documentados. Antes de actuar, revalidar el estado vivo que pueda haber cambiado.
- Antes de trabajo sostenido, revisar `git status --short --branch`, `git log -10 --oneline --decorate`, worktrees relevantes y procesos/servicios que se usarán. Mantener separados los cambios previos y los de la tarea actual.
- Preferir `rg`/`rg --files` para localizar código. Revisar solo el código y evidencia necesarios después de la lectura normativa; no repetir inspecciones completas sin una razón nueva.

## 3. Entornos, rutas y acceso

- Windows 11 es el entorno principal de desarrollo y ejecución de Rust, Spring Boot del laboratorio, React, Codex y Git. El repositorio permanece en Windows.
- Ubuntu en WSL2 se usa para Docker Engine rootless del laboratorio y para Colab CLI. No mover el repositorio ni convertir WSL2 en entorno principal. Docker Desktop se reserva para PostgreSQL vía Compose.
- No exponer Docker por TCP público ni entregar sockets Docker a servicios web. ONNX se ejecuta localmente en CPU.
- Mantener servicios y bases en loopback con puertos/configuración documentados. No asumir que un servicio sigue activo: comprobar su estado antes de usarlo y al terminar informar recursos que deban permanecer encendidos.
- Secretos y tokens permanecen en el entorno local ignorado por Git; no imprimirlos, registrarlos, copiarlos a notebooks ni incluirlos en commits.

## 4. Entrenamiento ML: flujo existente y repetible

- Entrenar o evaluar solo cuando el usuario lo indique expresamente. Cuando lo indique, usar el flujo ya implementado; no crear un notebook o pipeline paralelo ni duplicar lógica existente.
- El código fuente/pipeline/validadores se mantiene en `apps/ml/src/`; las regresiones en `apps/ml/tests/`; la configuración de `uv`/Colab y el README del proyecto en la raíz `apps/ml/`. La interfaz shell heredada queda en `apps/ml/scripts/`. El orquestador reutilizable se mantiene en `tooling/scripts/ml/colab_openrca2.py`, fuera de los archivos de modelo. Revisar los argumentos y comportamiento de `apps/ml/src/{evaluate_openrca2.py,openrca2_features.py,train_hybrid.py}` y `apps/ml/requirements-colab.txt` antes de modificarlos.
- Ejecutar desde la raíz del repositorio en Ubuntu WSL2. Comprobar acceso o completar login interactivo y luego iniciar una corrida:

  ```bash
  python3 tooling/scripts/ml/colab_openrca2.py auth
  python3 tooling/scripts/ml/colab_openrca2.py auth --login
  python3 tooling/scripts/ml/colab_openrca2.py run --session ml
  ```

- `auth --login` solicita ADC con los scopes usados por el CLI de Colab y valida el acceso a la API. El login requiere la interacción/autorización de la cuenta en el navegador; nunca pedir ni guardar el código OAuth en archivos del repositorio.
- La cuenta del proyecto es Colab estándar gratuita. CPU es el perfil base; GPU, TPU, memoria y duración dependen de la asignación/cuota y no se garantizan. Una sesión ausente se crea explícitamente con `run --session ml --create-session` (CPU por defecto). Solo pedir GPU al crear otra sesión mediante `--gpu T4`, `L4`, `G4`, `H100` o `A100`; no cambiar hardware en silencio. Registrar siempre el hardware realmente observado.
- El script crea `run_id`, bloquea ejecuciones duplicadas por ID y por sesión, captura runtime y hashes, instala requisitos, sube las fuentes, transmite progreso, descarga resultados y valida artefactos si existen. No iniciar otra ejecución si ya hay una activa.
- Después de una interrupción usar `status --run-id <run_id>` y `resume --run-id <run_id>`. `resume` solo inspecciona y recupera evidencia; nunca vuelve a ejecutar entrenamiento. La salida local se conserva en `apps/ml/runs/colab-orchestrator/<run_id>/` (ignorada por Git); la ruta remota `/content/ml-runs/<run_id>/` es efímera. Descargar y revisar manifiesto, hashes y artefactos antes de afirmar resultados.
- Mantener el código fuente/modelos en `apps/ml/src/`; regresiones en `apps/ml/tests/`; scripts reutilizables de operación en `tooling/scripts/ml/`. Todo temporal general (sondas, lanzadores, cachés, helpers de una sola vez o archivos generados) va bajo `apps/ml/runs/temp/` (ignorado por Git). Salidas/checkpoints de entrenamiento van a `apps/ml/runs/colab-orchestrator/<run_id>/`. No dejar código ni artefactos temporales en la raíz de `apps/ml/` ni junto a los módulos del modelo. Si un helper pasa a ser herramienta estable, moverlo a `tooling/scripts/ml/` y documentarlo.
- Seguir CRISP-DM y la etapa 003: datos híbridos sintéticos/reales, evaluación externa independiente, partición por incidente/tiempo/escenario antes de transformaciones, balanceo solo en entrenamiento y prevalencia real en evaluación. No enviar secretos ni datos identificables. Registrar fuente/revisión/hash, configuración, runtime exacto, interrupciones, duración observada, métricas y artefactos.
- Se requieren dos tareas ONNX: diagnóstico y predicción a 60 s, ventanas 30 s y scrape objetivo 1 s. No atribuir causalidad solo a Random Forest; combinar modelo con mapa de dependencias, cronología y evidencia. Metas P0: diagnóstico F1 macro ≥85%, recall de fallos ≥90%, F1 predictivo ≥80%. Umbrales incumplidos o `NO_EVALUABLE_FOLDS` significan pendiente, no aprobación. No activar artefactos inelegibles.
- README y `docs/avance/CRITERIOS.md` contienen el último resultado conocido; verificar si cambiaron antes de repetirlo. No copiar métricas antiguas como si fueran las del nuevo run.
- El artefacto ONNX de diagnóstico más reciente confirmado por el usuario es `apps/ml/runs/colab/20261115T195118Z/diagnosis_rf_dev_synthetic.onnx`. Su SHA-256 debe coincidir con el manifiesto de ese run; el manifiesto indica `artifact_kind=development_only_synthetic` y `acceptance_eligible=false`. Mantenerlo solo en desarrollo, sin activar acciones automáticas ni presentarlo como aprobado; revisar el manifiesto y el esquema ONNX antes de cualquier integración.

## 5. Arquitectura, límites y contratos

- Monorepo principal: `apps/aiops/{server,client,contracts}`, `apps/laboratorio/{auth,productos,pedidos,client}`, `apps/ml`, `infra/{database,observabilidad,sonarqube}`, `quality/tests`, `tooling/{scripts,maven-wrapper}` y `docs/{avance,arquitectura,etapas_aiops}`.
- AIOps Rust se organiza por features y arquitectura hexagonal (`domain`, `application`, `infrastructure`, `presentation`) con módulos transversales compartidos. El dominio no depende de HTTP, SQL, gRPC, Docker ni frameworks; los casos de uso dependen de puertos. Los agentes son una feature interna de AIOps, no una aplicación hermana; cualquier binario remoto es un target de la misma workspace.
- Laboratorio Spring Boot usa `features/<feature>/{domain,application/{ports,services},infrastructure/{adapters,persistence},presentation}` y `shared` transversal. El dominio no depende de Spring, JPA ni HTTP; la aplicación consume puertos.
- Frontends React/TypeScript usan `features`/`shared`, CSS Modules, tokens semánticos MD3 y temas claro/oscuro. Diseño mobile-first, navegación inferior de máximo cinco elementos, icono junto/al final del texto, títulos sin redundancia, radios prominentes y sombras leves. Calcular colores desde semillas; evitar colores hardcodeados. `#A80058` es una semilla provisional de Banco Guayaquil, no un token certificado.
- Publicar OpenAPI, DTOs, errores y esquemas de eventos WebSocket versionados antes de consumirlos en frontend. No inventar rutas ni presentar mocks como implementación final. REST para operaciones; WebSocket para eventos/señalización; WebRTC DataChannel entre operadores es P1.
- PostgreSQL AIOps y una instancia separada para las tres BDD del laboratorio. Mantener migraciones SQL versionadas, validación de esquema al arranque, transacciones ACID locales y límites/timeouts parametrizados. JPA/Hibernate aplican solo al laboratorio.

## 6. Seguridad, consistencia y recuperación

- Ambos stacks aplican autenticación y RBAC server-side, OWASP Top 10:2025, SQL parametrizado, validación/escape XSS, CSP/CORS/CSRF según flujo, SSRF allowlist, rate limit, encabezados seguros y logs JSON correlacionados sin secretos. Spring Security se aplica únicamente al laboratorio.
- AIOps: roles ADMIN/OPERADOR; bootstrap seguro sin cuentas predeterminadas; access JWT de 15 minutos; refresh de 7 días con rotación y revocación familiar. Laboratorio Auth es independiente.
- Ejecutar una acción segura solo con política, evidencia, ML validado si aplica y auditoría. Acciones críticas requieren aprobación humana. Executor Docker aislado, allowlist y comandos tipados; máximo 2 reinicios por incidente, hasta 3 reintentos con backoff y cooldown de 60 segundos, configurables. Circuit breaker protege al consumidor, pero no significa reparación.
- Si PostgreSQL AIOps falla, monitoreo/inferencia pueden degradarse; suspender acciones que requieran permisos o auditoría. Auditoría append-only lógica: 365 días; historial operativo: 90 días; Prometheus: 7 días. Backups `pg_dump` diarios, 7 días de retención y restauración semanal.

## 7. Calidad, pruebas y aceptación

- **No compilar por rutina.** Editar o inspeccionar un archivo no implica volver a compilar. Si el usuario indica «no compilar», no ejecutar compilaciones hasta que las autorice expresamente; esto incluye comandos que compilan implícitamente (`cargo check/test/run`, Maven, builds frontend y reconstrucción de imágenes).
- Antes de plantear una compilación, aislar el fallo con logs, respuestas reales, datos persistidos y artefactos/binarios existentes. Distinguir fallo de transporte, timeout de preparación y fallo funcional; no reconstruir ni levantar toda la pila para depurar un problema puntual. Si una compilación está autorizada y resulta imprescindible, limitarla al componente afectado y explicar qué cambio concreto valida. No repetir compilaciones o suites que ya pasaron sin una razón nueva verificable.
- Registrar RPS medido sin inventar meta, p50/p95/p99 y errores. Separar carga nominal del caos inducido y tiempos humanos. Umbrales iniciales: `K6_TARGET_VUS=100`, `K6_HTTP_P95_MS=500`, `K6_HTTP_ERROR_RATE=0.01` (estrictamente <1%), `INCIDENT_DETECTION_MAX_MS=5000`, `INCIDENT_RECOVERY_MAX_MS=30000`; configuración vía `.env`/ADMIN dentro de límites y snapshot en reportes.
- Los cinco fallos son caída, latencia, 5xx, dependencia y CPU/RAM. Medir `t0` inicio efectivo, `t1` detección y `t2` recuperación verificada. No afirmar recuperación por el mero hecho de abrir circuit breaker.
- Quality Gate: cobertura nueva ≥80%, duplicación ≤3%, sin vulnerabilidades críticas nuevas. JaCoCo/Vitest cuentan como cobertura; k6 no. CI valida builds, integración, contratos y Sonar cuando el servicio esté accesible. Nunca adaptar umbrales para aparentar aprobación.
- No afirmar suites ejecutadas sin salida real. No añadir ni ejecutar pruebas salvo que el usuario lo solicite. Si un criterio requiere una prueba no autorizada, informar `NO EJECUTADO` y dejar pendiente solo ese criterio de aceptación; continuar y cerrar el trabajo de código cuando la implementación esté completa, usando revisión estática y comprobaciones que no compilen. Nunca pedir ni presionar al usuario para que ejecute la prueba.
- Cerrar un P0 solo con integración real, criterios medidos cumplidos, seguridad, evidencia reproducible, documentación actualizada y commit semántico. Si no, mantener `PENDIENTE`, `EN_PROGRESO` o `BLOQUEADO` según evidencia. No implementar P1 sacrificando P0.

## 8. Colaboración y Git

- Backend es propietario de AIOps Rust, agentes, ML/ONNX, base, ejecutores, contratos, observabilidad, pruebas backend, CI y servicios Spring Boot del laboratorio; es integrador único de merges revisados. Frontend es propietario de ambos React, tokens y UX, y conecta solo contratos acordados. Usar worktrees/ramas separados y coordinar cambios compartidos antes de editar.
- Analizar dependencias y delegar tareas independientes en subagentes cuando sea útil; asignar alcance/archivos concretos, evitar ediciones compartidas concurrentes y hacer la integración/verificación desde el agente principal. No crear agentes para tareas triviales.
- Commits semánticos: `feat:`, `fix:`, `chore:`, `docs:`, `security:`, `test:`, `refactor:`; un commit por cambio lógico. No incluir secretos, saltar hooks ni hacer merges destructivos. Usar `apply_patch` para parches cuando proceda.
- `main` protegida. No hacer push ni merge sin autorización/instrucción aplicable. Revisar diff y autoría de cada archivo antes de integrar.

## 9. Continuidad y documentación de avance

- **No crear ni modificar archivos `.md` sin una petición expresa del usuario.** No actualizar automáticamente bitácora, checkpoint, estado, criterios, decisiones ni README al trabajar en código. Esta prohibición del usuario prevalece sobre las actualizaciones documentales automáticas indicadas a continuación. Editar `AGENTS.md` únicamente cuando el usuario lo solicite expresamente.
- La continuidad activa al pausar la etapa 004, microtarea 3, está en `docs/avance/CHECKPOINT.md`, encabezado `Pausa — 2026-11-24 23:10 -05:00 — etapa 004, microtarea 3`.

- `docs/avance/ESTADO.md` es la fuente de verdad de etapas 001–006, estado `PENDIENTE / EN_PROGRESO / BLOQUEADO / VERIFICADO`, porcentaje medible, responsable, dependencias y próxima acción.
- En cada sesión sustancial, feature terminada, bloqueo y antes de cada merge, añadir a `docs/avance/BITACORA.md` la hora real de ejecución, agente/worktree/rama, etapa e ID de requisito, cambios/archivos, comandos con resultados `PASS/FAIL/NO EJECUTADO`, métricas reales, hash de commit, bloqueo y paso siguiente.
- Mantener `docs/avance/DECISIONES.md` con decisiones, motivos y consecuencias; no sustituir acuerdos sin registrar aprobación. Actualizar `docs/avance/CRITERIOS.md` con evidencia verificable y fecha de última comprobación; no marcar `VERIFICADO` sin reproducción.
- No borrar historial de avance. El backend integrador consolida bitácora y criterios tras merges; cada agente conserva el registro de su contribución.
- Antes de parar por un umbral de uso que haya pedido el usuario, actualizar `docs/avance/CHECKPOINT.md` con etapa/objetivo, estado revalidado, cambios y commits, comandos/resultados, bloqueos, siguiente acción y uso Codex obtenido por `/status` si está disponible. No inventar ese valor; si no está disponible, indicarlo.

## 10. README y estilo de respuesta

- README público: título, párrafo breve, tabla de tecnologías, tabla SOLID letra por letra S/O/L/I/D con ubicaciones verificadas y tabla ACID A/C/I/D con ejemplos reales. El usuario puede pedir explícitamente contenido operativo adicional; en ese caso agregarlo sin inventar evidencia.
- Mantener respuestas operativas breves, con rutas exactas a la evidencia y separar estado confirmado de inferencias o trabajo pendiente. No duplicar en la respuesta el contenido que ya está en los archivos fuente.
