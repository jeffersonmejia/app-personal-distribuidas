package ec.com.jeffersonmejia.aiops.features.auth.domain;

import java.time.Instant;
import java.util.UUID;

public record NewAdministrator(
        UUID id,
        String username,
        String normalizedUsername,
        String passwordHash,
        Instant createdAt) {
}
