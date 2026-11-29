package lab.features.identity.application.ports;
import lab.features.identity.domain.LabRole;
import lab.features.identity.domain.LabUser;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

/**
 * User persistence contract. Implementations must compare usernames using the normalized
 * value supplied by the application and preserve transaction boundaries established by the caller.
 */
public interface LabUserRepository {
    /** Returns the user for an exact normalized username, including inactive users. */
    Optional<LabUser> findByNormalizedUsername(String normalizedUsername);

    /**
     * Creates an active user with the supplied identity and hash. A normalized username
     * collision must raise {@code UserAlreadyExistsException} and leave no partial user.
     */
    LabUser create(UUID id, String username, String passwordHash, LabRole role, Instant createdAt);
}
