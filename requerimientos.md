# Requerimientos — Plataforma Autónoma de Diagnóstico y Recuperación de Sistemas Distribuidos

**Versión:** 1.0 · **Estado:** arquitectura definida; implementación y validación en curso por etapas. **Plan por etapas sin fechas.**

Este archivo es el índice normativo. Leer las seis etapas en orden; las decisiones detalladas de cada etapa son obligatorias salvo P1 explícito. Cualquier cambio requiere registrar justificación, impacto y aprobación del responsable.

| Etapa | Archivo | Propósito |
|---|---|---|
| 001 | [Fundamentos y contratos](etapas_aiops/001_fundamentos_y_contratos.md) | Arquitectura, Windows/WSL/Docker, seguridad base, OpenAPI |
| 002 | [Laboratorio y seguridad](etapas_aiops/002_laboratorio_y_seguridad.md) | Auth, Productos, Pedidos, JWT y cinco fallos |
| 003 | [Observabilidad y diagnóstico](etapas_aiops/003_observabilidad_y_diagnostico.md) | Grafana/Prometheus, dashboard, ONNX y predicción |
| 004 | [Recuperación y resiliencia](etapas_aiops/004_recuperacion_y_resiliencia.md) | Docker executor, autonomía y auditoría |
| 005 | [Pruebas y calidad](etapas_aiops/005_pruebas_calidad_evaluacion.md) | k6, integral, SonarQube y criterios medidos |
| 006 | [Experiencia, integración y cierre](etapas_aiops/006_experiencia_integracion_y_cierre.md) | Frontends, visual, commits, README y cierre |

## Invariantes
1. El entorno principal de desarrollo y ejecución es **Windows 11**. WSL2 se usa para Docker rootless del laboratorio y, mediante el CLI oficial de Colab, como puente de terminal para entrenar modelos ML en la nube. El código fuente y la integración permanecen en el repositorio de Windows; no convertir WSL en ubicación principal de desarrollo. Docker Desktop ejecuta solamente PostgreSQL vía Compose.
2. El producto prioritario es **AIOps**, no el laboratorio. Se exige un ciclo real detectar → diagnosticar → decidir → recuperar → verificar.
3. Arquitectura features primero, hexagonal en cada feature backend y `shared` transversal; SOLID/ACID, Flyway, JPA `validate`, OWASP Top 10:2025, `.env` real y `.env.example` sin secretos.
4. Umbrales iniciales: 100 VUs, p95 ≤500 ms, errores <1%, detección ≤5 s, recuperación verificada ≤30 s, ML F1 macro ≥85%, recall fallos ≥90%, F1 predictivo ≥80%, Sonar cobertura nueva ≥80%, duplicación nueva ≤3%. Todos editables dentro de límites de seguridad y auditados; no maquillar resultados.
5. Especificación por prioridades **P0 estricto / P1 condicionado**, no por plazos o fechas. Avances documentados en `docs/avance/`.

## Estado real del entorno (no confundir con pruebas de proyecto)
WSL2 Ubuntu 26.04.1, systemd y cgroup v2 disponibles; Docker Desktop funcional en Windows; Engine rootless iniciado en WSL2 según registros del entorno. **Pendiente comprobar límites efectivos CPU/RAM del daemon rootless y conectividad protegida desde el Recovery Executor de Windows.** No declarar esos puntos validados antes de ensayarlos.
