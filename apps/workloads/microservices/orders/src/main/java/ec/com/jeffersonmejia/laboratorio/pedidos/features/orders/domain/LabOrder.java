package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record LabOrder(UUID id, UUID userId, String status, List<OrderItem> items,
        BigDecimal totalAmount, String currency, Instant createdAt) {
    public LabOrder {
        items = List.copyOf(items);
    }
}
