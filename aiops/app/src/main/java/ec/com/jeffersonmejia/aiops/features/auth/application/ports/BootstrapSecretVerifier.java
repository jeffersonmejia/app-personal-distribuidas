package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

public interface BootstrapSecretVerifier {
    boolean matches(String presentedSecret);
}
