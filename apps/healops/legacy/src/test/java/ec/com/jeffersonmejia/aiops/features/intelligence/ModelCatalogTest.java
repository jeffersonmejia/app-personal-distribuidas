package ec.com.jeffersonmejia.aiops.features.intelligence;

import static org.assertj.core.api.Assertions.assertThat;

import ec.com.jeffersonmejia.aiops.features.intelligence.application.services.ModelCatalog;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelMetadata.ModelStatus;
import ec.com.jeffersonmejia.aiops.features.intelligence.domain.ModelMetadata.Task;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class ModelCatalogTest {

    @Test
    void catalogExposesChecksummedDevelopmentModelsButNeverEligibleForDecisions() {
        var catalog = new ModelCatalog(new ObjectMapper());

        var result = catalog.list();

        assertThat(result.items()).hasSize(2);
        assertThat(result.items()).extracting(model -> model.task())
                .containsExactly(Task.DIAGNOSIS, Task.PREDICTION);
        assertThat(result.items()).allSatisfy(model -> {
            assertThat(model.status()).isEqualTo(ModelStatus.DEVELOPMENT_ONLY);
            assertThat(model.eligibleForDecision()).isFalse();
            assertThat(model.version()).isEqualTo("20261115T195118Z");
            assertThat(model.checksum()).matches("[a-f0-9]{64}");
        });
    }

    @Test
    void catalogReportsManifestHashesAndKeepsBothModelsIneligible() {
        var result = new ModelCatalog(new ObjectMapper()).list();

        assertThat(result.items()).extracting(model -> model.checksum())
                .containsExactly("613e3a6c587fea6bd7fee099e3e025e84454e051e60549d6fbf7a341b403e347",
                        "97d6e9e096eb6104dfb8d2e910d63637f5bac49ae6a8fc2d2ece0bb176e0b553");
        assertThat(result.items()).extracting(model -> model.eligibleForDecision()).containsOnly(false);
    }
}
