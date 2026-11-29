package lab.features.identity.application.ports;
import lab.features.identity.domain.LabIdentity;

import java.time.Instant;
import java.time.Duration;

/**
 * Issues stateless microservices access tokens. Substitutes must preserve the published JWT
 * contract so Products and Orders can continue validating tokens locally.
 */
public interface LabTokenIssuer {
    /**
     * Issues a signed token for a non-null identity and issue time with positive lifetime, with expiry equal
     * to {@code issuedAt + lifetime} and the claims {@code uid}, {@code name}, {@code role}
     * and {@code roles}. Implementations have no persistence side effects.
     */
    String issue(LabIdentity identity, Instant issuedAt, Duration lifetime);
}
