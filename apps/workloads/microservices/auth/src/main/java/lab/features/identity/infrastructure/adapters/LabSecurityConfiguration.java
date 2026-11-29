package lab.features.identity.infrastructure.adapters;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;
import jakarta.enterprise.event.Observes;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Clock;
import java.util.Arrays;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import io.quarkus.runtime.StartupEvent;

@ApplicationScoped
public class LabSecurityConfiguration {
    @ConfigProperty(name = "lab.auth.jwt-private-key-file", defaultValue = ".secrets/microservices-auth-private-key.pem")
    String privateKeyFile;
    @ConfigProperty(name = "lab.auth.jwt-public-key-file", defaultValue = ".secrets/microservices-auth-public-key.pem")
    String publicKeyFile;
    @ConfigProperty(name = "quarkus.http.cors.origins", defaultValue = "")
    String corsAllowedOrigins;

    @Produces
    @Singleton
    Clock labClock() {
        return Clock.systemUTC();
    }

    @Produces
    @Singleton
    RSAPrivateKey labJwtPrivateKey() {
        return PemKeyLoader.privateKey(privateKeyFile);
    }

    @Produces
    @Singleton
    RSAPublicKey labJwtPublicKey() {
        return PemKeyLoader.publicKey(publicKeyFile);
    }

    void validateKeyPair(@Observes StartupEvent ignored, RSAPrivateKey privateKey, RSAPublicKey publicKey) {
        if (privateKey.getModulus().bitLength() < 3072
                || !privateKey.getModulus().equals(publicKey.getModulus())) {
            throw new IllegalStateException("Microservices JWT key pair must match and use RSA 3072 bits or stronger.");
        }
        if (Arrays.stream(corsAllowedOrigins.split(",")).map(String::trim).anyMatch("*"::equals)) {
            throw new IllegalStateException("Wildcard CORS origins are not allowed.");
        }
    }
}
