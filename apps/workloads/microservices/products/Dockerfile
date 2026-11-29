FROM eclipse-temurin:25-jre-noble

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/app \
    && chown 10001:10001 /opt/app

WORKDIR /opt/app
COPY --chown=10001:10001 target/microservices-products-0.1.0-SNAPSHOT.jar app.jar

USER 10001:10001

EXPOSE 18082
HEALTHCHECK --interval=10s --timeout=3s --start-period=45s --retries=3 \
    CMD ["curl", "-fsS", "http://127.0.0.1:18082/actuator/health/readiness"]

ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-Dserver.address=0.0.0.0", "-jar", "/opt/app/app.jar"]
