package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.ports.ProductCatalogRepository;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.ProductPage;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;

@Component
class JpaProductCatalogRepository implements ProductCatalogRepository {
    private final SpringDataProductRepository repository;

    JpaProductCatalogRepository(SpringDataProductRepository repository) {
        this.repository = repository;
    }

    @Override
    public ProductPage findActive(int page, int size) {
        var result = repository.findAllByActiveTrueOrderBySkuAscIdAsc(PageRequest.of(page, size));
        return new ProductPage(result.getContent().stream().map(ProductEntity::toDomain).toList(),
                result.getNumber(), result.getSize(), result.getTotalElements(), result.getTotalPages());
    }

    @Override
    public java.util.Optional<ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.Product>
            findActiveById(UUID productId) {
        return repository.findByIdAndActiveTrue(productId).map(ProductEntity::toDomain);
    }
}
