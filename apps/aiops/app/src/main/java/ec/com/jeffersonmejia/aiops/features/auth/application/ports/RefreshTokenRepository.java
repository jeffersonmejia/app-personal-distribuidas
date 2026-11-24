package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

import ec.com.jeffersonmejia.aiops.features.auth.domain.RefreshRotation;
import java.time.Instant;
import java.util.UUID;

public interface RefreshTokenRepository {
    void createFamily(UUID userId, String tokenHash, Instant issuedAt, Instant expiresAt, UUID correlationId);

    RefreshRotation rotate(
            String currentTokenHash,
            String replacementTokenHash,
            Instant issuedAt,
            Instant replacementExpiresAt,
            UUID correlationId);

    void revokeFamily(String tokenHash, Instant revokedAt, UUID correlationId);
}
