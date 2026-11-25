package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.InitialAdministratorRepository;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapAlreadyUsedException;
import ec.com.jeffersonmejia.aiops.features.auth.domain.NewAdministrator;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.util.UUID;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JpaInitialAdministratorRepository implements InitialAdministratorRepository {

    private final EntityManager entityManager;

    public JpaInitialAdministratorRepository(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @Override
    @Transactional
    public void createIfNotInitialized(NewAdministrator administrator, UUID correlationId) {
        var guard = entityManager.find(
                AuthBootstrapGuardEntity.class, (short) 1, LockModeType.PESSIMISTIC_WRITE);
        if (guard == null || guard.isConsumed()) {
            throw new BootstrapAlreadyUsedException();
        }

        var user = new AioPsUserEntity(administrator);
        entityManager.persist(user);
        entityManager.persist(new AuditEventEntity(
                administrator.id(), correlationId, administrator.createdAt()));
        guard.consume();
    }
}
