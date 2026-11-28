package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class BootstrapRejectedException extends RuntimeException {
    public BootstrapRejectedException() {
        super("Bootstrap authorization was rejected.");
    }
}
