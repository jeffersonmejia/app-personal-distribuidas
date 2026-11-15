package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

public interface RefreshTokenValueGenerator {
    String generate();

    String hash(String rawToken);
}
