package ec.com.jeffersonmejia.aiops.features.intelligence;

import static org.assertj.core.api.Assertions.assertThat;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.ObjectMapper;

class OnnxRuntimeCpuSmokeTest {

    private static final String MODEL_ROOT = "models/development-only/";

    @Test
    void bothColabModelsLoadAndRunOnCpuButRemainDevelopmentOnly() throws Exception {
        var mapper = new ObjectMapper();
        var manifest = mapper.readTree(resource("manifest.json"));
        assertThat(manifest.path("artifact_kind").asString()).isEqualTo("development_only_synthetic");
        assertThat(manifest.path("acceptance_eligible").asBoolean()).isFalse();
        assertThat(manifest.path("window_seconds").asInt()).isEqualTo(30);
        assertThat(manifest.path("prediction_horizon_seconds").asInt()).isEqualTo(60);
        var features = manifest.path("feature_columns");
        assertThat(features.size()).isEqualTo(14);

        var models = manifest.path("models");
        var environment = OrtEnvironment.getEnvironment();
        for (var fileName : new String[] {
                "diagnosis_rf_dev_synthetic.onnx", "prediction_rf_dev_synthetic.onnx"
        }) {
            byte[] modelBytes = resource(fileName);
            String expectedHash = models.path(fileName).asString();
            assertThat(sha256(modelBytes)).isEqualTo(expectedHash);

            try (var options = new OrtSession.SessionOptions()) {
                options.setIntraOpNumThreads(1);
                try (var session = environment.createSession(modelBytes, options);
                        var tensor = OnnxTensor.createTensor(environment, new float[1][14]);
                        var result = session.run(Map.of(session.getInputNames().iterator().next(), tensor))) {
                    assertThat(session.getInputNames()).hasSize(1);
                    assertThat(session.getOutputNames()).hasSize(2);
                    assertThat(result.size()).isEqualTo(2);
                    assertThat(result.get(0)).isNotNull();
                    assertThat(result.get(1)).isNotNull();
                }
            }
        }
    }

    private static byte[] resource(String name) throws IOException {
        try (InputStream input = new ClassPathResource(MODEL_ROOT + name).getInputStream()) {
            return input.readAllBytes();
        }
    }

    private static String sha256(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
