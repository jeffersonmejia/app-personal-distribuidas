package lab.features.identity.application.services;
import lab.features.identity.application.ports.BootstrapSecretVerifier;
import lab.features.identity.application.ports.LabAuditRepository;
import lab.features.identity.application.ports.LabBootstrapRepository;
import lab.features.identity.application.ports.LabTokenIssuer;
import lab.features.identity.application.ports.LabUserRepository;
import lab.features.identity.application.ports.PasswordHasher;
import lab.features.identity.domain.LabIdentity;
import lab.features.identity.domain.LabRole;
import lab.features.identity.domain.LabUser;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.transaction.Transactional;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.Locale;
import java.util.UUID;

@ApplicationScoped
public class LabAuthService {
    private static final Duration ACCESS_LIFETIME = Duration.ofMinutes(15);
    private final LabUserRepository users;
    private final LabBootstrapRepository bootstrap;
    private final LabAuditRepository audit;
    private final PasswordHasher passwordHasher;
    private final BootstrapSecretVerifier bootstrapSecretVerifier;
    private final LabTokenIssuer tokenIssuer;
    private final Clock clock;
    private final String dummyPasswordHash;

    public LabAuthService(LabUserRepository users, LabBootstrapRepository bootstrap, LabAuditRepository audit,
            PasswordHasher passwordHasher,
            BootstrapSecretVerifier bootstrapSecretVerifier, LabTokenIssuer tokenIssuer, Clock clock) {
        this.users = users;
        this.bootstrap = bootstrap;
        this.audit = audit;
        this.passwordHasher = passwordHasher;
        this.bootstrapSecretVerifier = bootstrapSecretVerifier;
        this.tokenIssuer = tokenIssuer;
        this.clock = clock;
        dummyPasswordHash = passwordHasher.hash(UUID.randomUUID().toString());
    }

    @Transactional
    public LabIdentity bootstrap(String username, String password, String presentedSecret, UUID correlationId) {
        if (!bootstrapSecretVerifier.matches(presentedSecret)) throw new BootstrapRejectedException();
        validateCreationPasswordLength(password);
        bootstrap.lockBootstrapGuard();
        if (bootstrap.bootstrapConsumed()) throw new BootstrapAlreadyUsedException();
        var normalized = username.toLowerCase(Locale.ROOT);
        if (users.findByNormalizedUsername(normalized).isPresent()) throw new UserAlreadyExistsException();
        var now = clock.instant();
        var administrator = users.create(UUID.randomUUID(), username, passwordHasher.hash(password), LabRole.ADMIN, now);
        bootstrap.consumeBootstrap(administrator.id(), correlationId, now);
        return identity(administrator);
    }

    @Transactional
    public LabIdentity createUser(String username, String password, LabRole role,
            UUID actorId, UUID correlationId) {
        validateCreationPasswordLength(password);
        var normalized = username.toLowerCase(Locale.ROOT);
        if (users.findByNormalizedUsername(normalized).isPresent()) throw new UserAlreadyExistsException();
        var now = clock.instant();
        var user = users.create(UUID.randomUUID(), username, passwordHasher.hash(password), role, now);
        audit.audit("LAB_USER_CREATED", actorId, user.id(), correlationId, now);
        return identity(user);
    }

    @Transactional
    public IssuedMicroservicesToken login(String username, String password, UUID correlationId) {
        validateLoginPasswordLength(password);
        var user = users.findByNormalizedUsername(username.toLowerCase(Locale.ROOT));
        var passwordMatches = user.map(value -> passwordHasher.matches(password, value.passwordHash()))
                .orElseGet(() -> passwordHasher.matches(password, dummyPasswordHash));
        if (!passwordMatches || user.isEmpty() || !user.get().active()) throw new InvalidCredentialsException();
        var identity = identity(user.get());
        var now = clock.instant();
        var token = tokenIssuer.issue(identity, now, ACCESS_LIFETIME);
        audit.audit("LAB_LOGIN_SUCCEEDED", identity.id(), identity.id(), correlationId, now);
        return new IssuedMicroservicesToken(token, ACCESS_LIFETIME.toSeconds(), identity);
    }

    private void validateCreationPasswordLength(String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new IllegalArgumentException("Password exceeds the BCrypt input limit.");
        }
    }

    private void validateLoginPasswordLength(String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) throw new InvalidCredentialsException();
    }

    private LabIdentity identity(LabUser user) {
        return new LabIdentity(user.id(), user.username(), user.role());
    }

    public record IssuedMicroservicesToken(String accessToken, long expiresInSeconds, LabIdentity user) { }
}
