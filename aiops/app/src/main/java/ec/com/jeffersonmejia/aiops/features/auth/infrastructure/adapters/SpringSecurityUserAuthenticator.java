package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.UserAuthenticator;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import java.util.Optional;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.AuthenticationException;
import org.springframework.stereotype.Component;

@Component
public class SpringSecurityUserAuthenticator implements UserAuthenticator {

    private final AuthenticationManager authenticationManager;

    public SpringSecurityUserAuthenticator(AuthenticationManager authenticationManager) {
        this.authenticationManager = authenticationManager;
    }

    @Override
    public Optional<AuthenticatedUser> authenticate(String username, String rawPassword) {
        try {
            var authentication = authenticationManager.authenticate(
                    UsernamePasswordAuthenticationToken.unauthenticated(username, rawPassword));
            if (authentication.getPrincipal() instanceof AioPsUserPrincipal user) {
                return Optional.of(new AuthenticatedUser(user.id(), user.displayUsername(), user.role()));
            }
            throw new AuthenticationServiceException("Unexpected authenticated principal type.");
        } catch (AuthenticationException exception) {
            return Optional.empty();
        }
    }
}
