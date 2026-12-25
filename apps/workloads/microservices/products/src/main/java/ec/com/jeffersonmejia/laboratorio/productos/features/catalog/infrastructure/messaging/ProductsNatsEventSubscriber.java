package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.messaging;

import io.micrometer.core.instrument.MeterRegistry;
import io.nats.client.Connection;
import io.nats.client.Dispatcher;
import io.nats.client.JetStreamApiException;
import io.nats.client.Nats;
import io.nats.client.Options;
import io.nats.client.PushSubscribeOptions;
import io.nats.client.api.RetentionPolicy;
import io.nats.client.api.StorageType;
import io.nats.client.api.StreamConfiguration;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(prefix = "lab.nats", name = "enabled", havingValue = "true", matchIfMissing = true)
public class ProductsNatsEventSubscriber implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(ProductsNatsEventSubscriber.class);
    private static final String STREAM_NAME = "HEALOPS_EVENTS";
    private static final String SUBJECT = "lab.orders.created";
    private static final String DURABLE = "products-order-consumer";

    private final String natsUrl;
    private final MeterRegistry meters;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private Connection connection;
    private Dispatcher dispatcher;

    public ProductsNatsEventSubscriber(
            @Value("${lab.nats.url:nats://127.0.0.1:4222}") String natsUrl,
            MeterRegistry meters) {
        this.natsUrl = natsUrl;
        this.meters = meters;
    }

    @Override
    public void start() {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        try {
            var options = new Options.Builder()
                    .server(natsUrl)
                    .connectionName("microservices-products")
                    .connectionTimeout(Duration.ofSeconds(2))
                    .maxReconnects(-1)
                    .build();
            connection = Nats.connect(options);
            ensureStream(connection);
            var js = connection.jetStream();
            dispatcher = connection.createDispatcher();
            var pushOptions = PushSubscribeOptions.builder()
                    .stream(STREAM_NAME)
                    .durable(DURABLE)
                    .build();
            js.subscribe(SUBJECT, dispatcher, message -> {
                var payload = new String(message.getData(), StandardCharsets.UTF_8);
                log.info("Consumed JetStream event subject={} payload={}", message.getSubject(), payload);
                meters.counter("lab_products_order_events_consumed_total", "subject", message.getSubject()).increment();
                message.ack();
            }, false, pushOptions);
            log.info("Products JetStream subscriber active on {} (stream={}, subject={})", natsUrl, STREAM_NAME, SUBJECT);
        } catch (Exception exception) {
            log.warn("Products JetStream subscriber unavailable at {}: {}", natsUrl, exception.getMessage());
            running.set(false);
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

    @Override
    public void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        if (connection != null) {
            try {
                connection.close();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
            }
        }
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }
}
