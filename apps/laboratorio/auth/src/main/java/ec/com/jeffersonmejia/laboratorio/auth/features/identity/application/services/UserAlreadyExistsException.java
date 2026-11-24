package ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services;

public final class UserAlreadyExistsException extends RuntimeException {
    public UserAlreadyExistsException() { super("Username already exists."); }
}
