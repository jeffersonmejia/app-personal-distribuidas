package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain;

import java.math.BigDecimal;
import java.util.UUID;

public record OrderItem(UUID productId, String sku, String name, int quantity,
        BigDecimal unitPrice, BigDecimal lineTotal, String currency) { }
