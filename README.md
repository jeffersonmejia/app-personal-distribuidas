# Plataforma Autónoma de Diagnóstico y Recuperación de Sistemas Distribuidos

Monorepo para **HealOps**, una plataforma de observabilidad y diagnóstico de sistemas distribuidos, y un **laboratorio** de servicios de autenticación, productos y pedidos. Incluye un workload de modelos ML y la infraestructura local para ejecutar y observar los servicios.

## Tabla de contenido

1. [Panorama del proyecto](#1-panorama-del-proyecto)
2. [Arquitectura y componentes](#2-arquitectura-y-componentes)
3. [Tecnologías](#3-tecnologías)
4. [Requisitos locales](#4-requisitos-locales)
5. [Preparar y ejecutar la plataforma](#5-preparar-y-ejecutar-la-plataforma)
6. [Modelo ML](#6-modelo-ml)
7. [Documentación](#7-documentación)

## 1. Panorama del proyecto

El repositorio reúne dos áreas funcionales independientes:

- **HealOps:** backend Rust y cliente React para observar servicios, consultar incidentes y apoyar su diagnóstico.
- **Laboratorio:** Auth (Quarkus), Productos y Pedidos (Spring Boot), además de un cliente React. Permite validar autenticación, catálogo y flujo de pedidos en un entorno controlado.

El workload de ML está separado y se ejecuta únicamente cuando se solicita. Las bases de datos de HealOps y del laboratorio también están segregadas.

## 2. Arquitectura y componentes

| Ruta | Responsabilidad |
|---|---|
| `apps/healops/server/` | API y servicios de HealOps en Rust. |
| `apps/healops/client/` | Interfaz web de HealOps en React. |
| `apps/healops/contracts/` | Contratos compartidos de HealOps, incluidos OpenAPI y eventos. |
| `apps/healops/legacy/` | Backend Spring anterior de HealOps, conservado como legado. |
| `apps/workloads/laboratory/auth/` | Servicio de identidad del laboratorio en Quarkus. |
| `apps/workloads/laboratory/products/` | Servicio de productos en Spring Boot. |
| `apps/workloads/laboratory/orders/` | Servicio de pedidos en Spring Boot. |
| `apps/workloads/laboratory/client/` | Cliente web del laboratorio. |
| `apps/workloads/model/` | Entrenamiento y evaluación de modelos ML. |
| `infrastructure/` | PostgreSQL, Prometheus, Grafana y configuración de infraestructura. |
| `scripts/` | Scripts de inicialización, ejecución, calidad y soporte del modelo. |
| `quality/` | Pruebas de integración y recursos para evaluación de calidad. |
| `docs/` | Documentación de arquitectura, etapas, decisiones y avances. |

## 3. Tecnologías

| Componente | Tecnologías principales |
|---|---|
| HealOps | Rust estable (MSRV 1.88), Axum 0.8.9, React 19, TypeScript 7, Vite 8. |
| Laboratorio | Java 25, Quarkus 3.40.1.2 para Auth, Spring Boot 4.1.2 para Productos y Pedidos. |
| Persistencia | PostgreSQL 18.7; bases segregadas para HealOps y laboratorio. |
| Infraestructura local | Docker Compose, Prometheus y Grafana. |
| Modelo | Python `>=3.11,<3.14`; entorno y dependencias en `apps/workloads/model/`. |

Las versiones concretas de dependencias se reproducen con los archivos lock y manifiestos de cada componente.

## 4. Requisitos locales

- Windows 11 con PowerShell y Docker Desktop en ejecución.
- Java 25 para compilar los servicios Java.
- Rust estable para HealOps.
- Node.js y npm para los clientes web.
- Python compatible con el rango del modelo ML solo si se trabajará con ese workload.

## 5. Preparar y ejecutar la plataforma

Desde la raíz del repositorio, inicializa `.env` y los secretos locales una sola vez en una instalación nueva:

```powershell
.\scripts\bootstrap\Initialize-LocalSecrets.ps1
```

El inicializador se detiene si la configuración o los secretos ya existen; consérvalos para mantener el acceso a las bases locales. Para iniciar los servicios del laboratorio y HealOps:

```powershell
.\scripts\platform\Start-Platform.ps1
```

También puedes iniciar un componente individual con los scripts de `scripts/healops/`, `scripts/laboratory/` o `scripts/observability/`. Los dos clientes web se desarrollan desde sus directorios respectivos:

```powershell
Set-Location apps\healops\client
npm install
npm run dev
```

```powershell
Set-Location apps\workloads\laboratory\client
npm install
npm run dev
```

Para compilar los servicios Java, ejecuta el Maven Wrapper del directorio `apps/`:

```powershell
Set-Location apps
.\mvnw.cmd -B -DskipTests package
```

## 6. Modelo ML

El código de entrenamiento, evaluación y validación está en `apps/workloads/model/`. La guía específica contiene el flujo de OpenRCA y Colab, el estado de las evaluaciones y las instrucciones para guardar evidencia. La ejecución del modelo es opcional y no forma parte del inicio normal de la plataforma.

Consulta [`apps/workloads/model/README.md`](apps/workloads/model/README.md) antes de ejecutar ese workload.

## 7. Documentación

- [Arquitectura de la plataforma](docs/arquitectura/plataforma.md)
- [Estructura y límites de módulos](docs/arquitectura/estructura.md) y [módulos](docs/arquitectura/modulos.md)
- [Etapas de HealOps](docs/etapas_aiops/)
- [Avances, decisiones y criterios](docs/avance/)
- [Guía del modelo ML](apps/workloads/model/README.md)
