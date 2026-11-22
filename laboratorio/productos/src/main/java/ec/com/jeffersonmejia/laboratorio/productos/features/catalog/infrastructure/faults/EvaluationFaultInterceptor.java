package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.faults;

import ec.com.jeffersonmejia.laboratorio.productos.shared.security.ProductsApiProblemWriter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import org.springframework.web.servlet.HandlerInterceptor;

public class EvaluationFaultInterceptor implements HandlerInterceptor {
    private final EvaluationFaultState state;
    private final ProductsApiProblemWriter problemWriter;
    private final long latencyMillis;

    public EvaluationFaultInterceptor(EvaluationFaultState state,
            ProductsApiProblemWriter problemWriter, Duration latency) {
        this.state = state;
        this.problemWriter = problemWriter;
        this.latencyMillis = latency.toMillis();
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws Exception {
        if (!request.getRequestURI().startsWith("/api/v1/products")) {
            return true;
        }

        var fault = state.current();
        if (!fault.active()) {
            return true;
        }
        if (fault.mode() == EvaluationFaultState.Mode.LATENCY) {
            TimeUnit.MILLISECONDS.sleep(latencyMillis);
            return true;
        }
        if (fault.mode() == EvaluationFaultState.Mode.HTTP_5XX) {
            problemWriter.write(request, response, HttpServletResponse.SC_SERVICE_UNAVAILABLE,
                    "Evaluation fault injected", "EVALUATION_INJECTED_5XX",
                    "A controlled evaluation fault is active.");
            return false;
        }
        if (fault.mode() == EvaluationFaultState.Mode.CPU_PRESSURE) {
            var deadline = fault.expiresAt().toEpochMilli();
            var value = 0x9E3779B97F4A7C15L;
            while (System.currentTimeMillis() < deadline) {
                value ^= value << 13;
                value ^= value >>> 7;
                value ^= value << 17;
            }
            if (value == 0) {
                response.setHeader("X-Evaluation-Work", "complete");
            }
        }
        return true;
    }
}
