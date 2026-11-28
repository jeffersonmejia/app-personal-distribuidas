package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain;

import java.util.List;

public record OrderPage(List<LabOrder> items, int page, int size, long totalElements, int totalPages) {
    public OrderPage {
        items = List.copyOf(items);
    }
}
