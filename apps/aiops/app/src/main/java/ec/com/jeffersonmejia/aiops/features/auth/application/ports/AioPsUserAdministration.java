package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface AioPsUserAdministration {
    void lockMutations();
    Optional<ManagedAioPsUser> findById(UUID userId);
    boolean usernameExists(String normalizedUsername);
    long countActiveAdministrators();
    ManagedAioPsUser create(UUID userId, String username, String passwordHash, AioPsRole role,
            UUID actorId, UUID correlationId, Instant now);
    ManagedAioPsUser deactivate(UUID userId, UUID actorId, UUID correlationId, Instant now);
}
