package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class InvalidOrderException extends RuntimeException {
    public InvalidOrderException(String message) {
        super(message);
    }
}
