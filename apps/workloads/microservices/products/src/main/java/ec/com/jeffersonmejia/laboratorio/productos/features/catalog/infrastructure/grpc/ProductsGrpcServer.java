package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.grpc;

import ec.com.jeffersonmejia.laboratorio.contracts.products.v1.GetActiveProductRequest;
import ec.com.jeffersonmejia.laboratorio.contracts.products.v1.ProductCatalogGrpcServiceGrpc;
import ec.com.jeffersonmejia.laboratorio.contracts.products.v1.ProductReply;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services.ProductCatalogService;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services.ProductNotFoundException;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.faults.EvaluationFaultState;
import io.grpc.Context;
import io.grpc.Contexts;
import io.grpc.Metadata;
import io.grpc.Server;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import io.grpc.netty.shaded.io.grpc.netty.NettyServerBuilder;
import io.grpc.stub.StreamObserver;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(prefix = "lab.products.grpc", name = "enabled", havingValue = "true", matchIfMissing = true)
public class ProductsGrpcServer implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(ProductsGrpcServer.class);
    private static final Metadata.Key<String> AUTHORIZATION_KEY =
            Metadata.Key.of("authorization", Metadata.ASCII_STRING_MARSHALLER);

    private final String host;
    private final int port;
    private final ProductCatalogService catalog;
    private final JwtDecoder jwtDecoder;
    private final EvaluationFaultState faultState;
    private final long faultLatencyMs;
    private final MeterRegistry meters;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private Server server;

    public ProductsGrpcServer(
            @Value("${lab.products.grpc.address:127.0.0.1}") String host,
            @Value("${lab.products.grpc.port:19082}") int port,
            @Value("${lab.products.fault-injection.latency-ms:2000}") long faultLatencyMs,
            ProductCatalogService catalog,
            JwtDecoder jwtDecoder,
            EvaluationFaultState faultState,
            MeterRegistry meters) {
        this.host = host;
        this.port = port;
        this.faultLatencyMs = faultLatencyMs;
        this.catalog = catalog;
        this.jwtDecoder = jwtDecoder;
        this.faultState = faultState;
        this.meters = meters;
    }

    @Override
    public void start() {
        if (!running.compareAndSet(false, true)) {
            return;
        }
        try {
            server = NettyServerBuilder.forAddress(new InetSocketAddress(host, port))
                    .intercept(new JwtAuthInterceptor())
                    .addService(new CatalogGrpcImpl())
                    .build()
                    .start();
            log.info("Products gRPC server listening on {}:{}", host, server.getPort());
        } catch (IOException exception) {
            running.set(false);
            throw new IllegalStateException("Failed to start Products gRPC server on " + host + ":" + port, exception);
        }
    }

    @Override
    public void stop() {
        if (!running.compareAndSet(true, false)) {
            return;
        }
        if (server != null) {
            server.shutdown();
            try {
                if (!server.awaitTermination(5, TimeUnit.SECONDS)) {
                    server.shutdownNow();
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                server.shutdownNow();
            }
        }
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    private final class JwtAuthInterceptor implements ServerInterceptor {
        @Override
        public <ReqT, RespT> ServerCall.Listener<ReqT> interceptCall(
                ServerCall<ReqT, RespT> call, Metadata headers, ServerCallHandler<ReqT, RespT> next) {
            var header = headers.get(AUTHORIZATION_KEY);
            if (header == null || !header.startsWith("Bearer ")) {
                meters.counter("lab_products_grpc_requests_total", "status", "UNAUTHENTICATED").increment();
                call.close(Status.UNAUTHENTICATED.withDescription("Missing Bearer token"), new Metadata());
                return new ServerCall.Listener<>() { };
            }
            try {
                jwtDecoder.decode(header.substring("Bearer ".length()).trim());
            } catch (JwtException exception) {
                meters.counter("lab_products_grpc_requests_total", "status", "UNAUTHENTICATED").increment();
                call.close(Status.UNAUTHENTICATED.withDescription("Invalid Bearer token"), new Metadata());
                return new ServerCall.Listener<>() { };
            }
            return Contexts.interceptCall(Context.current(), call, headers, next);
        }
    }

    private final class CatalogGrpcImpl extends ProductCatalogGrpcServiceGrpc.ProductCatalogGrpcServiceImplBase {
        @Override
        public void getActiveProduct(GetActiveProductRequest request, StreamObserver<ProductReply> responseObserver) {
            var fault = faultState.current();
            if (fault.active()) {
                if (fault.mode() == EvaluationFaultState.Mode.HTTP_5XX) {
                    meters.counter("lab_products_grpc_requests_total", "status", "UNAVAILABLE").increment();
                    responseObserver.onError(Status.UNAVAILABLE.withDescription("Evaluation fault active").asRuntimeException());
                    return;
                }
                if (fault.mode() == EvaluationFaultState.Mode.LATENCY) {
                    try {
                        Thread.sleep(Math.max(0L, faultLatencyMs));
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
            try {
                var productId = UUID.fromString(request.getProductId());
                var product = catalog.getActive(productId);
                var reply = ProductReply.newBuilder()
                        .setId(product.id().toString())
                        .setSku(product.sku())
                        .setName(product.name())
                        .setUnitPrice(product.unitPrice().toPlainString())
                        .setCurrency(product.currency())
                        .build();
                meters.counter("lab_products_grpc_requests_total", "status", "OK").increment();
                responseObserver.onNext(reply);
                responseObserver.onCompleted();
            } catch (IllegalArgumentException exception) {
                meters.counter("lab_products_grpc_requests_total", "status", "INVALID_ARGUMENT").increment();
                responseObserver.onError(Status.INVALID_ARGUMENT.withDescription("Invalid product UUID").asRuntimeException());
            } catch (ProductNotFoundException exception) {
                meters.counter("lab_products_grpc_requests_total", "status", "NOT_FOUND").increment();
                responseObserver.onError(Status.NOT_FOUND.withDescription("Product not found").asRuntimeException());
            } catch (RuntimeException exception) {
                meters.counter("lab_products_grpc_requests_total", "status", "INTERNAL").increment();
                responseObserver.onError(Status.INTERNAL.withDescription("Unexpected error").asRuntimeException());
            }
        }
    }
}
