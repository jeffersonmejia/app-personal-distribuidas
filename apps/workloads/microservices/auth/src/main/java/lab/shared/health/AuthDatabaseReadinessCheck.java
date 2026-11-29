package lab.shared.health;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.eclipse.microprofile.health.HealthCheck;
import org.eclipse.microprofile.health.HealthCheckResponse;
import org.eclipse.microprofile.health.Readiness;

@Readiness
@ApplicationScoped
public class AuthDatabaseReadinessCheck implements HealthCheck {
    @Inject DataSource dataSource;

    @Override
    public HealthCheckResponse call() {
        boolean available;
        try (var connection = dataSource.getConnection()) {
            available = connection.isValid(2);
        } catch (SQLException exception) {
            available = false;
        }
        return HealthCheckResponse.named("Microservices Auth database").status(available).build();
    }
}
