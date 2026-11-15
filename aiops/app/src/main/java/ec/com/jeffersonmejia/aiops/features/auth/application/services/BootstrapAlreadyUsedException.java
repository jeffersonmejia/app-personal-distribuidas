package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class BootstrapAlreadyUsedException extends RuntimeException {
    public BootstrapAlreadyUsedException() {
        super("Initial administrator bootstrap has already been consumed.");
    }
}
