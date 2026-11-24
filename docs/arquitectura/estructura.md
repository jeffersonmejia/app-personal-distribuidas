# Estructura modular del monorepo

```text
apps/
  aiops/                  Spring Boot API y React dashboard
  laboratorio/            Auth, Productos, Pedidos y cliente React
  ml/                      Entrenamiento y validación de modelos
  agent/                   Ejecutor de infraestructura Rust
infra/
  database/                Inicialización y scripts SQL
  observabilidad/           Prometheus y Grafana
  sonarqube/                Configuración de análisis
quality/
  tests/                    Unitarios, integración, rendimiento y caos
tooling/
  scripts/                  Comandos reproducibles para Windows/WSL
contracts/                  Contratos compartidos entre servicios
docs/
  avance/                   Checkpoint, bitácora, criterios y decisiones
  arquitectura/             Diseño y organización del sistema
  etapas_aiops/             Especificación normativa de etapas 001–006
```

Los archivos de entrada del build (`pom.xml`, `mvnw`, `mvnw.cmd`, `compose.yaml`, `README.md` y `.env.example`) permanecen en la raíz. La configuración del Maven Wrapper se agrupa en `tooling/maven-wrapper/`. `.env` y `.secrets/` son configuración local protegida. La salida local de ML se mantiene dentro de `apps/ml/runs/` e ignorada por Git.

Dentro de `apps/aiops/app`, cada feature Spring conserva su propia estructura hexagonal; dentro de `apps/aiops/client` y `apps/laboratorio/client`, React conserva features/shared. `apps/agent` separa domain, application, infrastructure y presentation. El agrupamiento no reemplaza esa modularidad interna.
