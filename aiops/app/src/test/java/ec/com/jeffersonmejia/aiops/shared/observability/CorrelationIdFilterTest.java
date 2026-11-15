package ec.com.jeffersonmejia.aiops.shared.observability;

import static org.hamcrest.Matchers.matchesPattern;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class CorrelationIdFilterTest {

    @Autowired
    private MockMvc mockMvc;

    @Test
    void generatesCorrelationIdWhenMissing() throws Exception {
        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME,
                        matchesPattern("[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")));
    }

    @Test
    void acceptsAndReturnsProvidedUuid() throws Exception {
        var correlationId = "d9428888-122b-4a79-bc2e-12a4f17e6c9a";
        mockMvc.perform(get("/actuator/health").header(CorrelationIdFilter.HEADER_NAME, correlationId))
                .andExpect(status().isOk())
                .andExpect(header().string(CorrelationIdFilter.HEADER_NAME, correlationId));
    }

    @Test
    void rejectsMalformedCorrelationIdWithoutExposingDetails() throws Exception {
        mockMvc.perform(get("/actuator/health").header(CorrelationIdFilter.HEADER_NAME, "bad-value"))
                .andExpect(status().isBadRequest())
                .andExpect(contentTypeProblemJson())
                .andExpect(jsonPath("$.code").value("INVALID_CORRELATION_ID"))
                .andExpect(jsonPath("$.detail").value("X-Correlation-Id must contain a UUID."));
    }

    private static org.springframework.test.web.servlet.ResultMatcher contentTypeProblemJson() {
        return result -> org.assertj.core.api.Assertions.assertThat(result.getResponse().getContentType())
                .isEqualTo(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
    }
}
