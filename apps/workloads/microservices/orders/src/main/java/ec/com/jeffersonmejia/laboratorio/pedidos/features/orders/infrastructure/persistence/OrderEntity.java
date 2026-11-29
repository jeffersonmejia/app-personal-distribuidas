package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "orders", schema = "orders", uniqueConstraints = @UniqueConstraint(
        name = "uk_orders_user_idempotency_key", columnNames = { "user_id", "idempotency_key" }))
class OrderEntity {
    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(nullable = false, length = 16)
    private String status;

    @Column(name = "idempotency_key", nullable = false, length = 128)
    private String idempotencyKey;

    @Column(name = "request_hash", nullable = false, length = 64)
    private String requestHash;

    @Column(name = "total_amount", nullable = false, precision = 16, scale = 2)
    private BigDecimal totalAmount;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @OneToMany(mappedBy = "order", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("position ASC")
    private List<OrderItemEntity> items = new ArrayList<>();

    protected OrderEntity() { }

    OrderEntity(LabOrder order, String idempotencyKey, String requestHash) {
        id = order.id();
        userId = order.userId();
        status = order.status();
        this.idempotencyKey = idempotencyKey;
        this.requestHash = requestHash;
        totalAmount = order.totalAmount();
        currency = order.currency();
        createdAt = order.createdAt();
        for (int position = 0; position < order.items().size(); position++) {
            items.add(new OrderItemEntity(this, position, order.items().get(position)));
        }
    }

    LabOrder toDomain() {
        return new LabOrder(id, userId, status, items.stream().map(OrderItemEntity::toDomain).toList(),
                totalAmount, currency, createdAt);
    }

    String requestHash() { return requestHash; }
}
