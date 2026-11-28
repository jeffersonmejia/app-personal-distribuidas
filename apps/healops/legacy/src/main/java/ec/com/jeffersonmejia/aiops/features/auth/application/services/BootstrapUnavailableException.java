package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class BootstrapUnavailableException extends RuntimeException {
    public BootstrapUnavailableException() {
        super("Bootstrap authorization is unavailable.");
    }
}
