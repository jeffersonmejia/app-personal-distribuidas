# Checkpoint de continuidad

Leer al iniciar una sesión después de `requerimientos.md` y todas las etapas 001–006. Revalidar rama, archivos y procesos; este checkpoint orienta y no sustituye evidencia actual.

## Estado actual

- Objetivo activo: etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Rama/worktree backend: `feat/etapa-003-observabilidad`, `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage003`; integración frontend en `84e76d0`; cambios ML y evidencia en `be7fcfc feat: evaluate hybrid ML models externally`. `main` no fue modificado. Worktree frontend separado está integrado; su rama fuente conserva `842b17c`.
- Estado: etapa 002 VERIFICADO 100% (6/6); etapa 003 EN_PROGRESO 44% (4/9 P0 verificados). La evaluación ML independiente ya se ejecutó pero queda BLOQUEADA: los tres umbrales fallaron. No declarar etapa cerrada ni habilitar decisiones con estos ONNX.
- Evidencia ML: RCAEval, revisión `8b6c06a7a15bcecdbf70b611a13b789c5925dc17`; RE1-OB 125 casos + sintéticos para entrenar, RE2-OB 90 casos/23.814 ventanas para holdout. Colab CLI cuenta estándar, CPU Standard, ejecución final 621,238 s. Resultados y hashes en `docs/avance/evidencias/etapa-003/ml-hybrid-20261122T181154Z.json` y `ml-hybrid-20261122T181154Z-validation.json`; modelos/cuaderno descargados localmente bajo `ml-runs/colab/20261122T181154Z/` (ignorado por Git). Diagnóstico macro F1 0,2104; recall de fallos 0,8312; predicción F1 0,0510. Ambos ONNX pasan hash/checker e inferencia ONNX Runtime CPU; `acceptance_eligible=false`.
- Limitaciones ML por resolver: RCAEval usa proxies, el significado de errores no está confirmado como HTTP 5xx, la latencia varía por suite y el mapeo de fallas necesita alinearse a Prometheus local. RE1 no contiene la clase `socket` usada por RE2. Muestreo de evaluación cada 5 s, distinto del scrape objetivo de 1 s. Falta calibración, integración ONNX Runtime Java y diagnóstico con mapa/cronología.
- Estado infraestructura al detener: sesión Colab `ml` detenida; `colab --auth=adc status -s ml` confirmó `Session 'ml' not found`. Esta continuación no inició servicios locales API/Prometheus/Grafana/laboratorio. No se tocaron otros worktrees ni servicios preexistentes.
- Revalidaciones previas vigentes: Maven `mvnw.cmd -q -pl aiops\app,laboratorio\auth,laboratorio\productos,laboratorio\pedidos -am verify` PASS (17 suites/54 pruebas, cero fallos); `scripts/Validate-Contracts.ps1` PASS (5 contratos); frontend integrado tests 8/8, build 172 módulos y lint PASS. Runtime previamente probado con API y 4 targets Prometheus UP, dashboard Grafana 9 paneles. No son benchmark k6 ni E2E autenticado del frontend.
- Cambios de esta continuación: nuevo pipeline híbrido, validador local, lock/dependencias, evidencia y documentación confirmados en `be7fcfc`; el checkpoint/bitácora de cierre de esta continuación se registra en un commit documental separado. `git status` debe revalidarse antes de continuar.
- Próxima acción: revisar/definir features que correspondan a series reales locales, cubrir señales de dependencia en entrenamiento sin fuga, y repetir evaluación externa por incidente/suite. Si las metas continúan fallando, conservar el bloqueo y ajustar criterios solo con aprobación explícita, nunca para simular aceptación. Después completar integración Java únicamente con modelo elegible, diagnóstico híbrido con topología/cronología y E2E REST/WS autenticado.
- Etapa 006: realizar primero verificación integral contra `CRITERIOS.md`; únicamente al cierre, después, construir imágenes limpias multi-stage y aplicar revisión verificable OWASP Top 10:2025. Requisito registrado; ejecución pendiente.

## Requisitos activos

- ML con CRISP-DM; tareas de diagnóstico y predicción a 60 s con ventanas de 30 s; evaluación externa independiente y ejecución ONNX local CPU.
- Colab estándar gratuito con CPU como base, sin promesa de GPU o duración. CLI desde Ubuntu WSL2 con `--auth=adc`; no requiere `.pem`.
- Solo usar evidencia real para declarar criterios aceptados. La recuperación permanece deshabilitada hasta cumplir las etapas correspondientes.
