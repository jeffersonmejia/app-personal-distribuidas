package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports.LabUserRepository;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.UserAlreadyExistsException;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabRole;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabUser;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Repository;

@Repository
public class JpaLabUserRepository implements LabUserRepository {
    private final SpringDataLabUserRepository users;
    private final BootstrapGuardRepository guards;
    private final EntityManager entityManager;

    public JpaLabUserRepository(SpringDataLabUserRepository users, BootstrapGuardRepository guards,
            EntityManager entityManager) {
        this.users = users;
        this.guards = guards;
        this.entityManager = entityManager;
    }

    @Override
    public void lockBootstrapGuard() {
        guards.findForUpdate().orElseThrow(() -> new IllegalStateException("Bootstrap guard is unavailable."));
    }

    @Override
    public boolean bootstrapConsumed() {
        return guards.findById((short) 1).map(BootstrapGuardEntity::isConsumed).orElse(true);
    }

    @Override
    public Optional<LabUser> findByNormalizedUsername(String normalizedUsername) {
        return users.findByNormalizedUsername(normalizedUsername).map(LabUserEntity::toDomain);
    }

    @Override
    public LabUser create(UUID id, String username, String passwordHash, LabRole role, Instant createdAt) {
        try {
            return users.saveAndFlush(new LabUserEntity(id, username, passwordHash, role, createdAt)).toDomain();
        } catch (DataIntegrityViolationException exception) {
            throw new UserAlreadyExistsException();
        }
    }

    @Override
    public void consumeBootstrap(UUID administratorId, UUID correlationId, Instant occurredAt) {
        var guard = guards.findById((short) 1)
                .orElseThrow(() -> new IllegalStateException("Bootstrap guard is unavailable."));
        guard.consume();
        entityManager.persist(LabAuditEventEntity.systemBootstrap(administratorId, correlationId, occurredAt));
    }

    @Override
    public void audit(String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt) {
        entityManager.persist(LabAuditEventEntity.userEvent(eventType, actorId, subjectId, correlationId, occurredAt));
    }
}
