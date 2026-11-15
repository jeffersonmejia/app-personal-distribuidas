package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class AuthSecurityConfiguration {

    @Bean
    Clock applicationClock() {
        return Clock.systemUTC();
    }
}
