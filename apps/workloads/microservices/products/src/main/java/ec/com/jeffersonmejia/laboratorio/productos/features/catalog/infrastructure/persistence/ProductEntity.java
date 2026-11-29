package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.Product;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "product_catalog", schema = "products")
class ProductEntity {
    @Id
    private UUID id;

    @Column(nullable = false, length = 64, unique = true)
    private String sku;

    @Column(nullable = false, length = 160)
    private String name;

    @Column(nullable = false, length = 1000)
    private String description;

    @Column(name = "unit_price", nullable = false, precision = 10, scale = 2)
    private BigDecimal unitPrice;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(name = "test_data", nullable = false)
    private boolean testData;

    @Column(nullable = false)
    private boolean active;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected ProductEntity() { }

    Product toDomain() {
        return new Product(id, sku, name, description, unitPrice, currency, testData);
    }
}
