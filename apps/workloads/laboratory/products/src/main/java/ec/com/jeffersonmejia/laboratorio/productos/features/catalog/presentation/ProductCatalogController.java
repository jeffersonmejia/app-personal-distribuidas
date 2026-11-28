package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.presentation;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services.ProductCatalogService;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.Product;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain.ProductPage;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.List;
import java.util.UUID;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/api/v1/products")
public class ProductCatalogController {
    private final ProductCatalogService catalog;

    public ProductCatalogController(ProductCatalogService catalog) {
        this.catalog = catalog;
    }

    @GetMapping
    ProductPageResponse list(
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestAttribute("correlationId") UUID correlationId) {
        return ProductPageResponse.from(catalog.listActive(page, size));
    }

    @GetMapping("/{productId}")
    ProductResponse get(
            @PathVariable UUID productId,
            @RequestAttribute("correlationId") UUID correlationId) {
        return ProductResponse.from(catalog.getActive(productId));
    }

    record ProductPageResponse(
            List<ProductResponse> items,
            int page,
            int size,
            long totalElements,
            int totalPages) {
        static ProductPageResponse from(ProductPage page) {
            return new ProductPageResponse(page.items().stream().map(ProductResponse::from).toList(),
                    page.page(), page.size(), page.totalElements(), page.totalPages());
        }
    }

    record ProductResponse(
            UUID id,
            String sku,
            String name,
            String description,
            String unitPrice,
            String currency,
            boolean testData) {
        static ProductResponse from(Product product) {
            return new ProductResponse(product.id(), product.sku(), product.name(), product.description(),
                    product.unitPrice().setScale(2).toPlainString(), product.currency(), product.testData());
        }
    }
}
