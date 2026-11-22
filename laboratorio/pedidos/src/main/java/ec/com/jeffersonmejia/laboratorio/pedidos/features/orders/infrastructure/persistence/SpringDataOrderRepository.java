package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataOrderRepository extends JpaRepository<OrderEntity, UUID> {
    Optional<OrderEntity> findByUserIdAndIdempotencyKey(UUID userId, String idempotencyKey);

    Optional<OrderEntity> findByIdAndUserId(UUID orderId, UUID userId);

    Page<OrderEntity> findAllByUserId(UUID userId, Pageable pageable);
}
