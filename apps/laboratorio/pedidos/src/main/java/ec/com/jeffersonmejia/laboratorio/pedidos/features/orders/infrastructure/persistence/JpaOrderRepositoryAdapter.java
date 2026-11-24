package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.OrderRepository;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.DuplicateOrderKeyException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderPage;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JpaOrderRepositoryAdapter implements OrderRepository {
    private final SpringDataOrderRepository orders;

    JpaOrderRepositoryAdapter(SpringDataOrderRepository orders) {
        this.orders = orders;
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<IdempotentOrder> findByUserIdAndIdempotencyKey(UUID userId, String idempotencyKey) {
        return orders.findByUserIdAndIdempotencyKey(userId, idempotencyKey)
                .map(entity -> new IdempotentOrder(entity.toDomain(), entity.requestHash()));
    }

    @Override
    @Transactional
    public IdempotentOrder save(LabOrder order, String idempotencyKey, String requestHash) {
        try {
            var saved = orders.saveAndFlush(new OrderEntity(order, idempotencyKey, requestHash));
            return new IdempotentOrder(saved.toDomain(), saved.requestHash());
        } catch (DataIntegrityViolationException exception) {
            throw new DuplicateOrderKeyException(exception);
        }
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<LabOrder> findByIdAndUserId(UUID orderId, UUID userId) {
        return orders.findByIdAndUserId(orderId, userId).map(OrderEntity::toDomain);
    }

    @Override
    @Transactional(readOnly = true)
    public OrderPage findPageByUserId(UUID userId, int page, int size) {
        var result = orders.findAllByUserId(userId, PageRequest.of(page, size,
                Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"))));
        return new OrderPage(result.getContent().stream().map(OrderEntity::toDomain).toList(), page, size,
                result.getTotalElements(), result.getTotalPages());
    }
}
