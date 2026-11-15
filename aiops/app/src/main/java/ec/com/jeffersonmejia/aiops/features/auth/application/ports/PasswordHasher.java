package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

public interface PasswordHasher {
    String hash(String rawPassword);
}
