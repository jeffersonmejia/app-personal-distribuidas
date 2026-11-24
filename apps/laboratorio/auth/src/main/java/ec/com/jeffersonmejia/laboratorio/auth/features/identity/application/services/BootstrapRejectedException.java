package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services;

public final class BootstrapRejectedException extends RuntimeException {
    public BootstrapRejectedException() { super("Bootstrap authorization was rejected."); }
}
