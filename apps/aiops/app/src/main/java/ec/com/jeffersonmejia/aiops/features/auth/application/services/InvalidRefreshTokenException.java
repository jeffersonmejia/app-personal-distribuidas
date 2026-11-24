package ec.com.jeffersonmejia.aiops.features.auth.application.services;

public final class InvalidRefreshTokenException extends RuntimeException {
    public InvalidRefreshTokenException() {
        super("Refresh token is invalid or expired.");
    }
}
