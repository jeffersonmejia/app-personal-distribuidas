package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.faults;

import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.stereotype.Component;

@Component
public class EvaluationFaultState {
    private final AtomicReference<Fault> current = new AtomicReference<>(Fault.none());

    public Fault activate(Mode mode, Duration duration) {
        if (mode == Mode.NONE) {
            return clear();
        }
        var fault = new Fault(mode, Instant.now().plus(duration));
        current.set(fault);
        return fault;
    }

    public Fault clear() {
        current.set(Fault.none());
        return current.get();
    }

    public Fault current() {
        var fault = current.get();
        if (fault.active() && !fault.expiresAt().isAfter(Instant.now())) {
            current.compareAndSet(fault, Fault.none());
            return current.get();
        }
        return fault;
    }

    public enum Mode {
        NONE,
        LATENCY,
        HTTP_5XX,
        CPU_PRESSURE
    }

    public record Fault(Mode mode, Instant expiresAt) {
        static Fault none() {
            return new Fault(Mode.NONE, Instant.EPOCH);
        }

        public boolean active() {
            return mode != Mode.NONE;
        }
    }
}
