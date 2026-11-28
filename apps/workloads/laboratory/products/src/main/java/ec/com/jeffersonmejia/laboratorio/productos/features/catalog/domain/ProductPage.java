package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.domain;

import java.util.List;

public record ProductPage(List<Product> items, int page, int size, long totalElements, int totalPages) {
    public ProductPage {
        items = List.copyOf(items);
    }
}
