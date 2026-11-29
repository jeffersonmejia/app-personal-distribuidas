package lab.features.identity.infrastructure.adapters;
import lab.features.identity.application.ports.BootstrapSecretVerifier;

import io.quarkus.arc.DefaultBean;
import jakarta.enterprise.context.ApplicationScoped;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import org.eclipse.microprofile.config.inject.ConfigProperty;

@ApplicationScoped
@DefaultBean
public class FileBootstrapSecretVerifier implements BootstrapSecretVerifier {
    private final Path secretPath;

    public FileBootstrapSecretVerifier(
            @ConfigProperty(name = "lab.auth.bootstrap-secret-file",
                    defaultValue = ".secrets/microservices-auth-bootstrap-key") String secretFile) {
        secretPath = Path.of(secretFile).toAbsolutePath().normalize();
    }

    @Override
    public boolean matches(String presentedSecret) {
        if (presentedSecret == null) return false;
        try {
            if (!Files.isRegularFile(secretPath, LinkOption.NOFOLLOW_LINKS)) return false;
            var expected = Files.readString(secretPath, StandardCharsets.UTF_8).stripTrailing();
            return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                    presentedSecret.getBytes(StandardCharsets.UTF_8));
        } catch (java.io.IOException | SecurityException exception) {
            return false;
        }
    }
}
