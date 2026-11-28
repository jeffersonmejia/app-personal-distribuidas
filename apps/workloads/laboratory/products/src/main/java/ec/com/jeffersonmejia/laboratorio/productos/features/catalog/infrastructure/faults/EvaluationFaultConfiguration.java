package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.faults;

import ec.com.jeffersonmejia.laboratorio.productos.shared.security.ProductsApiProblemWriter;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Configuration
@Profile("evaluation")
@ConditionalOnProperty(prefix = "lab.products.fault-injection", name = "enabled", havingValue = "true")
public class EvaluationFaultConfiguration implements WebMvcConfigurer {
    private final EvaluationFaultInterceptor interceptor;

    EvaluationFaultConfiguration(EvaluationFaultState state, ProductsApiProblemWriter problemWriter,
            @Value("${lab.products.fault-injection.latency-ms:2000}") long latencyMillis) {
        this.interceptor = new EvaluationFaultInterceptor(state, problemWriter,
                Duration.ofMillis(Math.clamp(latencyMillis, 100, 60_000)));
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(interceptor).addPathPatterns("/api/v1/products", "/api/v1/products/**");
    }
}
