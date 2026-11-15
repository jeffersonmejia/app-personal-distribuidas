package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.presentation;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.faults.EvaluationFaultState;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.core.io.ResourceLoader;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@Validated
@RestController
@RequestMapping("/internal/evaluation/v1/faults")
@Profile("evaluation")
@ConditionalOnProperty(prefix = "lab.products.fault-injection", name = "enabled", havingValue = "true")
public class EvaluationFaultController {
    static final String KEY_HEADER = "X-Lab-Evaluation-Key";

    private final EvaluationFaultState state;
    private final byte[] expectedKey;

    public EvaluationFaultController(EvaluationFaultState state,
            @Value("${lab.products.fault-injection.key-file}") String keyFile,
            ResourceLoader resourceLoader) {
        this.state = state;
        try (var input = resourceLoader.getResource(keyFile).getInputStream()) {
            this.expectedKey = new String(input.readAllBytes(), StandardCharsets.UTF_8).trim()
                    .getBytes(StandardCharsets.UTF_8);
        } catch (Exception exception) {
            throw new IllegalStateException("Evaluation fault key file is unavailable.", exception);
        }
        if (expectedKey.length < 32) {
            throw new IllegalStateException("Evaluation fault key must contain at least 32 characters.");
        }
    }

    @PostMapping
    FaultResponse activate(@Valid @RequestBody FaultRequest request,
            @RequestHeader(name = KEY_HEADER, required = false) String suppliedKey,
            HttpServletRequest servletRequest) {
        authorize(suppliedKey, servletRequest);
        var fault = state.activate(request.mode(), Duration.ofMillis(request.durationMillis()));
        return FaultResponse.from(fault);
    }

    @DeleteMapping
    FaultResponse clear(@RequestHeader(name = KEY_HEADER, required = false) String suppliedKey,
            HttpServletRequest servletRequest) {
        authorize(suppliedKey, servletRequest);
        return FaultResponse.from(state.clear());
    }

    private void authorize(String suppliedKey, HttpServletRequest request) {
        var remoteAddress = request.getRemoteAddr();
        var loopback = "127.0.0.1".equals(remoteAddress) || "::1".equals(remoteAddress)
                || "0:0:0:0:0:0:0:1".equals(remoteAddress);
        var suppliedBytes = suppliedKey == null ? new byte[0] : suppliedKey.getBytes(StandardCharsets.UTF_8);
        if (!loopback || !MessageDigest.isEqual(expectedKey, suppliedBytes)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Evaluation endpoint access denied.");
        }
    }

    record FaultRequest(@NotNull EvaluationFaultState.Mode mode,
            @Min(100) @Max(60_000) long durationMillis) {}

    record FaultResponse(EvaluationFaultState.Mode mode, Instant expiresAt) {
        static FaultResponse from(EvaluationFaultState.Fault fault) {
            return new FaultResponse(fault.mode(), fault.expiresAt());
        }
    }
}
