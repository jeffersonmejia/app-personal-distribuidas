package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class ManagedUserNotFoundException extends RuntimeException {
    public ManagedUserNotFoundException() { super("The requested user does not exist."); }
}
