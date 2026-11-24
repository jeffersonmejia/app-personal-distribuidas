package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports.BootstrapSecretVerifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class FileBootstrapSecretVerifier implements BootstrapSecretVerifier {
    private final Path secretPath;

    public FileBootstrapSecretVerifier(
            @Value("${lab.auth.bootstrap-secret-file:.secrets/laboratory-auth-bootstrap-key}") String secretFile) {
        secretPath = Path.of(secretFile).toAbsolutePath().normalize();
    }

    @Override
    public boolean matches(String presentedSecret) {
        if (presentedSecret == null || !Files.isRegularFile(secretPath, LinkOption.NOFOLLOW_LINKS)) return false;
        try {
            var expected = Files.readString(secretPath, StandardCharsets.UTF_8).stripTrailing();
            return MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
                    presentedSecret.getBytes(StandardCharsets.UTF_8));
        } catch (java.io.IOException exception) {
            return false;
        }
    }
}
