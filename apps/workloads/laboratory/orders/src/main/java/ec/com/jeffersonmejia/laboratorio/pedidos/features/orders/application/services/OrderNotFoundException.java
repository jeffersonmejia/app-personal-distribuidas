package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

public final class OrderNotFoundException extends RuntimeException {
    public OrderNotFoundException() {
        super("The order was not found.");
    }
}
