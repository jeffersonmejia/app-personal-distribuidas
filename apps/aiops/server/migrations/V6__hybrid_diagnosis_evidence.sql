CREATE TABLE aiops.ops_diagnosis_evidence (
    id UUID PRIMARY KEY,
    incident_id UUID NOT NULL REFERENCES aiops.ops_incidents (id) ON DELETE CASCADE,
    window_start TIMESTAMP WITH TIME ZONE NOT NULL,
    window_end TIMESTAMP WITH TIME ZONE NOT NULL,
    model_sha256 TEXT,
    evidence JSONB NOT NULL,
    event_id UUID UNIQUE REFERENCES aiops.ops_incident_events (id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT ck_ops_diagnosis_window CHECK (window_end = window_start + INTERVAL '29 seconds'),
    CONSTRAINT ck_ops_diagnosis_model_sha256 CHECK (
        model_sha256 IS NULL OR model_sha256 ~ '^[0-9A-Fa-f]{64}$'
    ),
    CONSTRAINT ck_ops_diagnosis_evidence_object CHECK ((
        jsonb_typeof(evidence) = 'object'
        AND evidence ->> 'incidentId' = incident_id::TEXT
        AND evidence #>> '{outcome,decisionEligible}' = 'false'
        AND evidence #>> '{outcome,conclusion,kind}' IN (
            'probable_origin', 'ambiguous', 'unknown'
        )
        AND evidence #>> '{window,firstSampleUnixMs}' IS NOT DISTINCT FROM
            ((EXTRACT(EPOCH FROM window_start) * 1000)::BIGINT)::TEXT
        AND evidence #>> '{window,lastSampleUnixMs}' IS NOT DISTINCT FROM
            ((EXTRACT(EPOCH FROM window_end) * 1000)::BIGINT)::TEXT
        AND evidence #>> '{window,sampleCount}' = '30'
        AND evidence #>> '{window,sampleIntervalMs}' = '1000'
        AND model_sha256 IS NOT DISTINCT FROM
            (evidence #>> '{outcome,model,sha256}')
    ) IS TRUE),
    CONSTRAINT uq_ops_diagnosis_evidence_identity UNIQUE NULLS NOT DISTINCT (
        incident_id,
        window_start,
        window_end,
        model_sha256
    )
);

CREATE INDEX ix_ops_diagnosis_latest
    ON aiops.ops_diagnosis_evidence
       (incident_id, window_end DESC, created_at DESC, id DESC);
