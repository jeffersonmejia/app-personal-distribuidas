package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports.LabTokenIssuer;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabIdentity;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.stereotype.Component;

@Component
public class RsaLabTokenIssuer implements LabTokenIssuer {
    private final JwtEncoder encoder;
    private final String issuer;

    public RsaLabTokenIssuer(JwtEncoder encoder, @Value("${lab.auth.jwt-issuer:laboratory-auth}") String issuer) {
        this.encoder = encoder;
        this.issuer = issuer;
    }

    @Override
    public String issue(LabIdentity identity, Instant issuedAt, Duration lifetime) {
        var claims = JwtClaimsSet.builder().issuer(issuer)
                .subject(identity.username().toLowerCase(java.util.Locale.ROOT))
                .issuedAt(issuedAt).expiresAt(issuedAt.plus(lifetime))
                .claim("uid", identity.id().toString()).claim("name", identity.username())
                .claim("role", identity.role().name()).claim("roles", List.of(identity.role().name())).build();
        return encoder.encode(JwtEncoderParameters.from(
                JwsHeader.with(SignatureAlgorithm.RS256).build(), claims)).getTokenValue();
    }
}
