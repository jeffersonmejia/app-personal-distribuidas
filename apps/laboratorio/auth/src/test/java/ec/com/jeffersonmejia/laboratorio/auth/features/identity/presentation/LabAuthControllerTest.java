package ec.com.jeffersonmejia.laboratorio.auth.features.identity.presentation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class LabAuthControllerTest {
    private static final String BOOTSTRAP_KEY = "test-only-laboratory-auth-bootstrap-key-NOT-for-production";
    private static final String ADMIN_USERNAME = "lab-admin";
    private static final String ADMIN_PASSWORD = "first-admin-strong-password";

    @Autowired private MockMvc mockMvc;
    @Autowired private JdbcTemplate jdbcTemplate;

    @AfterEach
    void clearDatabase() {
        jdbcTemplate.update("DELETE FROM auth.audit_events");
        jdbcTemplate.update("DELETE FROM auth.lab_users");
        jdbcTemplate.update("UPDATE auth.bootstrap_guard SET consumed=FALSE WHERE id=1");
    }

    @Test
    void oneTimeBootstrapStoresOnlyHashAndCreatesAuditedAdministrator() throws Exception {
        bootstrap(ADMIN_USERNAME, ADMIN_PASSWORD).andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("ADMIN"));
        bootstrap(ADMIN_USERNAME, ADMIN_PASSWORD).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("BOOTSTRAP_ALREADY_USED"));

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM auth.lab_users WHERE role='ADMIN' AND active=TRUE", Integer.class)).isEqualTo(1);
        var passwordHash = jdbcTemplate.queryForObject(
                "SELECT password_hash FROM auth.lab_users WHERE normalized_username=?", String.class, ADMIN_USERNAME);
        assertThat(passwordHash).startsWith("$2").isNotEqualTo(ADMIN_PASSWORD);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM auth.audit_events WHERE event_type='LAB_ADMIN_BOOTSTRAPPED' "
                        + "AND actor_type='SYSTEM_BOOTSTRAP' AND actor_id IS NULL", Integer.class)).isEqualTo(1);
    }

    @Test
    void loginIssuesRs256TokenAndUserCanValidateItLocally() throws Exception {
        bootstrap(ADMIN_USERNAME, ADMIN_PASSWORD).andExpect(status().isCreated());
        var response = login(ADMIN_USERNAME, ADMIN_PASSWORD)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.expiresInSeconds").value(900))
                .andExpect(jsonPath("$.user.role").value("ADMIN"))
                .andReturn();
        var token = jsonString(response, "accessToken");
        assertThat(token.split("\\.")).hasSize(3);
        mockMvc.perform(get("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + token)
                        .header("X-Correlation-Id", UUID.randomUUID()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value(ADMIN_USERNAME))
                .andExpect(jsonPath("$.role").value("ADMIN"));
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM auth.audit_events WHERE event_type='LAB_LOGIN_SUCCEEDED'", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void onlyAdminCanProvisionUsersAndUserCannotCreateAnotherAccount() throws Exception {
        bootstrap(ADMIN_USERNAME, ADMIN_PASSWORD).andExpect(status().isCreated());
        var adminToken = jsonString(login(ADMIN_USERNAME, ADMIN_PASSWORD).andReturn(), "accessToken");
        var userBody = """
                {"username":"lab-user","password":"a-laboratory-user-strong-password","role":"USER"}
                """;
        var created = mockMvc.perform(post("/api/v1/auth/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(userBody))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("USER"))
                .andReturn();
        var userToken = jsonString(login("lab-user", "a-laboratory-user-strong-password").andReturn(), "accessToken");
        mockMvc.perform(post("/api/v1/auth/users")
                        .header("Authorization", "Bearer " + userToken)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(userBody))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/auth/users")
                        .header("Authorization", "Bearer " + adminToken)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(userBody))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("USERNAME_ALREADY_EXISTS"));

        assertThat(jsonString(created, "id")).isNotBlank();
        assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM auth.audit_events "
                + "WHERE event_type='LAB_USER_CREATED'", Integer.class)).isEqualTo(1);
    }

    @Test
    void malformedCorrelationIdAndInvalidCredentialsReturnNormalizedProblems() throws Exception {
        bootstrap(ADMIN_USERNAME, ADMIN_PASSWORD).andExpect(status().isCreated());
        mockMvc.perform(post("/api/v1/auth/login")
                        .header("X-Correlation-Id", "not-a-uuid")
                        .contentType("application/json")
                        .content("""
                                {"username":"lab-admin","password":"wrong-password-value"}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CORRELATION_ID"))
                .andExpect(header().exists("X-Correlation-Id"));

        login(ADMIN_USERNAME, "wrong-password-value")
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));
        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
    }

    @Test
    void loginRejectsInvalidUsernameAndBootstrapRejectsUtf8PasswordBeyondBcryptLimit() throws Exception {
        login("invalid username", "any-password-value")
                .andExpect(status().isBadRequest());

        bootstrap("lab-admin", "é".repeat(37))
                .andExpect(status().isBadRequest());
    }

    private org.springframework.test.web.servlet.ResultActions bootstrap(String username, String password)
            throws Exception {
        return mockMvc.perform(post("/api/v1/auth/bootstrap")
                .header("X-Lab-Auth-Bootstrap-Key", BOOTSTRAP_KEY)
                .header("X-Correlation-Id", UUID.randomUUID())
                .contentType("application/json")
                .content("""
                        {"username":"%s","password":"%s"}
                        """.formatted(username, password)));
    }

    private org.springframework.test.web.servlet.ResultActions login(String username, String password) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login")
                .header("X-Correlation-Id", UUID.randomUUID())
                .contentType("application/json")
                .content("""
                        {"username":"%s","password":"%s"}
                        """.formatted(username, password)));
    }

    private static String jsonString(MvcResult result, String field) throws Exception {
        return com.jayway.jsonpath.JsonPath.parse(result.getResponse().getContentAsString())
                .read("$." + field, String.class);
    }
}
