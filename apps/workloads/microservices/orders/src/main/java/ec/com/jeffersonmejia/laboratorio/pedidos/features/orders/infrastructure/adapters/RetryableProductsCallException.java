package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters;

public final class RetryableProductsCallException extends RuntimeException {
    public RetryableProductsCallException(Throwable cause) {
        super("A retryable call to Microservices Products failed.", cause);
    }
}
