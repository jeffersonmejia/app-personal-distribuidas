package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.config;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters.RetryableProductsCallException;
import io.github.resilience4j.circuitbreaker.CircuitBreakerConfig;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.retry.RetryConfig;
import io.github.resilience4j.retry.RetryRegistry;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class ProductsResilienceConfiguration {
    @Bean
    CircuitBreakerRegistry productsCircuitBreakerRegistry(
            @Value("${lab.orders.products.circuit-breaker.window-size:10}") int windowSize,
            @Value("${lab.orders.products.circuit-breaker.minimum-calls:5}") int minimumCalls,
            @Value("${lab.orders.products.circuit-breaker.failure-rate-percent:50}") float failureRate,
            @Value("${lab.orders.products.circuit-breaker.open-state-seconds:10}") long openStateSeconds) {
        var config = CircuitBreakerConfig.custom()
                .slidingWindowSize(windowSize)
                .minimumNumberOfCalls(minimumCalls)
                .failureRateThreshold(failureRate)
                .waitDurationInOpenState(Duration.ofSeconds(openStateSeconds))
                .recordExceptions(RetryableProductsCallException.class)
                .build();
        return CircuitBreakerRegistry.of(config);
    }

    @Bean
    RetryRegistry productsRetryRegistry(
            @Value("${lab.orders.products.retry.max-attempts:4}") int maxAttempts,
            @Value("${lab.orders.products.retry.wait-millis:200}") long waitMillis) {
        var config = RetryConfig.custom()
                .maxAttempts(maxAttempts)
                .waitDuration(Duration.ofMillis(waitMillis))
                .retryExceptions(RetryableProductsCallException.class)
                .build();
        return RetryRegistry.of(config);
    }
}
