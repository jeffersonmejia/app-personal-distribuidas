package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class InvalidCredentialsException extends RuntimeException {
    public InvalidCredentialsException() {
        super("Authentication failed.");
    }
}
