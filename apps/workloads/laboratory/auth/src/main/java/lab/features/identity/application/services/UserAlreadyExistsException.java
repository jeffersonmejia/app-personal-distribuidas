package lab.features.identity.application.services;

public final class UserAlreadyExistsException extends RuntimeException {
    public UserAlreadyExistsException() { super("Username already exists."); }
}
