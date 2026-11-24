package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports.PasswordHasher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

@Component
public class BCryptLabPasswordHasher implements PasswordHasher {
    private final PasswordEncoder passwordEncoder;
    public BCryptLabPasswordHasher(PasswordEncoder passwordEncoder) { this.passwordEncoder = passwordEncoder; }
    @Override public String hash(String password) { return passwordEncoder.encode(password); }
    @Override public boolean matches(String password, String passwordHash) {
        return passwordEncoder.matches(password, passwordHash);
    }
}
