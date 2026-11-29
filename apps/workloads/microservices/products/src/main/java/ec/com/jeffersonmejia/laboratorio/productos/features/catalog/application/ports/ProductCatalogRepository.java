package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.ports;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.Product;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.ProductPage;
import java.util.Optional;
import java.util.UUID;

public interface ProductCatalogRepository {
    ProductPage findActive(int page, int size);
    Optional<Product> findActiveById(UUID productId);
}
