package lab.features.identity.application.services;

public final class BootstrapAlreadyUsedException extends RuntimeException {
    public BootstrapAlreadyUsedException() { super("Bootstrap has already been consumed."); }
}
