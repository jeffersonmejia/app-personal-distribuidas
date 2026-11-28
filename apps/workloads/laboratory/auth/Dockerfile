FROM eclipse-temurin:25-jre-noble

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /opt/app \
    && chown 10001:10001 /opt/app

WORKDIR /opt/app
COPY --chown=10001:10001 target/quarkus-app/ ./

ENV LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1 \
    LAB_AUTH_QUARKUS_SERVER_PORT=18081

USER 10001:10001

EXPOSE 18081
HEALTHCHECK --interval=10s --timeout=3s --start-period=45s --retries=3 \
    CMD ["sh", "-c", "curl -fsS http://127.0.0.1:${LAB_AUTH_QUARKUS_SERVER_PORT}/actuator/health/readiness"]

ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75.0", "-jar", "/opt/app/quarkus-run.jar"]
