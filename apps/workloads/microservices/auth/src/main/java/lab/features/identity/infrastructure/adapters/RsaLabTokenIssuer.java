package lab.features.identity.infrastructure.adapters;
import lab.features.identity.application.ports.LabTokenIssuer;
import lab.features.identity.domain.LabIdentity;

import io.quarkus.arc.DefaultBean;
import io.smallrye.jwt.algorithm.SignatureAlgorithm;
import io.smallrye.jwt.build.Jwt;
import jakarta.enterprise.context.ApplicationScoped;
import java.security.interfaces.RSAPrivateKey;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import org.eclipse.microprofile.config.inject.ConfigProperty;

@ApplicationScoped
@DefaultBean
public class RsaLabTokenIssuer implements LabTokenIssuer {
    private final RSAPrivateKey privateKey;
    private final String issuer;

    public RsaLabTokenIssuer(RSAPrivateKey privateKey,
            @ConfigProperty(name = "lab.auth.jwt-issuer", defaultValue = "microservices-auth") String issuer) {
        this.privateKey = privateKey;
        this.issuer = issuer;
    }

    @Override
    public String issue(LabIdentity identity, Instant issuedAt, Duration lifetime) {
        return Jwt.issuer(issuer)
                .subject(identity.username().toLowerCase(Locale.ROOT))
                .issuedAt(issuedAt)
                .expiresAt(issuedAt.plus(lifetime))
                .claim("uid", identity.id().toString())
                .claim("name", identity.username())
                .claim("role", identity.role().name())
                .claim("roles", List.of(identity.role().name()))
                .jws()
                .algorithm(SignatureAlgorithm.RS256)
                .sign(privateKey);
    }
}
