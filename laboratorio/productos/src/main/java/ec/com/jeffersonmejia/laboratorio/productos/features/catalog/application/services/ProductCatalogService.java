package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.ports.ProductCatalogRepository;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.Product;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.ProductPage;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class ProductCatalogService {
    private static final int MAX_PAGE_SIZE = 100;
    private final ProductCatalogRepository products;

    public ProductCatalogService(ProductCatalogRepository products) {
        this.products = products;
    }

    public ProductPage listActive(int page, int size) {
        if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("Page must be non-negative and size must be between 1 and 100.");
        }
        return products.findActive(page, size);
    }

    public Product getActive(UUID productId) {
        return products.findActiveById(productId).orElseThrow(ProductNotFoundException::new);
    }
}
