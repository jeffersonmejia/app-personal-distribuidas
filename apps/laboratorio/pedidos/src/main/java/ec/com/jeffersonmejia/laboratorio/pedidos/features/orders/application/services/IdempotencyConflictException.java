package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class IdempotencyConflictException extends RuntimeException {
    public IdempotencyConflictException() {
        super("The idempotency key was already used with a different order request.");
    }
}
