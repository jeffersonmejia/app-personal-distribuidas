package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports;

public interface PasswordHasher {
    String hash(String password);
    boolean matches(String password, String passwordHash);
}
