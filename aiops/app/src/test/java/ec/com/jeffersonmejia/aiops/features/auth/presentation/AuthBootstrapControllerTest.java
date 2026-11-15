package ec.com.jeffersonmejia.aiops.features.auth.presentation;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AuthBootstrapControllerTest {

    private static final String TEST_SECRET = "test-only-bootstrap-key-DO-NOT-use-in-production";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @AfterEach
    void resetBootstrapState() {
        jdbcTemplate.update("DELETE FROM aiops.audit_events");
        jdbcTemplate.update("DELETE FROM aiops.aiops_users");
        jdbcTemplate.update("UPDATE aiops.auth_bootstrap_guard SET consumed = FALSE WHERE id = 1");
    }

    @Test
    void createsFirstAdministratorWithHashedPasswordAndAuditEvent() throws Exception {
        var correlationId = UUID.randomUUID();
        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", TEST_SECRET)
                        .header("X-Correlation-Id", correlationId)
                        .contentType("application/json")
                        .content("""
                                {"username":"First.Admin","password":"correct-horse-battery"}
                                """))
                .andExpect(status().isCreated())
                .andExpect(header().string("X-Correlation-Id", correlationId.toString()))
                .andExpect(jsonPath("$.username").value("First.Admin"))
                .andExpect(jsonPath("$.role").value("ADMIN"))
                .andExpect(jsonPath("$.password").doesNotExist());

        var passwordHash = jdbcTemplate.queryForObject(
                "SELECT password_hash FROM aiops.aiops_users WHERE normalized_username = 'first.admin'",
                String.class);
        org.assertj.core.api.Assertions.assertThat(passwordHash)
                .startsWith("$2a$12$")
                .doesNotContain("correct-horse-battery");
        org.assertj.core.api.Assertions.assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.audit_events WHERE event_type = 'AIOPS_ADMIN_BOOTSTRAPPED' "
                        + "AND actor_type = 'SYSTEM_BOOTSTRAP' AND actor_id IS NULL AND correlation_id = ?",
                Integer.class, correlationId))
                .isEqualTo(1);
        org.assertj.core.api.Assertions.assertThat(jdbcTemplate.queryForObject(
                "SELECT consumed FROM aiops.auth_bootstrap_guard WHERE id = 1", Boolean.class))
                .isTrue();
    }

    @Test
    void rejectsWrongBootstrapSecretWithoutCreatingAnAccount() throws Exception {
        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", "wrong-secret")
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"first.admin","password":"correct-horse-battery"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("BOOTSTRAP_REJECTED"));

        org.assertj.core.api.Assertions.assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.aiops_users", Integer.class)).isZero();
    }

    @Test
    void rejectsMissingBootstrapSecret() throws Exception {
        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"first.admin","password":"correct-horse-battery"}
                                """))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("BOOTSTRAP_REJECTED"));

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.aiops_users", Integer.class)).isZero();
    }

    @Test
    void bootstrapCanOnlyBeConsumedOnce() throws Exception {
        var first = post("/api/v1/auth/bootstrap")
                .header("X-AIOps-Bootstrap-Key", TEST_SECRET)
                .header("X-Correlation-Id", UUID.randomUUID())
                .contentType("application/json")
                .content("""
                        {"username":"first.admin","password":"correct-horse-battery"}
                        """);
        mockMvc.perform(first).andExpect(status().isCreated());

        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", TEST_SECRET)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"second.admin","password":"correct-horse-battery"}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("BOOTSTRAP_ALREADY_USED"));

        org.assertj.core.api.Assertions.assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.aiops_users", Integer.class)).isEqualTo(1);
    }

    @Test
    void rejectsPasswordsBeyondBcryptUtf8Limit() throws Exception {
        var password = "a".repeat(73);
        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", TEST_SECRET)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("{\"username\":\"first.admin\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    @Test
    void concurrentBootstrapRequestsCreateExactlyOneAdministrator() throws Exception {
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> concurrentBootstrap("first.admin", ready, start));
            var second = executor.submit(() -> concurrentBootstrap("second.admin", ready, start));
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();

            var statuses = List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
            assertThat(statuses).containsExactlyInAnyOrder(201, 409);
        }
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM aiops.aiops_users", Integer.class)).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM aiops.audit_events", Integer.class)).isEqualTo(1);
    }

    private int concurrentBootstrap(String username, CountDownLatch ready, CountDownLatch start) throws Exception {
        ready.countDown();
        if (!start.await(5, TimeUnit.SECONDS)) {
            throw new IllegalStateException("Concurrent bootstrap test did not start.");
        }
        var body = """
                {"username":"%s","password":"correct-horse-battery"}
                """.formatted(username);
        return mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", TEST_SECRET)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(body))
                .andReturn()
                .getResponse()
                .getStatus();
    }
}
