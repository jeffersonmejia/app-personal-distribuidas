package ec.com.jeffersonmejia.aiops.features.auth.application.services;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.AccessTokenIssuer;
import ec.com.jeffersonmejia.aiops.features.auth.application.ports.UserAuthenticator;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class AuthSessionService {

    private static final Duration ACCESS_TOKEN_LIFETIME = Duration.ofMinutes(15);

    private final UserAuthenticator userAuthenticator;
    private final AccessTokenIssuer accessTokenIssuer;
    private final RefreshTokenManager refreshTokenManager;
    private final Clock clock;

    public AuthSessionService(
            UserAuthenticator userAuthenticator,
            AccessTokenIssuer accessTokenIssuer,
            RefreshTokenManager refreshTokenManager,
            Clock clock) {
        this.userAuthenticator = userAuthenticator;
        this.accessTokenIssuer = accessTokenIssuer;
        this.refreshTokenManager = refreshTokenManager;
        this.clock = clock;
    }

    public AuthSession login(String username, String password, UUID correlationId) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new InvalidCredentialsException();
        }
        var user = userAuthenticator.authenticate(username, password)
                .orElseThrow(InvalidCredentialsException::new);
        var issuedAt = clock.instant();
        var accessToken = accessTokenIssuer.issue(user, issuedAt, ACCESS_TOKEN_LIFETIME);
        var refreshToken = refreshTokenManager.createFamily(user.id(), correlationId);
        return new AuthSession(user, accessToken, refreshToken);
    }

    public AuthSession refresh(String currentRefreshToken, UUID correlationId) {
        var rotated = refreshTokenManager.rotate(currentRefreshToken, correlationId);
        var issuedAt = clock.instant();
        var accessToken = accessTokenIssuer.issue(rotated.user(), issuedAt, ACCESS_TOKEN_LIFETIME);
        return new AuthSession(rotated.user(), accessToken, rotated.rawToken());
    }

    public void logout(String currentRefreshToken, UUID correlationId) {
        refreshTokenManager.revoke(currentRefreshToken, correlationId);
    }
}
