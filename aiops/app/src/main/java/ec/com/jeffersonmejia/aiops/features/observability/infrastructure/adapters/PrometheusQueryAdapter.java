package ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.observability.domain.MetricPoint;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
public class PrometheusQueryAdapter {

    private final HttpClient httpClient;
    private final ObjectMapper objectMapper;
    private final String baseUrl;

    public PrometheusQueryAdapter(
            ObjectMapper objectMapper,
            @Value("${aiops.prometheus.base-url:http://127.0.0.1:9090}") String baseUrl) {
        this.objectMapper = objectMapper;
        this.baseUrl = baseUrl;
        var uri = URI.create(baseUrl);
        if (!"http".equals(uri.getScheme())
                || !"127.0.0.1".equals(uri.getHost())
                || uri.getPort() != 9090
                || uri.getRawQuery() != null
                || uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException("Prometheus must use the local 127.0.0.1:9090 endpoint.");
        }
        this.httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build();
    }

    public Map<String, Sample> queryVector(String expression, String labelName) {
        var result = get("/api/v1/query?query=" + encode(expression));
        var values = result.path("data").path("result");
        if (!values.isArray()) {
            return Map.of();
        }
        var samples = new HashMap<String, Sample>();
        for (var value : values) {
            String key = value.path("metric").path(labelName).asText("");
            JsonNode tuple = value.path("value");
            if (!key.isEmpty() && tuple.isArray() && tuple.size() >= 2) {
                double timestamp = tuple.get(0).asDouble(Double.NaN);
                double metricValue = tuple.get(1).asDouble(Double.NaN);
                if (Double.isFinite(timestamp) && Double.isFinite(metricValue)) {
                    samples.put(key, new Sample(Instant.ofEpochMilli((long) (timestamp * 1000)), metricValue));
                }
            }
        }
        return Map.copyOf(samples);
    }

    public List<MetricPoint> queryRange(String expression, Duration range, Duration step, RangeMode mode) {
        Instant end = Instant.now();
        Instant start = end.minus(range);
        String path = "/api/v1/query_range?query=" + encode(expression)
                + "&start=" + encode(Long.toString(start.getEpochSecond()))
                + "&end=" + encode(Long.toString(end.getEpochSecond()))
                + "&step=" + encode(step.toSeconds() + "s");
        var result = get(path).path("data").path("result");
        if (!result.isArray()) {
            return List.of();
        }

        var pointsByTimestamp = new HashMap<Long, List<Double>>();
        for (var series : result) {
            JsonNode values = series.path("values");
            if (!values.isArray()) {
                continue;
            }
            for (var tuple : values) {
                if (tuple.size() < 2) {
                    continue;
                }
                double timestamp = tuple.get(0).asDouble(Double.NaN);
                double value = tuple.get(1).asDouble(Double.NaN);
                if (!Double.isFinite(timestamp) || !Double.isFinite(value)) {
                    continue;
                }
                pointsByTimestamp.computeIfAbsent(Math.round(timestamp * 1000), ignored -> new ArrayList<>())
                        .add(value);
            }
        }

        return pointsByTimestamp.entrySet().stream()
                .sorted(Map.Entry.comparingByKey())
                .map(entry -> new MetricPoint(
                        Instant.ofEpochMilli(entry.getKey()), mode.combine(entry.getValue())))
                .toList();
    }

    private JsonNode get(String path) {
        try {
            var request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(Duration.ofSeconds(2))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
            var response = httpClient.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200) {
                return objectMapper.createObjectNode();
            }
            var document = objectMapper.readTree(response.body());
            return "success".equals(document.path("status").asText())
                    ? document
                    : objectMapper.createObjectNode();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return objectMapper.createObjectNode();
        } catch (Exception exception) {
            return objectMapper.createObjectNode();
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    public record Sample(Instant observedAt, double value) {
    }

    public enum RangeMode {
        SUM {
            @Override double combine(List<Double> values) {
                return values.stream().mapToDouble(Double::doubleValue).sum();
            }
        },
        MAX {
            @Override double combine(List<Double> values) {
                return values.stream().mapToDouble(Double::doubleValue).max().orElse(Double.NaN);
            }
        },
        MEAN {
            @Override double combine(List<Double> values) {
                return values.stream().mapToDouble(Double::doubleValue).average().orElse(Double.NaN);
            }
        };

        abstract double combine(List<Double> values);
    }
}
