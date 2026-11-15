package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.BootstrapSecretVerifier;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapUnavailableException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class FileBootstrapSecretVerifier implements BootstrapSecretVerifier {

    private final Path secretFile;

    public FileBootstrapSecretVerifier(
            @Value("${aiops.auth.bootstrap-secret-file:.secrets/aiops-bootstrap-password}") String secretFile) {
        this.secretFile = Path.of(secretFile).toAbsolutePath().normalize();
    }

    @Override
    public boolean matches(String presentedSecret) {
        if (!Files.isRegularFile(secretFile, LinkOption.NOFOLLOW_LINKS)) {
            throw new BootstrapUnavailableException();
        }
        if (presentedSecret == null) {
            return false;
        }
        try {
            var expected = Files.readString(secretFile, StandardCharsets.UTF_8).stripTrailing();
            if (expected.isBlank()) {
                throw new BootstrapUnavailableException();
            }
            return MessageDigest.isEqual(digest(expected), digest(presentedSecret));
        } catch (IOException exception) {
            throw new BootstrapUnavailableException();
        }
    }

    private static byte[] digest(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable.", exception);
        }
    }
}
