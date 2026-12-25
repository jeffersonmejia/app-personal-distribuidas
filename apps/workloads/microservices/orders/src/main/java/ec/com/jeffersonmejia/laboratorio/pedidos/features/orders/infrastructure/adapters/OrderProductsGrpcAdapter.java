package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.contracts.products.v1.GetActiveProductRequest;
import ec.com.jeffersonmejia.laboratorio.contracts.products.v1.ProductCatalogGrpcServiceGrpc;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.ProductCatalogPort;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductUnavailableException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductsServiceUnavailableException;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.retry.RetryRegistry;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.netty.shaded.io.grpc.netty.NettyChannelBuilder;
import io.grpc.stub.MetadataUtils;
import jakarta.annotation.PreDestroy;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(prefix = "lab.orders.products", name = "transport", havingValue = "grpc", matchIfMissing = true)
public class OrderProductsGrpcAdapter implements ProductCatalogPort {
    private static final Metadata.Key<String> AUTHORIZATION_KEY =
            Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER);
    private static final Metadata.Key<String> CORRELATION_KEY =
            Metadata.Key.of("x-correlation-id", Metadata.ASCII_STRING_MARSHALLER);

    private final ManagedChannel channel;
    private final Duration callTimeout;
    private final io.github.resilience4j.circuitbreaker.CircuitBreaker circuitBreaker;
    private final io.github.resilience4j.retry.Retry retry;
    private final ProductsDependencyMetrics dependencyMetrics;

    public OrderProductsGrpcAdapter(
            @Value("${lab.orders.products.grpc-host:127.0.0.1}") String grpcHost,
            @Value("${lab.orders.products.grpc-port:19082}") int grpcPort,
            @Value("${lab.orders.products.read-timeout:3s}") Duration callTimeout,
            CircuitBreakerRegistry circuitBreakers,
            RetryRegistry retries,
            ProductsDependencyMetrics dependencyMetrics) {
        this.channel = NettyChannelBuilder.forAddress(grpcHost, grpcPort)
                .usePlaintext()
                .build();
        this.callTimeout = callTimeout;
        this.circuitBreaker = circuitBreakers.circuitBreaker("products");
        this.retry = retries.retry("products");
        this.dependencyMetrics = dependencyMetrics;
    }

    @Override
    public ProductSnapshot getActiveProduct(UUID productId, UUID correlationId) {
        try {
            var jwt = SecurityContextHolder.getContext().getAuthentication();
            if (jwt == null || !(jwt.getPrincipal() instanceof Jwt callerToken)) {
                throw new ProductsServiceUnavailableException();
            }
            var retryingCall = io.github.resilience4j.retry.Retry.decorateSupplier(retry, () -> fetchGrpc(
                    productId, correlationId, callerToken.getTokenValue()));
            return io.github.resilience4j.circuitbreaker.CircuitBreaker.decorateSupplier(circuitBreaker,
                    retryingCall).get();
        } catch (ProductUnavailableException | ProductsServiceUnavailableException exception) {
            throw exception;
        } catch (CallNotPermittedException exception) {
            throw new ProductsServiceUnavailableException();
        } catch (RuntimeException exception) {
            if (exception.getCause() instanceof ProductUnavailableException unavailable) {
                throw unavailable;
            }
            throw new ProductsServiceUnavailableException();
        }
    }

    private ProductSnapshot fetchGrpc(UUID productId, UUID correlationId, String accessToken) {
        var successfulDependencyResponse = false;
        try {
            var headers = new Metadata();
            headers.put(AUTHORIZATION_KEY, "Bearer " + accessToken);
            headers.put(CORRELATION_KEY, correlationId.toString());

            var stub = ProductCatalogGrpcServiceGrpc.newBlockingStub(channel)
                    .withDeadlineAfter(callTimeout.toMillis(), TimeUnit.MILLISECONDS)
                    .withInterceptors(MetadataUtils.newAttachHeadersInterceptor(headers));

            var reply = stub.getActiveProduct(GetActiveProductRequest.newBuilder()
                    .setProductId(productId.toString())
                    .build());

            if (reply.getId().isBlank() || !productId.equals(UUID.fromString(reply.getId()))
                    || reply.getUnitPrice().isBlank() || reply.getCurrency().isBlank()) {
                throw new ProductsServiceUnavailableException();
            }

            var snapshot = new ProductSnapshot(
                    UUID.fromString(reply.getId()),
                    reply.getSku(),
                    reply.getName(),
                    new BigDecimal(reply.getUnitPrice()),
                    reply.getCurrency());
            successfulDependencyResponse = true;
            return snapshot;
        } catch (StatusRuntimeException exception) {
            var code = exception.getStatus().getCode();
            if (code == Status.Code.NOT_FOUND) {
                successfulDependencyResponse = true;
                throw new ProductUnavailableException();
            }
            if (code == Status.Code.UNAVAILABLE || code == Status.Code.DEADLINE_EXCEEDED
                    || code == Status.Code.INTERNAL) {
                throw new RetryableProductsCallException(exception);
            }
            throw new ProductsServiceUnavailableException();
        } catch (IllegalArgumentException exception) {
            throw new ProductsServiceUnavailableException();
        } finally {
            dependencyMetrics.recordAttempt(successfulDependencyResponse);
        }
    }

    @PreDestroy
    void shutdown() {
        channel.shutdown();
        try {
            if (!channel.awaitTermination(3, TimeUnit.SECONDS)) {
                channel.shutdownNow();
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            channel.shutdownNow();
        }
    }
}
