# Migración del laboratorio a Quarkus

## Decisión

Los tres microservicios del laboratorio —Auth, Productos y Pedidos— pasarán de Spring Boot a Quarkus.

## Estado

Planificado. Esta nota registra la dirección acordada; todavía no se han iniciado cambios de código ni de infraestructura para la migración.

## Alcance

La decisión aplica a los servicios del laboratorio. AIOps permanece en Rust y fuera de este cambio. Antes de migrar, se debe definir y verificar la compatibilidad de persistencia, seguridad, configuración, contratos HTTP, observabilidad y despliegue de cada servicio.
