# AGENTS.md — Contrato obligatorio para Codex

## Prioridad y lectura
Antes de modificar código, leer `requerimientos.md` y **todas** las etapas `docs/etapas_aiops/001_...` a `006_...`. Cumplir P0 estricto, P1 condicionado. No utilizar fechas ni inventar resultados, infraestructura, contraseñas o endpoints. El sistema AIOps tiene prioridad sobre el laboratorio. Cuando una instrucción contradiga una decisión, registrar el conflicto y resolverlo antes de implementar.

## Continuidad entre sesiones
Al inicio de cada sesión, después de leer los requisitos normativos, leer `docs/avance/CHECKPOINT.md` si existe. Revalidar rama, archivos y procesos contra el estado actual antes de continuar; el checkpoint orienta el siguiente paso y no sustituye evidencia actual. Antes de detener trabajo por el umbral de uso solicitado por el usuario, guardar en ese archivo la etapa, objetivo, estado verificable, cambios sin commit/commits, comandos/resultados, bloqueos, siguiente acción y uso Codex consultado mediante `/status`.

## Entorno confirmado
**Windows 11 es el host de desarrollo y ejecución** de Rust, Spring Boot del laboratorio, React, Codex y Git. Docker Desktop ejecuta PostgreSQL mediante Docker Compose y solo PostgreSQL. Docker Engine rootless en Ubuntu WSL2 aloja los contenedores de laboratorio; WSL2 NO es el entorno de desarrollo principal ni se migra allí el repositorio. Docker rootless ya arrancó en las comprobaciones del usuario, pero límites cgroup y comunicación segura con Windows siguen por validar. No exponer sockets a TCP público ni entregar socket Docker a los servicios web. ONNX corre con CPU local.

## Arquitectura y contratos
- Monorepo: `apps/aiops/{server,client}`, `apps/laboratorio/{auth,productos,pedidos,client}`, `apps/ml`, `infra/{database,observabilidad,sonarqube}`, `quality/tests`, `tooling/{scripts,maven-wrapper}`, `contracts`, `docs/{avance,arquitectura,etapas_aiops}`. La plataforma AIOps está en Rust; la gestión y las capacidades de agentes son features adicionales dentro de AIOps, no una aplicación hermana. Los servicios del laboratorio permanecen en Spring Boot.
- Backend AIOps Rust: organizar `apps/aiops/server` por features y arquitectura hexagonal (domain, application, infrastructure, presentation), con módulos transversales compartidos. Incluir `features/agents` para identidad, enrolamiento, estado, políticas, órdenes, ejecución local e historial de agentes; cualquier binario remoto se mantiene como target interno de la misma workspace. El dominio no depende de HTTP, SQL, gRPC, Docker ni frameworks; los casos de uso dependen de puertos. Usar contratos versionados. SOLID y patrones solo con justificación; mantener transacciones ACID locales y no abrirlas durante llamadas de red.
- Backend del laboratorio Spring Boot: `features/<feature>/{domain,application/{ports,services},infrastructure/{adapters,persistence},presentation}`, con `shared` transversal. Dominio sin Spring/JPA/HTTP; solo puertos dependen de interfaces, no adaptadores.
- Frontend React TS: features/shared, CSS Modules, tokens semánticos MD3, temas claro/oscuro. Móvil primero, navbar inferior máximo cinco elementos, iconos junto/al final del texto, nunca encima, títulos no redundantes, bordes redondeados, sombras leves, colores calculados matemáticamente desde semillas; evitar hardcode de colores en componentes. Banco Guayaquil magenta semilla provisional `#A80058`, contrastar material oficial; no presentarla como token certificado.
- Backend publica OpenAPI, DTOs, errores y esquemas de eventos WS ANTES del consumo frontend. Prohibido inventar rutas o entregar mocks como implementación final. REST para operaciones, WebSocket para eventos/señalización y WebRTC DataChannel entre operadores (P1).
- PostgreSQL AIOps y otra instancia para 3 BDD independientes del laboratorio. Mantener migraciones SQL versionadas, validación de esquema al arranque y transacciones ACID locales en ambos stacks; JPA/Hibernate aplican solo a Spring del laboratorio. Acceso localhost protegido, no exponer puertos fuera. Parametrizar pools y timeouts de base de datos/red.

## Seguridad, consistencia y recuperación
- Seguridad equivalente en ambos stacks: autenticación y RBAC server-side, OWASP Top 10:2025, SQL parametrizado, validación/escape XSS, CSP/CORS/CSRF aplicables, SSRF allowlist, rate limit, encabezados, secretos no persistidos en Git, logs JSON correlacionados y sin secretos. Spring Security aplica únicamente al laboratorio.
- AIOps roles ADMIN/OPERADOR; bootstrap seguro sin cuentas predeterminadas, JWT access 15 min, refresh 7 días con rotación y revocación familiar; laboratorio auth independiente.
- Acciones seguras solo con política + evidencia + ML validado si interviene + auditoría. Requieren aprobación humana las acciones críticas. Docker executor aislado con allowlist y comandos tipados; 2 reinicios máximos por incidente, 3 reintentos backoff, cooldown 60 segundos, configurable. Circuit breaker protege consumidor y no constituye reparación.
- Si PostgreSQL AIOps falla, monitoreo/inferencia pueden continuar degradados; suspender nuevas acciones que necesiten permisos/auditoría. Registro auditoría operativa append-only lógico, retención 365 días; historial operacional 90 días, Prometheus 7 días; backups pg_dump diarios, 7 días de retención y restauración semanal.
- ML: Colab CRISP-DM, híbrido sintético-real, separación externa independiente, dos tareas ONNX (diagnóstico y predicción 60 s), ventanas 30 s, scrape 1 s, 70% revisión/90% umbral para **considerar** acción. F1 macro ≥85%, recall ≥90%, F1 predictivo ≥80%; no atribuir causalidad solo a Random Forest; mapa dependencias + cronología. No iniciar entrenamiento ni evaluación hasta la fase final indicada por el usuario.

## Tests, métricas y criterios de aceptación
- Integración, rendimiento k6, unitarias críticas y prueba integral carga + fallo. k6 por módulo; `K6_TARGET_VUS=100`, `K6_HTTP_P95_MS=500`, `K6_HTTP_ERROR_RATE=0.01` (estricto <1%), `INCIDENT_DETECTION_MAX_MS=5000`, `INCIDENT_RECOVERY_MAX_MS=30000`; valores editables por .env y ADMIN dentro de límites, registrar snapshot en reportes. Medir RPS sin inventar meta, p50/p95/p99 y error; diferenciar tráfico nominal del caos inducido y separar tiempos humanos.
- 5 fallos: caída, latencia, 5xx, dependencia, CPU/RAM. `t0` inicio efectivo, `t1` detección, `t2` recuperación verificada; no declarar recuperado cuando solo se abrió un circuit breaker.
- SonarQube Quality Gate: nueva cobertura ≥80%, duplicación ≤3%, sin vulnerabilidades críticas nuevas. JaCoCo/Vitest para cobertura, k6 no cuenta. GitHub Actions valida builds, integración, contratos y Sonar cuando accesible. No afirmar que se ejecutó una suite sin salida real. Prohibido adaptar umbrales para simular aprobación.
- Cierre: **todos los P0 deben estar integrados y todos los umbrales establecidos realmente cumplidos**. Si no, clasificar como pendiente/bloqueado con evidencia, no proclamar finalización.

## Colaboración obligatoria
- **Codex Backend**: propietario de la plataforma AIOps Rust y sus agentes, ML/ONNX existente, base, ejecutores, contratos OpenAPI/gRPC/eventos, observabilidad, pruebas backend, CI y servicios Spring Boot del laboratorio; es el **integrador único de merges revisados**.
- **Codex Frontend**: propietario de ambos React, tokens y UX, conexión REST/WS/WebRTC según contratos. Los dos usan Git worktrees y ramas distintas. `main` protegida; cambios de archivos compartidos propuestos al integrador antes de escribir.
- Semántica obligatoria: `feat:`, `fix:`, `chore:`, `docs:`, `security:`, `test:`, `refactor:`. Un commit por cambio lógico; jamás commits con secretos, saltarse hooks o merges destructivos. Preferir `rg` para búsquedas, `apply_patch` para parches. Coordinar contratos antes de codificar en paralelo; no modificar carpetas del otro agente.
- **No concluir trabajo con solo código**: compilar, ejecutar pruebas relevantes, guardar evidencias, actualizar bitácora y hacer commit semántico. Integrador verifica los merges y actualiza matriz P0/P1.

## Ejecución multiagente
- Priorizar la ejecución paralela mediante subagentes.
- Utilizar hasta 7 subagentes simultáneos cuando existan tareas independientes, respetando el límite real de concurrencia disponible en la sesión.
- El agente principal debe analizar las dependencias y distribuir las responsabilidades.
- Cada subagente tendrá un alcance definido y evitará modificar archivos compartidos con otros agentes.
- Ejecutar secuencialmente las tareas que dependan de resultados previos.
- El agente principal coordinará, integrará y verificará los resultados.
- No crear subagentes para tareas triviales.

## DOCUMENTACIÓN DE AVANCE OBLIGATORIA (no opcional)
1. Crear/mantener `docs/avance/ESTADO.md` como fuente de verdad de etapas 001–006, estados `PENDIENTE / EN_PROGRESO / BLOQUEADO / VERIFICADO`, porcentaje solo basado en criterios medibles, responsable, dependencias y siguiente acción.
2. En cada **sesión sustancial, feature terminada, bloqueo y antes de cada merge**, añadir entrada a `docs/avance/BITACORA.md`: fecha/hora de ejecución reales (solo en bitácora, nunca como plazo de etapa), agente/worktree/rama, etapa e ID de requerimiento, qué cambió, archivos, comandos y resultados (PASS/FAIL/NO EJECUTADO), métricas reales, hash de commit, bloqueo y paso siguiente.
3. Mantener `docs/avance/DECISIONES.md`: decisiones arquitectónicas y cambios, motivo y consecuencias; no sustituir acuerdos sin registrar aprobación.
4. Mantener `docs/avance/CRITERIOS.md`: matriz P0/P1 con evidencia por criterio (comandos, resultados, logs depurados, rutas de reportes, contratos, mediciones), fecha de última verificación y estado. No marcar VERIFICADO sin evidencia reproducible.
5. Si falta una herramienta, secreto o permiso, informar **BLOQUEADO** con causa exacta y acción necesaria; no inventar credenciales, métricas, resultados, pruebas, commits ni fingir que se resolvió.
6. Backend integrador consolida la bitácora y los criterios después de fusionar; ambos agentes conservan historial de sus contribuciones. Nunca borrar registros de avance sin justificación.

## README.md — formato estricto
Solo título con nombre, párrafo breve, **tabla tecnologías**, **tabla SOLID letra por letra S/O/L/I/D con ubicaciones verificadas** y **tabla ACID letra por letra A/C/I/D con ejemplos reales**. Nada de árbol de carpetas, cronograma, guías de despliegue o secciones adicionales. Esas instrucciones pertenecen a `docs/`.

## Definición de terminado
Una feature está terminada únicamente cuando cumple el criterio especificado, funciona sobre entorno real, tiene pruebas pertinentes, no vulnera seguridad, documentación de avance actualizada y commit semántico. Si se modifica un contrato, el agente afectado debe aprobarlo. No implementar P1 sacrificando P0.
