package lab.features.identity.infrastructure.messaging;

import io.micrometer.core.instrument.MeterRegistry;
import io.nats.client.Connection;
import io.nats.client.JetStreamApiException;
import io.nats.client.Nats;
import io.nats.client.Options;
import io.nats.client.api.RetentionPolicy;
import io.nats.client.api.StorageType;
import io.nats.client.api.StreamConfiguration;
import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.jboss.logging.Logger;

@ApplicationScoped
public class NatsAuthEventPublisher {
    private static final Logger LOG = Logger.getLogger(NatsAuthEventPublisher.class);
    private static final String STREAM_NAME = "HEALOPS_EVENTS";
    private static final String SUBJECT = "lab.auth.events";

    @ConfigProperty(name = "lab.nats.enabled", defaultValue = "true")
    boolean enabled;

    @ConfigProperty(name = "lab.nats.url", defaultValue = "nats://127.0.0.1:4222")
    String natsUrl;

    @Inject
    MeterRegistry meters;

    private volatile Connection connection;

    public void publishAuthEvent(String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt) {
        if (!enabled) {
            return;
        }
        try {
            var conn = getOrConnect();
            if (conn == null) {
                return;
            }
            var payload = String.format(
                    "{\"event\":\"auth.%s\",\"actorId\":\"%s\",\"subjectId\":\"%s\",\"correlationId\":\"%s\",\"occurredAt\":\"%s\"}",
                    eventType.toLowerCase(),
                    actorId == null ? "" : actorId,
                    subjectId == null ? "" : subjectId,
                    correlationId == null ? "" : correlationId,
                    occurredAt);
            conn.jetStream().publish(SUBJECT, payload.getBytes(StandardCharsets.UTF_8));
            meters.counter("lab_auth_events_published_total", "event", eventType).increment();
        } catch (Exception exception) {
            LOG.warnf("Auth JetStream publish failed for %s: %s", eventType, exception.getMessage());
        }
    }

    private synchronized Connection getOrConnect() {
        if (connection != null && connection.getStatus() == Connection.Status.CONNECTED) {
            return connection;
        }
        try {
            var options = new Options.Builder()
                    .server(natsUrl)
                    .connectionName("microservices-auth")
                    .connectionTimeout(Duration.ofSeconds(2))
                    .maxReconnects(-1)
                    .build();
            var conn = Nats.connect(options);
            ensureStream(conn);
            connection = conn;
            return conn;
        } catch (Exception exception) {
            LOG.warnf("Auth NATS JetStream unavailable at %s: %s", natsUrl, exception.getMessage());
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
