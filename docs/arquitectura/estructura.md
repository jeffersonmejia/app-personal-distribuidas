# Estructura modular del monorepo

```text
apps/
  aiops/                  API Rust, React dashboard y contratos AIOps
    contracts/             OpenAPI, eventos y Protobuf compartidos dentro de AIOps
  laboratorio/            Auth, Productos, Pedidos y cliente React
  ml/                      Entrenamiento y validación de modelos
infra/
  database/                Inicialización y scripts SQL
  observabilidad/           Prometheus y Grafana
  sonarqube/                Configuración de análisis
quality/
  tests/                    Unitarios, integración, rendimiento y caos
tooling/
  scripts/                  Comandos reproducibles para Windows/WSL
docs/
  avance/                   Checkpoint, bitácora, criterios y decisiones
  arquitectura/             Diseño y organización del sistema
  etapas_aiops/             Especificación normativa de etapas 001–006
```

Los archivos de entrada del build (`pom.xml`, `mvnw`, `mvnw.cmd`, `compose.yaml`, `README.md` y `.env.example`) permanecen en la raíz. La configuración del Maven Wrapper se agrupa en `tooling/maven-wrapper/`. `.env` y `.secrets/` son configuración local protegida. La salida local de ML se mantiene dentro de `apps/ml/runs/` e ignorada por Git. Los contratos viven junto a la aplicación que los publica; los del plano AIOps se mantienen en `apps/aiops/contracts/`.

Dentro de `apps/aiops/server`, cada feature Rust conserva su propia estructura hexagonal y la gestión de agentes vive en `features/agents`; no existe una aplicación hermana `apps/agent`. El backend de laboratorio permanece en Spring Boot. Dentro de `apps/aiops/client` y `apps/laboratorio/client`, React conserva features/shared. El agrupamiento no reemplaza esa modularidad interna.

El backend Spring anterior de AIOps se conserva en `apps/aiops/legacy`; Maven y `Start-AIOps.ps1` apuntan explícitamente a ese módulo. El runtime Rust se inicia con `tooling/scripts/Start-AIOps-Rust.ps1`.
