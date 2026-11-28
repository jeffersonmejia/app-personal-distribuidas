# Migración del laboratorio a Quarkus

## Decisión

Los tres microservicios del laboratorio —Auth, Productos y Pedidos— pasarán de Spring Boot a Quarkus.

## Estado

Migración Auth en progreso; Productos y Pedidos continúan planificados. Los detalles de Auth están en `quarkus_auth.md`; esta nota conserva la decisión general del laboratorio.

## Alcance

La decisión aplica a los servicios del laboratorio. AIOps permanece en Rust y fuera de este cambio. Antes de migrar cada servicio, se debe definir y verificar la compatibilidad de persistencia, seguridad, configuración, contratos HTTP, observabilidad y despliegue.
