package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabRole;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabUser;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface LabUserRepository {
    void lockBootstrapGuard();
    boolean bootstrapConsumed();
    Optional<LabUser> findByNormalizedUsername(String normalizedUsername);
    LabUser create(UUID id, String username, String passwordHash, LabRole role, Instant createdAt);
    void consumeBootstrap(UUID administratorId, UUID correlationId, Instant occurredAt);
    void audit(String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt);
}
