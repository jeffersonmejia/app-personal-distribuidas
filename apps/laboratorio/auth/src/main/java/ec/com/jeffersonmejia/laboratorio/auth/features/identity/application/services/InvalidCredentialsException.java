package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services;

public final class InvalidCredentialsException extends RuntimeException {
    public InvalidCredentialsException() { super("Credentials are invalid."); }
}
