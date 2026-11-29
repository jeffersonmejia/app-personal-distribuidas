import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.KeyPairGenerator;
import java.util.Base64;

class GenerateMicroservicesJwtKeyPair {
    public static void main(String[] args) throws Exception {
        if (args.length != 2) throw new IllegalArgumentException("Expected private and public key file paths.");
        var privatePath = Path.of(args[0]).toAbsolutePath().normalize();
        var publicPath = Path.of(args[1]).toAbsolutePath().normalize();
        if (Files.exists(privatePath) || Files.exists(publicPath)) {
            throw new IllegalStateException("Refusing to overwrite an existing JWT key file.");
        }
        Files.createDirectories(privatePath.getParent());
        Files.createDirectories(publicPath.getParent());
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(3072);
        var pair = generator.generateKeyPair();
        Files.writeString(privatePath, pem("PRIVATE KEY", pair.getPrivate().getEncoded()),
                StandardCharsets.US_ASCII, StandardOpenOption.CREATE_NEW);
        Files.writeString(publicPath, pem("PUBLIC KEY", pair.getPublic().getEncoded()),
                StandardCharsets.US_ASCII, StandardOpenOption.CREATE_NEW);
        System.out.println("Generated microservices RSA JWT key pair.");
    }

    private static String pem(String label, byte[] encoded) {
        var body = Base64.getMimeEncoder(64, new byte[] {'\n'}).encodeToString(encoded);
        return "-----BEGIN " + label + "-----\n" + body + "\n-----END " + label + "-----\n";
    }
}
