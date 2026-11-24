package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataProductRepository extends JpaRepository<ProductEntity, UUID> {
    Page<ProductEntity> findAllByActiveTrueOrderBySkuAscIdAsc(Pageable pageable);
    Optional<ProductEntity> findByIdAndActiveTrue(UUID id);
}
