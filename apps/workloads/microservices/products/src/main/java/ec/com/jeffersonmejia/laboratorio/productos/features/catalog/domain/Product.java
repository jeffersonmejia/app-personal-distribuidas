package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain;

import java.math.BigDecimal;
import java.util.UUID;

public record Product(
        UUID id,
        String sku,
        String name,
        String description,
        BigDecimal unitPrice,
        String currency,
        boolean testData) { }
