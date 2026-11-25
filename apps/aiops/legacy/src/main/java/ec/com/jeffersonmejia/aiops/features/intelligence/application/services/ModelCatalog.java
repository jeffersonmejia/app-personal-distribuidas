package ec.com.jeffersonmejia.aiops.features.intelligence.application.services;

import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelList;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelMetadata;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelMetadata.ModelStatus;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelMetadata.Task;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

@Service
public class ModelCatalog {

    private static final String MODEL_ROOT = "models/development-only/";
    private static final String DIAGNOSIS = "diagnosis_rf_dev_synthetic.onnx";
    private static final String PREDICTION = "prediction_rf_dev_synthetic.onnx";

    private final ObjectMapper objectMapper;

    public ModelCatalog(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ModelList list() {
        try (InputStream input = new ClassPathResource(MODEL_ROOT + "manifest.json").getInputStream()) {
            var manifest = objectMapper.readTree(input.readAllBytes());
            String version = manifest.path("run_id").asString(null);
            boolean developmentOnly = manifest.path("acceptance_eligible").isBoolean()
                    && !manifest.path("acceptance_eligible").asBoolean();
            return new ModelList(List.of(
                    describe(manifest.path("models").path(DIAGNOSIS).asString(null), DIAGNOSIS,
                            "diagnosis-rf-development", Task.DIAGNOSIS, version, developmentOnly),
                    describe(manifest.path("models").path(PREDICTION).asString(null), PREDICTION,
                            "prediction-rf-development", Task.PREDICTION, version, developmentOnly)));
        } catch (Exception exception) {
            return new ModelList(List.of(
                    unavailable("diagnosis-rf", Task.DIAGNOSIS),
                    unavailable("prediction-rf", Task.PREDICTION)));
        }
    }

    private ModelMetadata describe(
            String expectedChecksum, String fileName, String id, Task task, String version, boolean developmentOnly) {
        if (expectedChecksum == null || expectedChecksum.isBlank()) {
            return unavailable(id, task);
        }
        try (InputStream input = new ClassPathResource(MODEL_ROOT + fileName).getInputStream()) {
            String checksum = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(input.readAllBytes()));
            if (!checksum.equalsIgnoreCase(expectedChecksum)) {
                return new ModelMetadata(id, task, version, ModelStatus.INVALID, false, checksum);
            }
            return new ModelMetadata(id, task, version,
                    developmentOnly ? ModelStatus.DEVELOPMENT_ONLY : ModelStatus.INVALID, false, checksum);
        } catch (Exception exception) {
            return unavailable(id, task);
        }
    }

    private static ModelMetadata unavailable(String id, Task task) {
        return new ModelMetadata(id, task, null, ModelStatus.NOT_CONFIGURED, false, null);
    }
}
