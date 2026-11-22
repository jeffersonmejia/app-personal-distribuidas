package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.ports;

public interface BootstrapSecretVerifier {
    boolean matches(String presentedSecret);
}
