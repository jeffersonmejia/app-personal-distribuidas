package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderItem;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.math.BigDecimal;
import java.util.UUID;

@Entity
@Table(name = "order_items", schema = "orders", uniqueConstraints = @UniqueConstraint(
        name = "uk_order_items_position", columnNames = { "order_id", "position" }))
class OrderItemEntity {
    @Id
    private UUID id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "order_id", nullable = false)
    private OrderEntity order;

    @Column(name = "position", nullable = false)
    private int position;

    @Column(name = "product_id", nullable = false)
    private UUID productId;

    @Column(nullable = false, length = 64)
    private String sku;

    @Column(nullable = false, length = 160)
    private String name;

    @Column(nullable = false)
    private int quantity;

    @Column(name = "unit_price", nullable = false, precision = 10, scale = 2)
    private BigDecimal unitPrice;

    @Column(name = "line_total", nullable = false, precision = 12, scale = 2)
    private BigDecimal lineTotal;

    @Column(nullable = false, length = 3)
    private String currency;

    protected OrderItemEntity() { }

    OrderItemEntity(OrderEntity order, int position, OrderItem item) {
        id = UUID.randomUUID();
        this.order = order;
        this.position = position;
        productId = item.productId();
        sku = item.sku();
        name = item.name();
        quantity = item.quantity();
        unitPrice = item.unitPrice();
        lineTotal = item.lineTotal();
        currency = item.currency();
    }

    OrderItem toDomain() {
        return new OrderItem(productId, sku, name, quantity, unitPrice, lineTotal, currency);
    }
}
