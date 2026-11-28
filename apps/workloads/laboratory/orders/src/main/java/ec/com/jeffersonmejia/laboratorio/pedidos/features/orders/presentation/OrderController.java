package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.presentation;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.OrderApplicationService;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.OrderApplicationService.RequestedItem;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderItem;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.OrderPage;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/api/v1/orders")
public class OrderController {
    private final OrderApplicationService orders;

    public OrderController(OrderApplicationService orders) {
        this.orders = orders;
    }

    @PostMapping
    ResponseEntity<OrderResponse> create(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(max = 128)
            @Pattern(regexp = "[A-Za-z0-9._:-]+") String idempotencyKey,
            @Valid @RequestBody CreateOrderRequest request,
            @RequestAttribute("correlationId") UUID correlationId) {
        var userId = UUID.fromString(jwt.getClaimAsString("uid"));
        var result = orders.create(userId, idempotencyKey,
                request.items().stream().map(item -> new RequestedItem(item.productId(), item.quantity())).toList(),
                correlationId);
        var status = result.replayed() ? HttpStatus.OK : HttpStatus.CREATED;
        return ResponseEntity.status(status)
                .location(URI.create("/api/v1/orders/" + result.order().id()))
                .header("Idempotency-Replayed", Boolean.toString(result.replayed()))
                .body(OrderResponse.from(result.order()));
    }

    @GetMapping
    OrderPageResponse history(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size,
            @RequestAttribute("correlationId") UUID correlationId) {
        var userId = UUID.fromString(jwt.getClaimAsString("uid"));
        return OrderPageResponse.from(orders.history(userId, page, size));
    }

    @GetMapping("/{orderId}")
    OrderResponse get(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID orderId,
            @RequestAttribute("correlationId") UUID correlationId) {
        var userId = UUID.fromString(jwt.getClaimAsString("uid"));
        return OrderResponse.from(orders.get(userId, orderId));
    }

    record CreateOrderRequest(@NotEmpty @Size(max = 20) List<@NotNull @Valid CreateOrderItemRequest> items) { }

    record CreateOrderItemRequest(@NotNull UUID productId, @Min(1) @Max(100) int quantity) { }

    record OrderResponse(UUID id, UUID userId, String status, List<OrderItemResponse> items,
            String totalAmount, String currency, Instant createdAt) {
        static OrderResponse from(LabOrder order) {
            return new OrderResponse(order.id(), order.userId(), order.status(),
                    order.items().stream().map(OrderItemResponse::from).toList(),
                    money(order.totalAmount()), order.currency(), order.createdAt());
        }
    }

    record OrderItemResponse(UUID productId, String sku, String name, int quantity,
            String unitPrice, String lineTotal, String currency) {
        static OrderItemResponse from(OrderItem item) {
            return new OrderItemResponse(item.productId(), item.sku(), item.name(), item.quantity(),
                    money(item.unitPrice()), money(item.lineTotal()), item.currency());
        }
    }

    record OrderPageResponse(List<OrderResponse> items, int page, int size, long totalElements, int totalPages) {
        static OrderPageResponse from(OrderPage page) {
            return new OrderPageResponse(page.items().stream().map(OrderResponse::from).toList(),
                    page.page(), page.size(), page.totalElements(), page.totalPages());
        }
    }

    private static String money(BigDecimal value) {
        return value.setScale(2).toPlainString();
    }
}
