# Checkpoint de continuidad

Leer al iniciar una sesión después de `requerimientos.md` y todas las etapas 001–006. Revalidar rama, archivos y procesos; este checkpoint orienta y no sustituye evidencia actual.

## Estado actual

- Objetivo activo: etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Rama: `feat/etapa-003-observabilidad`; revalidada en esta sesión. Commit de Grafana `3b545e65ca5457db7649bd9b5c498bd08099deae` (`feat: provision local Grafana dashboard`); checkpoint y bitácora de cierre se guardan en el commit documental siguiente.
- Estado medible: etapa 003 EN_PROGRESO, 50% (4/8 criterios P0); etapa 002 EN_PROGRESO, 50% (3/6 criterios). No declarar cierre: ONNX Java, evaluación independiente, diagnóstico híbrido y WebSocket siguen pendientes.
- Grafana OSS 13.3.1: servidor, datasource y dashboard runtime verificados en esta sesión; la evidencia reproducible está en `docs/avance/CRITERIOS.md` y `BITACORA.md`. Dashboard de 6 paneles, refresh 3 s; consultas PromQL respondieron con una serie cada una. Runtime acotado a métricas de la API AIOps, sin métricas del laboratorio.
- Script de inicio `scripts/Start-Grafana.ps1`; datos, provisioning y contraseña aleatoria quedan localmente bajo `%LOCALAPPDATA%\AIOps`, fuera del Git. URL de desarrollo: `http://127.0.0.1:3000`. Credenciales no copiadas a este archivo.
- Artefactos Colab siguen siendo sintéticos (`development_only_synthetic`, `acceptance_eligible=false`), ejecutados con cuenta estándar en CPU; artefactos y notebook están solo locales, no subidos a Drive. No activar modelos ni inferir aceptación de sus métricas.
- `/status` consultado 2026-11-22 09:39 America/Guayaquil: 11% usado / 89% restante en ventana de 5 h; ventana semanal 9% usada. Consultar periódicamente al continuar; detener al llegar a 5% restante o ante petición explícita del usuario.
- Servicios de esta validación apagados: Grafana 3000, Prometheus 9090, API 8080 y PostgreSQL de esta rama 55440/55441. Sin listeners en 3000, 8080, 9090 ni 55438–55441. Bases y servicios Docker preexistentes de etapas 001/002 y otros proyectos quedaron intactos. Volúmenes de PostgreSQL de esta rama se conservaron.
- Validaciones: análisis sintáctico de `Start-Grafana.ps1` PASS; JSON de dashboard parsea con seis paneles; Grafana `/api/health` `ok`; consultas PromQL de los seis paneles — PASS. Suites de pruebas NO EJECUTADAS.
- Próxima acción: continuar dependencias restantes de etapas 002/003. No iniciar servicios hasta que hagan falta.

## Requisitos activos

- ML con CRISP-DM; tareas de diagnóstico y predicción a 60 s con ventanas de 30 s; evaluación externa independiente y ejecución ONNX local CPU.
- Colab estándar gratuito con CPU como base, sin promesa de GPU o duración. La sesión temporal Colab `ml` se consulta desde WSL2 con `--auth=adc`; no requiere `.pem`.
- Solo usar evidencia real para declarar criterios aceptados. La recuperación permanece deshabilitada hasta cumplir las etapas correspondientes.
