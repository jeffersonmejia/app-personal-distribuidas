package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.OrderEventPublisher;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.OrderRepository;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.ProductCatalogPort;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderItem;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderPage;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

@Service
public class OrderApplicationService {
    private static final int MAX_ITEMS = 20;
    private static final int MAX_QUANTITY = 100;
    private final OrderRepository orders;
    private final ProductCatalogPort products;
    private final Clock clock;
    private final OrderEventPublisher eventPublisher;

    public OrderApplicationService(OrderRepository orders, ProductCatalogPort products, Clock clock) {
        this(orders, products, clock, (order, correlationId) -> { });
    }

    @Autowired
    public OrderApplicationService(OrderRepository orders, ProductCatalogPort products, Clock clock,
            OrderEventPublisher eventPublisher) {
        this.orders = orders;
        this.products = products;
        this.clock = clock;
        this.eventPublisher = eventPublisher;
    }

    public OrderCreation create(UUID userId, String idempotencyKey, List<RequestedItem> requestedItems,
            UUID correlationId) {
        validateItems(requestedItems);
        var requestHash = requestHash(requestedItems);
        var previous = orders.findByUserIdAndIdempotencyKey(userId, idempotencyKey);
        if (previous.isPresent()) {
            return replay(previous.get(), requestHash);
        }

        var snapshots = new ArrayList<OrderItem>(requestedItems.size());
        var total = BigDecimal.ZERO.setScale(2);
        for (var item : requestedItems) {
            var product = products.getActiveProduct(item.productId(), correlationId);
            if (!"USD".equals(product.currency())) {
                throw new InvalidOrderException("Only USD products can be ordered.");
            }
            var unitPrice = product.unitPrice().setScale(2, RoundingMode.UNNECESSARY);
            var lineTotal = unitPrice.multiply(BigDecimal.valueOf(item.quantity())).setScale(2);
            snapshots.add(new OrderItem(product.id(), product.sku(), product.name(), item.quantity(),
                    unitPrice, lineTotal, product.currency()));
            total = total.add(lineTotal);
        }

        var order = new LabOrder(UUID.randomUUID(), userId, "CREATED", snapshots, total, "USD", clock.instant());
        try {
            var saved = orders.save(order, idempotencyKey, requestHash).order();
            eventPublisher.publishOrderCreated(saved, correlationId);
            return new OrderCreation(saved, false);
        } catch (DuplicateOrderKeyException exception) {
            var concurrent = orders.findByUserIdAndIdempotencyKey(userId, idempotencyKey)
                    .orElseThrow(() -> exception);
            return replay(concurrent, requestHash);
        }
    }

    public OrderPage history(UUID userId, int page, int size) {
        return orders.findPageByUserId(userId, page, size);
    }

    public LabOrder get(UUID userId, UUID orderId) {
        return orders.findByIdAndUserId(orderId, userId).orElseThrow(OrderNotFoundException::new);
    }

    private OrderCreation replay(OrderRepository.IdempotentOrder previous, String requestHash) {
        if (!MessageDigest.isEqual(previous.requestHash().getBytes(java.nio.charset.StandardCharsets.US_ASCII),
                requestHash.getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
            throw new IdempotencyConflictException();
        }
        return new OrderCreation(previous.order(), true);
    }

    private void validateItems(List<RequestedItem> items) {
        if (items == null || items.isEmpty() || items.size() > MAX_ITEMS) {
            throw new InvalidOrderException("An order must contain between 1 and 20 items.");
        }
        var productIds = new HashSet<UUID>();
        for (var item : items) {
            if (item == null || item.productId() == null || item.quantity() < 1 || item.quantity() > MAX_QUANTITY) {
                throw new InvalidOrderException("Every item must have a product and quantity from 1 to 100.");
            }
            if (!productIds.add(item.productId())) {
                throw new InvalidOrderException("A product may only appear once in an order.");
            }
        }
    }

    private String requestHash(List<RequestedItem> items) {
        var canonical = items.stream().map(item -> item.productId() + ":" + item.quantity())
                .reduce((left, right) -> left + ";" + right).orElse("");
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable.", exception);
        }
    }

    public record RequestedItem(UUID productId, int quantity) { }
    public record OrderCreation(LabOrder order, boolean replayed) { }
}
