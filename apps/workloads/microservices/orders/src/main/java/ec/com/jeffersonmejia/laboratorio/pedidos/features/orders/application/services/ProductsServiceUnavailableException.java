package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class ProductsServiceUnavailableException extends RuntimeException {
    public ProductsServiceUnavailableException() {
        super("The Microservices Products service is unavailable.");
    }
}
