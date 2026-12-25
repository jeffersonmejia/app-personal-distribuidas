package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.ProductCatalogPort;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductUnavailableException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductsServiceUnavailableException;
import io.github.resilience4j.circuitbreaker.CallNotPermittedException;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.retry.RetryRegistry;
import java.math.BigDecimal;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

@Component
@ConditionalOnProperty(prefix = "lab.orders.products", name = "transport", havingValue = "rest")
public class OrderProductsRestAdapter implements ProductCatalogPort {
    private final RestClient products;
    private final io.github.resilience4j.circuitbreaker.CircuitBreaker circuitBreaker;
    private final io.github.resilience4j.retry.Retry retry;
    private final ProductsDependencyMetrics dependencyMetrics;

    public OrderProductsRestAdapter(RestClient products, CircuitBreakerRegistry circuitBreakers,
            RetryRegistry retries, ProductsDependencyMetrics dependencyMetrics) {
        this.products = products;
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
            var retryingCall = io.github.resilience4j.retry.Retry.decorateSupplier(retry, () -> fetch(productId,
                    correlationId, callerToken.getTokenValue()));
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

    private ProductSnapshot fetch(UUID productId, UUID correlationId, String accessToken) {
        var successfulDependencyResponse = false;
        try {
            var response = products.get().uri("/api/v1/products/{productId}", productId)
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                    .header("X-Correlation-Id", correlationId.toString())
                    .retrieve().body(ProductResponse.class);
            if (response == null || !productId.equals(response.id()) || response.unitPrice() == null
                    || response.currency() == null) {
                throw new ProductsServiceUnavailableException();
            }
            var snapshot = new ProductSnapshot(response.id(), response.sku(), response.name(),
                    new BigDecimal(response.unitPrice()), response.currency());
            successfulDependencyResponse = true;
            return snapshot;
        } catch (HttpClientErrorException.NotFound exception) {
            // A 404 is a healthy dependency response even though it fails the caller's business request.
            successfulDependencyResponse = true;
            throw new ProductUnavailableException();
        } catch (HttpServerErrorException exception) {
            throw new RetryableProductsCallException(exception);
        } catch (ResourceAccessException exception) {
            throw new RetryableProductsCallException(exception);
        } catch (RestClientException | NumberFormatException exception) {
            throw new ProductsServiceUnavailableException();
        } finally {
            dependencyMetrics.recordAttempt(successfulDependencyResponse);
        }
    }

    private record ProductResponse(UUID id, String sku, String name, String unitPrice, String currency) { }
}
