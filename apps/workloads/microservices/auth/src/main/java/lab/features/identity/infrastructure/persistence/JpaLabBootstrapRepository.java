package lab.features.identity.infrastructure.persistence;

import lab.features.identity.application.ports.LabBootstrapRepository;

import io.quarkus.arc.DefaultBean;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.UUID;

@ApplicationScoped
@DefaultBean
public class JpaLabBootstrapRepository implements LabBootstrapRepository {
    @Inject EntityManager entityManager;

    @Override
    public void lockBootstrapGuard() {
        if (entityManager.find(BootstrapGuardEntity.class, (short) 1, LockModeType.PESSIMISTIC_WRITE) == null) {
            throw new IllegalStateException("Bootstrap guard is unavailable.");
        }
    }

    @Override
    public boolean bootstrapConsumed() {
        var guard = entityManager.find(BootstrapGuardEntity.class, (short) 1);
        return guard == null || guard.isConsumed();
    }

    @Override
    public void consumeBootstrap(UUID administratorId, UUID correlationId, Instant occurredAt) {
        var guard = entityManager.find(BootstrapGuardEntity.class, (short) 1);
        if (guard == null) throw new IllegalStateException("Bootstrap guard is unavailable.");
        guard.consume();
        entityManager.persist(LabAuditEventEntity.systemBootstrap(administratorId, correlationId, occurredAt));
    }
}
