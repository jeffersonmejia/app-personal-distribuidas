package ec.com.jeffersonmejia.aiops.features.auth.application.services;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.BootstrapSecretVerifier;
import ec.com.jeffersonmejia.aiops.features.auth.application.ports.InitialAdministratorRepository;
import ec.com.jeffersonmejia.aiops.features.auth.application.ports.PasswordHasher;
import ec.com.jeffersonmejia.aiops.features.auth.domain.NewAdministrator;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.Locale;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class BootstrapAdministratorService {

    private final BootstrapSecretVerifier secretVerifier;
    private final PasswordHasher passwordHasher;
    private final InitialAdministratorRepository administratorRepository;
    private final Clock clock;

    public BootstrapAdministratorService(
            BootstrapSecretVerifier secretVerifier,
            PasswordHasher passwordHasher,
            InitialAdministratorRepository administratorRepository,
            Clock clock) {
        this.secretVerifier = secretVerifier;
        this.passwordHasher = passwordHasher;
        this.administratorRepository = administratorRepository;
        this.clock = clock;
    }

    public BootstrappedAdministrator bootstrap(
            String username,
            String rawPassword,
            String presentedSecret,
            UUID correlationId) {
        if (!secretVerifier.matches(presentedSecret)) {
            throw new BootstrapRejectedException();
        }
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("Password must not exceed 72 UTF-8 bytes.");
        }

        var id = UUID.randomUUID();
        var normalizedUsername = username.toLowerCase(Locale.ROOT);
        var administrator = new NewAdministrator(
                id,
                username,
                normalizedUsername,
                passwordHasher.hash(rawPassword),
                clock.instant());
        administratorRepository.createIfNotInitialized(administrator, correlationId);
        return new BootstrappedAdministrator(id, username, "ADMIN");
    }

    public record BootstrappedAdministrator(UUID id, String username, String role) {
    }
}
