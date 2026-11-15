package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import ec.com.jeffersonmejia.aiops.features.auth.domain.IssuedAccessToken;
import java.time.Duration;
import java.time.Instant;

public interface AccessTokenIssuer {
    IssuedAccessToken issue(AuthenticatedUser user, Instant issuedAt, Duration lifetime);
}
