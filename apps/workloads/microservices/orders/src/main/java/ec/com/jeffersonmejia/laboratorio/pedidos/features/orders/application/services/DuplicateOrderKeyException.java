package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class DuplicateOrderKeyException extends RuntimeException {
    public DuplicateOrderKeyException(Throwable cause) {
        super("The user and idempotency key already identify an order.", cause);
    }
}
