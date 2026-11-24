package ec.com.jeffersonmejia.aiops.features.auth.application.services;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.RefreshTokenRepository;
import ec.com.jeffersonmejia.aiops.features.auth.application.ports.RefreshTokenValueGenerator;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import ec.com.jeffersonmejia.aiops.features.auth.domain.RefreshRotation;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

@Service
public class RefreshTokenManager {

    private static final Duration REFRESH_TOKEN_LIFETIME = Duration.ofDays(7);

    private final RefreshTokenRepository repository;
    private final RefreshTokenValueGenerator tokenGenerator;
    private final Clock clock;

    public RefreshTokenManager(
            RefreshTokenRepository repository,
            RefreshTokenValueGenerator tokenGenerator,
            Clock clock) {
        this.repository = repository;
        this.tokenGenerator = tokenGenerator;
        this.clock = clock;
    }

    public String createFamily(UUID userId, UUID correlationId) {
        var rawToken = tokenGenerator.generate();
        var issuedAt = clock.instant();
        repository.createFamily(userId, tokenGenerator.hash(rawToken), issuedAt,
                issuedAt.plus(REFRESH_TOKEN_LIFETIME), correlationId);
        return rawToken;
    }

    public RotatedRefreshToken rotate(String currentRawToken, UUID correlationId) {
        var replacementRawToken = tokenGenerator.generate();
        var issuedAt = clock.instant();
        var rotation = repository.rotate(
                tokenGenerator.hash(currentRawToken),
                tokenGenerator.hash(replacementRawToken),
                issuedAt,
                issuedAt.plus(REFRESH_TOKEN_LIFETIME),
                correlationId);
        if (rotation.state() != RefreshRotation.State.ROTATED || rotation.user() == null) {
            throw new InvalidRefreshTokenException();
        }
        return new RotatedRefreshToken(rotation.user(), replacementRawToken);
    }

    public void revoke(String rawToken, UUID correlationId) {
        if (rawToken == null || rawToken.isBlank()) {
            return;
        }
        repository.revokeFamily(tokenGenerator.hash(rawToken), clock.instant(), correlationId);
    }

    public record RotatedRefreshToken(AuthenticatedUser user, String rawToken) {
    }
}
