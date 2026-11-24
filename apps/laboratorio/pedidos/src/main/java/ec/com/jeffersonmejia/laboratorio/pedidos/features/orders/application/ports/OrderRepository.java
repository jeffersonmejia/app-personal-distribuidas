package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderPage;
import java.util.Optional;
import java.util.UUID;

public interface OrderRepository {
    Optional<IdempotentOrder> findByUserIdAndIdempotencyKey(UUID userId, String idempotencyKey);

    IdempotentOrder save(LabOrder order, String idempotencyKey, String requestHash);

    Optional<LabOrder> findByIdAndUserId(UUID orderId, UUID userId);

    OrderPage findPageByUserId(UUID userId, int page, int size);

    record IdempotentOrder(LabOrder order, String requestHash) { }
}
