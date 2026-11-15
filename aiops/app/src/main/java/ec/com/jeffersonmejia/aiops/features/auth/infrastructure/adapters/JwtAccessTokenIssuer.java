package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.AccessTokenIssuer;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import ec.com.jeffersonmejia.aiops.features.auth.domain.IssuedAccessToken;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.stereotype.Component;

@Component
public class JwtAccessTokenIssuer implements AccessTokenIssuer {

    private final JwtEncoder encoder;
    private final String issuer;

    public JwtAccessTokenIssuer(
            JwtEncoder encoder,
            @Value("${aiops.auth.jwt-issuer:aiops}") String issuer) {
        this.encoder = encoder;
        this.issuer = issuer;
    }

    @Override
    public IssuedAccessToken issue(AuthenticatedUser user, Instant issuedAt, Duration lifetime) {
        var expiresAt = issuedAt.plus(lifetime);
        var header = JwsHeader.with(MacAlgorithm.HS256).build();
        var claims = JwtClaimsSet.builder()
                .issuer(issuer)
                .subject(user.username().toLowerCase(java.util.Locale.ROOT))
                .issuedAt(issuedAt)
                .expiresAt(expiresAt)
                .claim("uid", user.id().toString())
                .claim("name", user.username())
                .claim("role", user.role().name())
                .claim("roles", List.of(user.role().name()))
                .build();
        var token = encoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
        return new IssuedAccessToken(token, issuedAt, expiresAt);
    }
}
