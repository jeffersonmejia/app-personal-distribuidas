package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.messaging;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.OrderEventPublisher;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import io.micrometer.core.instrument.MeterRegistry;
import io.nats.client.Connection;
import io.nats.client.JetStreamApiException;
import io.nats.client.Nats;
import io.nats.client.Options;
import io.nats.client.api.RetentionPolicy;
import io.nats.client.api.StorageType;
import io.nats.client.api.StreamConfiguration;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class NatsOrderEventPublisher implements OrderEventPublisher {
    private static final Logger log = LoggerFactory.getLogger(NatsOrderEventPublisher.class);
    private static final String STREAM_NAME = "HEALOPS_EVENTS";
    private static final String SUBJECT = "lab.orders.created";

    private final boolean enabled;
    private final String natsUrl;
    private final MeterRegistry meters;
    private volatile Connection connection;

    public NatsOrderEventPublisher(
            @Value("${lab.nats.enabled:true}") boolean enabled,
            @Value("${lab.nats.url:nats://127.0.0.1:4222}") String natsUrl,
            MeterRegistry meters) {
        this.enabled = enabled;
        this.natsUrl = natsUrl;
        this.meters = meters;
    }

    @Override
    public void publishOrderCreated(LabOrder order, UUID correlationId) {
        if (!enabled) {
            return;
        }
        try {
            var conn = getOrConnect();
            if (conn == null) {
                return;
            }
            var payload = String.format(
                    "{\"event\":\"order.created\",\"orderId\":\"%s\",\"userId\":\"%s\",\"status\":\"%s\","
                            + "\"totalAmount\":\"%s\",\"currency\":\"%s\",\"itemCount\":%d,"
                            + "\"correlationId\":\"%s\",\"occurredAt\":\"%s\"}",
                    order.id(),
                    order.userId(),
                    order.status(),
                    order.totalAmount().toPlainString(),
                    order.currency(),
                    order.items().size(),
                    correlationId,
                    order.createdAt());
            conn.jetStream().publish(SUBJECT, payload.getBytes(StandardCharsets.UTF_8));
            meters.counter("lab_orders_events_published_total", "subject", SUBJECT).increment();
            log.info("Published JetStream event subject={} orderId={}", SUBJECT, order.id());
        } catch (Exception exception) {
            log.warn("Failed to publish JetStream event for order {}: {}", order.id(), exception.getMessage());
        }
    }

    private synchronized Connection getOrConnect() {
        if (connection != null && connection.getStatus() == Connection.Status.CONNECTED) {
            return connection;
        }
        try {
            var options = new Options.Builder()
                    .server(natsUrl)
                    .connectionName("microservices-orders")
                    .connectionTimeout(Duration.ofSeconds(2))
                    .maxReconnects(-1)
                    .build();
            var conn = Nats.connect(options);
            ensureStream(conn);
            connection = conn;
            return conn;
        } catch (Exception exception) {
            log.warn("Orders NATS JetStream unavailable at {}: {}", natsUrl, exception.getMessage());
            return null;
        }
    }

    private void ensureStream(Connection conn) throws Exception {
        var jsm = conn.jetStreamManagement();
        try {
            jsm.getStreamInfo(STREAM_NAME);
        } catch (JetStreamApiException notFound) {
            var config = StreamConfiguration.builder()
                    .name(STREAM_NAME)
                    .subjects("lab.>")
                    .storageType(StorageType.File)
                    .retentionPolicy(RetentionPolicy.Limits)
                    .maxMessages(50_000)
                    .build();
            jsm.addStream(config);
        }
    }

    @PreDestroy
    void close() {
        if (connection != null) {
            try {
                connection.close();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }
}
