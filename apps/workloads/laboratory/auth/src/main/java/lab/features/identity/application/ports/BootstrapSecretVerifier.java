package lab.features.identity.application.ports;

/**
 * Verifies the one-time bootstrap secret. A missing, unreadable or non-matching secret must
 * be rejected without revealing the expected value.
 */
public interface BootstrapSecretVerifier {
    /** Returns true only for a match; null input or verification failure must return false. */
    boolean matches(String presentedSecret);
}
