package ec.com.jeffersonmejia.aiops;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class AIOpsApplication {

    public static void main(String[] args) {
        SpringApplication.run(AIOpsApplication.class, args);
    }
}
