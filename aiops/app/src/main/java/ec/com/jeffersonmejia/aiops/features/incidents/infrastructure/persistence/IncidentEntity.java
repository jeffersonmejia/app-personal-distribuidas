package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentSeverity;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentSummary;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "ops_incidents", schema = "aiops")
public class IncidentEntity {

    @Id
    private UUID id;

    @Column(nullable = false, unique = true, length = 160)
    private String fingerprint;

    @Column(name = "correlation_id", nullable = false)
    private UUID correlationId;

    @Column(name = "service_id", nullable = false, length = 64)
    private String serviceId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private IncidentSeverity severity;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 32)
    private IncidentStatus status;

    @Column(nullable = false, length = 240)
    private String title;

    @Column(name = "probable_cause", length = 1000)
    private String probableCause;

    private Double confidence;

    @Column(name = "evidence_summary", nullable = false, length = 2000)
    private String evidenceSummary;

    @Column(name = "first_observed_at", nullable = false)
    private Instant firstObservedAt;

    @Column(name = "last_observed_at", nullable = false)
    private Instant lastObservedAt;

    @Column(name = "resolved_at")
    private Instant resolvedAt;

    protected IncidentEntity() {
    }

    static IncidentEntity detected(
            String fingerprint,
            UUID correlationId,
            String serviceId,
            IncidentSeverity severity,
            String title,
            String probableCause,
            Double confidence,
            String evidence,
            Instant observedAt) {
        var entity = new IncidentEntity();
        entity.id = UUID.randomUUID();
        entity.fingerprint = fingerprint;
        entity.correlationId = correlationId;
        entity.serviceId = serviceId;
        entity.severity = severity;
        entity.status = IncidentStatus.EN_DIAGNOSTICO;
        entity.title = title;
        entity.probableCause = probableCause;
        entity.confidence = confidence;
        entity.evidenceSummary = evidence;
        entity.firstObservedAt = observedAt;
        entity.lastObservedAt = observedAt;
        return entity;
    }

    void observe(
            IncidentSeverity nextSeverity,
            String evidence,
            String probableCause,
            Double confidence,
            Instant observedAt) {
        severity = nextSeverity;
        evidenceSummary = evidence;
        this.probableCause = probableCause;
        this.confidence = confidence;
        lastObservedAt = observedAt;
        if (status == IncidentStatus.RESUELTO || status == IncidentStatus.FALLIDO) {
            status = IncidentStatus.EN_DIAGNOSTICO;
            resolvedAt = null;
            fingerprint = fingerprint + "#" + id;
        }
    }

    void resolve(Instant resolvedAt) {
        status = IncidentStatus.RESUELTO;
        this.resolvedAt = resolvedAt;
        lastObservedAt = resolvedAt;
        fingerprint = fingerprint + "#" + id;
    }

    IncidentSummary toSummary() {
        return new IncidentSummary(
                id, correlationId, serviceId, severity, status, title, firstObservedAt, lastObservedAt);
    }

    UUID getId() { return id; }
    String getFingerprint() { return fingerprint; }
    UUID getCorrelationId() { return correlationId; }
    String getServiceId() { return serviceId; }
    IncidentSeverity getSeverity() { return severity; }
    IncidentStatus getStatus() { return status; }
    String getTitle() { return title; }
    String getProbableCause() { return probableCause; }
    Double getConfidence() { return confidence; }
    String getEvidenceSummary() { return evidenceSummary; }
    Instant getFirstObservedAt() { return firstObservedAt; }
    Instant getLastObservedAt() { return lastObservedAt; }
}
