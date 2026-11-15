package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class UserAlreadyExistsException extends RuntimeException {
    public UserAlreadyExistsException() { super("A user with this username already exists."); }
}
