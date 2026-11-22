# Plataforma Autónoma de Diagnóstico y Recuperación de Sistemas Distribuidos

Monorepo para la plataforma AIOps y su laboratorio real de Auth, Productos y Pedidos, con bases segregadas y flujo de pedidos idempotente.

| Tecnología | Uso verificado |
|---|---|
| Java 25, Spring Boot 4.1.2 | AIOps y servicios Auth, Productos y Pedidos |
| PostgreSQL 18.7, Flyway, JPA | Persistencia local segregada por servicio |
| React 19, TypeScript 7, Vite 8 | Cliente AIOps y cliente del laboratorio |
| Docker Engine rootless 29.9.3, WSL2 | Contenedores del laboratorio |

| SOLID | Ejemplo y ubicación |
|---|---|
| S | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/services/OrderApplicationService.java` concentra casos de uso de pedidos. |
| O | `laboratorio/productos/src/main/java/ec/com/jeffersonmejia/laboratorio/productos/features/catalog/application/services/ProductCatalogService.java` usa `ProductCatalogRepository` y admite otro adaptador sin cambiar el servicio. |
| L | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/infrastructure/persistence/JpaOrderRepositoryAdapter.java` implementa el puerto `OrderRepository` consumido por la aplicación. |
| I | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/ports/OrderRepository.java` mantiene un contrato pequeño para historial, idempotencia y persistencia. |
| D | `laboratorio/pedidos/src/main/java/ec/com/jeffersonmejia/laboratorio/pedidos/features/orders/application/services/OrderApplicationService.java` depende de `OrderRepository` y `ProductCatalogPort`, no de adaptadores. |

| ACID | Ejemplo y ubicación |
|---|---|
| A | `JpaOrderRepositoryAdapter.save` persiste pedido e ítems dentro de una transacción local. |
| C | `laboratorio/pedidos/src/main/resources/db/migration/V1__laboratory_orders.sql` aplica checks de cantidad, total, moneda y clave idempotente única por usuario. |
| I | `OrderControllerTest` cubre dos solicitudes concurrentes con la misma clave; la restricción única mantiene un solo pedido. |
| D | El pedido confirmado permanece en PostgreSQL y aparece en historial/detalle tras su creación REST. |
