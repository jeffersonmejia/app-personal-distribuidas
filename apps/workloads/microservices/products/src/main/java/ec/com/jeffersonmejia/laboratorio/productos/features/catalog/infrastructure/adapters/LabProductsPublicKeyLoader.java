package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.adapters;

import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

public final class LabProductsPublicKeyLoader {
    private LabProductsPublicKeyLoader() { }

    public static RSAPublicKey load(String path) {
        try {
            var pem = Files.readString(Path.of(path));
            var encoded = pem.replace("-----BEGIN PUBLIC KEY-----", "")
                    .replace("-----END PUBLIC KEY-----", "")
                    .replaceAll("\\s", "");
            var keyBytes = Base64.getDecoder().decode(encoded);
            var key = (RSAPublicKey) KeyFactory.getInstance("RSA")
                    .generatePublic(new X509EncodedKeySpec(keyBytes));
            if (key.getModulus().bitLength() < 3072) {
                throw new IllegalStateException("Microservices JWT public key must use RSA 3072 bits or stronger.");
            }
            return key;
        } catch (IllegalStateException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Unable to load the Microservices Auth public key.", exception);
        }
    }
}
