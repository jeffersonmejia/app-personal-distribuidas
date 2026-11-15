package ec.com.jeffersonmejia.aiops.features.auth.domain;

public record RefreshRotation(State state, AuthenticatedUser user) {
    public enum State {
        ROTATED,
        INVALID,
        REUSED
    }
}
