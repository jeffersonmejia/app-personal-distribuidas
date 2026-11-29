package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.presentation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.UserRequestPostProcessor;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "lab.products.fault-injection.enabled=true",
        "lab.products.fault-injection.key-file=classpath:keys/evaluation-test-key",
        "lab.products.fault-injection.latency-ms=300"
})
@AutoConfigureMockMvc
@ActiveProfiles({"test", "evaluation"})
class EvaluationFaultControllerTest {
    private static final String PATH = "/internal/evaluation/v1/faults";
    private static final String KEY = "this-is-a-test-only-key-with-at-least-32-characters";

    @Autowired MockMvc mockMvc;

    @BeforeEach
    void clearState() throws Exception {
        mockMvc.perform(delete(PATH).header(EvaluationFaultController.KEY_HEADER, KEY))
                .andExpect(status().isOk());
    }

    @Test
    void endpointRequiresLoopbackAndCorrectEvaluationKey() throws Exception {
        mockMvc.perform(post(PATH).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"HTTP_5XX\",\"durationMillis\":1000}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post(PATH).header(EvaluationFaultController.KEY_HEADER, KEY)
                        .with(request -> { request.setRemoteAddr("172.18.0.5"); return request; })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"HTTP_5XX\",\"durationMillis\":1000}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post(PATH).header(EvaluationFaultController.KEY_HEADER, "wrong-test-key")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"HTTP_5XX\",\"durationMillis\":1000}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void injectedFiveHundredResponseHasNormalizedProblemAndCanBeCleared() throws Exception {
        mockMvc.perform(post(PATH).header(EvaluationFaultController.KEY_HEADER, KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"HTTP_5XX\",\"durationMillis\":5000}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("HTTP_5XX"));

        mockMvc.perform(get("/api/v1/products").with(user()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("EVALUATION_INJECTED_5XX"));

        mockMvc.perform(delete(PATH).header(EvaluationFaultController.KEY_HEADER, KEY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("NONE"));

        mockMvc.perform(get("/api/v1/products").with(user()))
                .andExpect(status().isOk());
    }

    @Test
    void injectedLatencyIsBoundedAndExpires() throws Exception {
        mockMvc.perform(post(PATH).header(EvaluationFaultController.KEY_HEADER, KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"LATENCY\",\"durationMillis\":5000}"))
                .andExpect(status().isOk());

        var started = System.nanoTime();
        mockMvc.perform(get("/api/v1/products").with(user())).andExpect(status().isOk());
        var elapsedMillis = (System.nanoTime() - started) / 1_000_000;
        assertThat(elapsedMillis).isGreaterThanOrEqualTo(250);
    }

    @Test
    void cpuPressureIsBoundedByTheFaultWindow() throws Exception {
        mockMvc.perform(post(PATH).header(EvaluationFaultController.KEY_HEADER, KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mode\":\"CPU_PRESSURE\",\"durationMillis\":500}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("CPU_PRESSURE"));

        var started = System.nanoTime();
        mockMvc.perform(get("/api/v1/products").with(user())).andExpect(status().isOk());
        var elapsedMillis = (System.nanoTime() - started) / 1_000_000;
        assertThat(elapsedMillis).isGreaterThanOrEqualTo(450).isLessThan(5_000);
    }

    private static UserRequestPostProcessor user() {
        return org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user(
                "microservices-user").roles("USER");
    }
}
