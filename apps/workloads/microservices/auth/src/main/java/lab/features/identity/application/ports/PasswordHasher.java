package lab.features.identity.application.ports;

/**
 * Password hashing contract. Inputs are non-null plain-text passwords; implementations
 * must return an encoded hash and verify passwords encoded by the active persistence format.
 */
public interface PasswordHasher {
    /** Returns a one-way encoded value; it must not return the plain-text password. */
    String hash(String password);

    /** Returns false for a mismatch or malformed stored hash rather than exposing parsing details. */
    boolean matches(String password, String passwordHash);
}
