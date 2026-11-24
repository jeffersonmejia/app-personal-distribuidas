package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.adapters;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

final class PemKeyLoader {
    private PemKeyLoader() { }

    static RSAPrivateKey privateKey(String file) {
        try {
            var encoded = decode(file, "PRIVATE KEY");
            return (RSAPrivateKey) KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(encoded));
        } catch (Exception exception) {
            throw new IllegalStateException("Laboratory JWT private key is unavailable or invalid.", exception);
        }
    }

    static RSAPublicKey publicKey(String file) {
        try {
            var encoded = decode(file, "PUBLIC KEY");
            return (RSAPublicKey) KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(encoded));
        } catch (Exception exception) {
            throw new IllegalStateException("Laboratory JWT public key is unavailable or invalid.", exception);
        }
    }

    private static byte[] decode(String file, String label) throws Exception {
        var path = Path.of(file).toAbsolutePath().normalize();
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IllegalStateException("Key file missing.");
        var pem = Files.readString(path, StandardCharsets.US_ASCII);
        var base64 = pem.replace("-----BEGIN " + label + "-----", "")
                .replace("-----END " + label + "-----", "").replaceAll("\\s", "");
        return Base64.getDecoder().decode(base64);
    }
}
