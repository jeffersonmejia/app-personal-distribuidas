package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.config;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.ClientHttpRequestFactory;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

@Configuration
public class ProductsHttpClientConfiguration {
    @Bean
    ClientHttpRequestFactory productsRequestFactory(
            @Value("${lab.orders.products.connect-timeout:2s}") Duration connectTimeout,
            @Value("${lab.orders.products.read-timeout:3s}") Duration readTimeout) {
        var client = HttpClient.newBuilder().connectTimeout(connectTimeout).build();
        var requestFactory = new JdkClientHttpRequestFactory(client);
        requestFactory.setReadTimeout(readTimeout);
        return requestFactory;
    }

    @Bean
    RestClient productsRestClient(ClientHttpRequestFactory productsRequestFactory,
            @Value("${lab.orders.products.base-url:http://127.0.0.1:18082}") String baseUrl) {
        return RestClient.builder().baseUrl(baseUrl).requestFactory(productsRequestFactory).build();
    }
}
