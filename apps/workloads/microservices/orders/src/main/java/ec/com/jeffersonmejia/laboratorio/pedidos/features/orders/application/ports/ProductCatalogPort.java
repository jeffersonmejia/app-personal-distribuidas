package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports;

import java.math.BigDecimal;
import java.util.UUID;

public interface ProductCatalogPort {
    ProductSnapshot getActiveProduct(UUID productId, UUID correlationId);

    record ProductSnapshot(UUID id, String sku, String name, BigDecimal unitPrice, String currency) { }
}
