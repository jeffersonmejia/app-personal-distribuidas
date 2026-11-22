package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services;

public class ProductNotFoundException extends RuntimeException {
    public ProductNotFoundException() {
        super("The requested product does not exist or is inactive.");
    }
}
