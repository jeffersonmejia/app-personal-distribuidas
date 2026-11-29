package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class ProductUnavailableException extends RuntimeException {
    public ProductUnavailableException() {
        super("A requested active product could not be found.");
    }
}
