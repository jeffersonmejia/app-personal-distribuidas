package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabIdentity;
import java.time.Instant;
import java.time.Duration;

public interface LabTokenIssuer {
    String issue(LabIdentity identity, Instant issuedAt, Duration lifetime);
}
