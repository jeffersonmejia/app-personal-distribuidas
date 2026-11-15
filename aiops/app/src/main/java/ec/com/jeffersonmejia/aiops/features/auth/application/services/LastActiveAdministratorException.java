package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class LastActiveAdministratorException extends RuntimeException {
    public LastActiveAdministratorException() { super("The last active administrator cannot be deactivated."); }
}
