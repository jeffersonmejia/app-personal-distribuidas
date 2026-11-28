package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import java.util.Optional;

public interface UserAuthenticator {
    Optional<AuthenticatedUser> authenticate(String username, String rawPassword);
}
