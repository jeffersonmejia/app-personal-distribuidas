package ec.com.jeffersonmejia.aiops.features.auth.application.services;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.AioPsUserAdministration;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.Locale;
import java.util.UUID;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AioPsUserAdministrationService {
    private final AioPsUserAdministration users;
    private final PasswordEncoder passwordEncoder;
    private final Clock clock;

    public AioPsUserAdministrationService(AioPsUserAdministration users, PasswordEncoder passwordEncoder, Clock clock) {
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.clock = clock;
    }

    @Transactional
    public ManagedAioPsUser create(String username, String password, AioPsRole role,
            UUID actorId, UUID correlationId) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("Password exceeds the BCrypt input limit.");
        }
        users.lockMutations();
        var normalizedUsername = username.toLowerCase(Locale.ROOT);
        if (users.usernameExists(normalizedUsername)) throw new UserAlreadyExistsException();
        return users.create(UUID.randomUUID(), username, passwordEncoder.encode(password), role,
                actorId, correlationId, clock.instant());
    }

    @Transactional
    public ManagedAioPsUser deactivate(UUID userId, UUID actorId, UUID correlationId) {
        users.lockMutations();
        var user = users.findById(userId).orElseThrow(ManagedUserNotFoundException::new);
        if (!user.active()) return user;
        if (user.role() == AioPsRole.ADMIN && users.countActiveAdministrators() <= 1) {
            throw new LastActiveAdministratorException();
        }
        return users.deactivate(userId, actorId, correlationId, clock.instant());
    }
}
