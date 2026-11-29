package lab.shared.configuration;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.eclipse.microprofile.config.spi.ConfigSource;

/** Reads the existing file-mounted database password without placing its value in logs or command arguments. */
public final class MicroservicesAuthDbPasswordConfigSource implements ConfigSource {
    private static final String PROPERTY = "LAB_AUTH_DB_PASSWORD";
    private final Map<String, String> properties = loadPassword();

    @Override
    public Map<String, String> getProperties() { return properties; }

    @Override
    public Set<String> getPropertyNames() { return properties.keySet(); }

    @Override
    public String getValue(String propertyName) { return properties.get(propertyName); }

    @Override
    public String getName() { return "microservices-auth-db-password-file"; }

    @Override
    public int getOrdinal() { return 290; }

    private static Map<String, String> loadPassword() {
        String configured = System.getenv("LAB_AUTH_DB_PASSWORD_FILE");
        List<Path> candidates = configured == null || configured.isBlank()
                ? List.of(Path.of("/run/secrets/spring.datasource.password"), Path.of(".secrets/auth-db-password"))
                : List.of(Path.of(configured));
        for (Path path : candidates) {
            if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) continue;
            try {
                String password = Files.readString(path, StandardCharsets.UTF_8).stripTrailing();
                if (!password.isEmpty()) return Map.of(PROPERTY, password);
            } catch (IOException exception) {
                throw new IllegalStateException("Microservices Auth database password file is unavailable.", exception);
            }
        }
        return Map.of();
    }
}
