package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.config;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class OrderTimeConfiguration {
    @Bean
    Clock orderClock() {
        return Clock.systemUTC();
    }
}
