use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::features::observability::domain::{
    ObservationState, STALE_AFTER_MS, TelemetrySnapshot, telemetry_signals::DependencyFailureRatio,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuleCategory {
    Health,
    Diagnosis,
    RiskAssessment,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuleSeverity {
    Info,
    Warning,
    Critical,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuleRiskLevel {
    Low,
    Medium,
    High,
    Critical,
    Unknown,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuleAssessmentStatus {
    Available,
    Unknown,
    Degraded,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RuleObservationState {
    Up,
    Degraded,
    Down,
    Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleThresholds {
    pub http5xx_rate_threshold: f64,
    pub latency_p95_ms_threshold: f64,
    pub cpu_usage_threshold: f64,
    pub memory_usage_threshold: f64,
    pub stale_after_seconds: i32,
}

impl Default for RuleThresholds {
    fn default() -> Self {
        Self {
            http5xx_rate_threshold: 0.01,
            latency_p95_ms_threshold: 500.0,
            cpu_usage_threshold: 0.85,
            memory_usage_threshold: 0.85,
            stale_after_seconds: 15,
        }
    }
}

impl RuleThresholds {
    pub fn validate(&self) -> Result<(), RuleValidationError> {
        if !self.http5xx_rate_threshold.is_finite()
            || !(0.0..=1.0).contains(&self.http5xx_rate_threshold)
        {
            return Err(RuleValidationError::InvalidThresholds(
                "http5xxRateThreshold debe estar entre 0 y 1",
            ));
        }
        if !self.latency_p95_ms_threshold.is_finite() || self.latency_p95_ms_threshold <= 0.0 {
            return Err(RuleValidationError::InvalidThresholds(
                "latencyP95MsThreshold debe ser mayor que 0",
            ));
        }
        if !self.cpu_usage_threshold.is_finite() || !(0.0..=1.0).contains(&self.cpu_usage_threshold)
        {
            return Err(RuleValidationError::InvalidThresholds(
                "cpuUsageThreshold debe estar entre 0 y 1",
            ));
        }
        if !self.memory_usage_threshold.is_finite()
            || !(0.0..=1.0).contains(&self.memory_usage_threshold)
        {
            return Err(RuleValidationError::InvalidThresholds(
                "memoryUsageThreshold debe estar entre 0 y 1",
            ));
        }
        if !(1..=300).contains(&self.stale_after_seconds) {
            return Err(RuleValidationError::InvalidThresholds(
                "staleAfterSeconds debe estar entre 1 y 300",
            ));
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleDefinition {
    pub id: String,
    pub name: String,
    pub category: RuleCategory,
    pub description: String,
    pub severity: RuleSeverity,
    pub enabled: bool,
    pub condition_summary: String,
    pub eligible_for_decision: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RuleCatalog {
    pub items: Vec<RuleDefinition>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MatchedRuleResult {
    pub rule_id: String,
    pub rule_name: String,
    pub category: RuleCategory,
    pub severity: RuleSeverity,
    pub triggered: bool,
    pub reason: String,
    pub observed_value: Option<f64>,
    pub threshold: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleAssessmentResponse {
    pub status: RuleAssessmentStatus,
    pub risk_level: RuleRiskLevel,
    pub risk_score: Option<f64>,
    pub horizon_seconds: u16,
    pub eligible_for_decision: bool,
    pub observed_at: Option<String>,
    pub summary: String,
    pub matched_rules: Vec<MatchedRuleResult>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleEvaluationRequest {
    #[serde(default)]
    pub application_id: Option<Uuid>,
    pub service_id: String,
    #[serde(default)]
    pub service_up: Option<bool>,
    #[serde(default)]
    pub requests_per_second: Option<f64>,
    #[serde(default)]
    pub http5xx_rate: Option<f64>,
    #[serde(default)]
    pub http_p95_milliseconds: Option<f64>,
    #[serde(default)]
    pub cpu_usage_ratio: Option<f64>,
    #[serde(default)]
    pub memory_usage_ratio: Option<f64>,
    #[serde(default)]
    pub dependency_failure_ratio: Option<f64>,
    #[serde(default)]
    pub upstream_down_services: Vec<String>,
    #[serde(default)]
    pub sample_age_seconds: Option<i64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RuleEvaluationResult {
    pub service_id: String,
    pub state: RuleObservationState,
    pub severity: RuleSeverity,
    pub risk_level: RuleRiskLevel,
    pub risk_score: Option<f64>,
    pub probable_cause_code: String,
    pub probable_cause: String,
    pub recommended_action: String,
    pub evaluated_at: String,
    pub thresholds_used: RuleThresholds,
    pub matched_rules: Vec<MatchedRuleResult>,
}

#[derive(Clone, Debug, Error, Eq, PartialEq)]
pub enum RuleValidationError {
    #[error("serviceId debe tener entre 1 y 128 caracteres")]
    InvalidServiceId,
    #[error("valor numérico fuera de rango para {0}")]
    InvalidMetric(&'static str),
    #[error("upstreamDownServices contiene un identificador inválido")]
    InvalidUpstreamService,
    #[error("sampleAgeSeconds debe ser mayor o igual a cero")]
    InvalidSampleAge,
    #[error("umbrales de regla inválidos: {0}")]
    InvalidThresholds(&'static str),
}

impl RuleEvaluationRequest {
    pub fn validate(&self) -> Result<(), RuleValidationError> {
        let trimmed_service = self.service_id.trim();
        if trimmed_service.is_empty() || self.service_id.len() > 128 {
            return Err(RuleValidationError::InvalidServiceId);
        }
        if let Some(rps) = self.requests_per_second
            && (!rps.is_finite() || rps < 0.0)
        {
            return Err(RuleValidationError::InvalidMetric("requestsPerSecond"));
        }
        if let Some(rate) = self.http5xx_rate
            && (!rate.is_finite() || !(0.0..=1.0).contains(&rate))
        {
            return Err(RuleValidationError::InvalidMetric("http5xxRate"));
        }
        if let Some(latency) = self.http_p95_milliseconds
            && (!latency.is_finite() || latency < 0.0)
        {
            return Err(RuleValidationError::InvalidMetric("httpP95Milliseconds"));
        }
        if let Some(cpu) = self.cpu_usage_ratio
            && (!cpu.is_finite() || !(0.0..=1.0).contains(&cpu))
        {
            return Err(RuleValidationError::InvalidMetric("cpuUsageRatio"));
        }
        if let Some(memory) = self.memory_usage_ratio
            && (!memory.is_finite() || !(0.0..=1.0).contains(&memory))
        {
            return Err(RuleValidationError::InvalidMetric("memoryUsageRatio"));
        }
        if let Some(dep) = self.dependency_failure_ratio
            && (!dep.is_finite() || !(0.0..=1.0).contains(&dep))
        {
            return Err(RuleValidationError::InvalidMetric("dependencyFailureRatio"));
        }
        if self
            .upstream_down_services
            .iter()
            .any(|service| service.trim().is_empty() || service.len() > 128)
        {
            return Err(RuleValidationError::InvalidUpstreamService);
        }
        if let Some(age) = self.sample_age_seconds
            && age < 0
        {
            return Err(RuleValidationError::InvalidSampleAge);
        }
        Ok(())
    }
}

pub fn default_rule_catalog() -> RuleCatalog {
    RuleCatalog {
        items: vec![
            RuleDefinition {
                id: "rule-telemetry-stale".to_owned(),
                name: "Telemetría obsoleta o ausente".to_owned(),
                category: RuleCategory::Health,
                description: "Marca el estado como UNKNOWN cuando falta el estado del servicio, la muestra supera staleAfterSeconds o faltan métricas HTTP esenciales.".to_owned(),
                severity: RuleSeverity::Warning,
                enabled: true,
                condition_summary: "serviceUp == null || sampleAgeSeconds > staleAfterSeconds".to_owned(),
                eligible_for_decision: false,
            },
            RuleDefinition {
                id: "rule-service-down".to_owned(),
                name: "Servicio caído".to_owned(),
                category: RuleCategory::Health,
                description: "Detecta indisponibilidad inmediata cuando el objetivo reporta serviceUp == false.".to_owned(),
                severity: RuleSeverity::Critical,
                enabled: true,
                condition_summary: "serviceUp == false".to_owned(),
                eligible_for_decision: false,
            },
            RuleDefinition {
                id: "rule-dependency-cascade".to_owned(),
                name: "Fallo en cascada de dependencia".to_owned(),
                category: RuleCategory::Diagnosis,
                description: "Correlaciona servicios upstream caídos o una tasa de error de dependencia >= 50%.".to_owned(),
                severity: RuleSeverity::Critical,
                enabled: true,
                condition_summary: "upstreamDownServices.length > 0 || dependencyFailureRatio >= 0.50".to_owned(),
                eligible_for_decision: false,
            },
            RuleDefinition {
                id: "rule-http-5xx-spike".to_owned(),
                name: "Pico de errores HTTP 5xx".to_owned(),
                category: RuleCategory::Health,
                description: "Detecta degradación por errores de servidor cuando http5xxRate alcanza el umbral configurado.".to_owned(),
                severity: RuleSeverity::Warning,
                enabled: true,
                condition_summary: "http5xxRate >= http5xxRateThreshold".to_owned(),
                eligible_for_decision: false,
            },
            RuleDefinition {
                id: "rule-latency-p95-high".to_owned(),
                name: "Latencia HTTP p95 elevada".to_owned(),
                category: RuleCategory::Health,
                description: "Detecta degradación de tiempo de respuesta cuando la latencia p95 supera el umbral configurado.".to_owned(),
                severity: RuleSeverity::Warning,
                enabled: true,
                condition_summary: "httpP95Milliseconds > latencyP95MsThreshold".to_owned(),
                eligible_for_decision: false,
            },
            RuleDefinition {
                id: "rule-resource-saturation".to_owned(),
                name: "Saturación de recursos CPU o memoria".to_owned(),
                category: RuleCategory::RiskAssessment,
                description: "Evalúa presión de infraestructura cuando CPU o memoria alcanzan los umbrales de saturación.".to_owned(),
                severity: RuleSeverity::Warning,
                enabled: true,
                condition_summary: "cpuUsageRatio >= cpuUsageThreshold || memoryUsageRatio >= memoryUsageThreshold".to_owned(),
                eligible_for_decision: false,
            },
        ],
    }
}

pub fn evaluate_rules(
    request: &RuleEvaluationRequest,
    thresholds: &RuleThresholds,
    evaluated_at: DateTime<Utc>,
) -> Result<RuleEvaluationResult, RuleValidationError> {
    request.validate()?;
    thresholds.validate()?;

    let age_seconds = request.sample_age_seconds.unwrap_or(0);
    let stale_limit = i64::from(thresholds.stale_after_seconds);
    let missing_or_stale = request.service_up.is_none() || age_seconds > stale_limit;
    let service_up = request.service_up;

    let mut matched_rules = Vec::with_capacity(6);
    let evaluated_at_str = evaluated_at.to_rfc3339_opts(SecondsFormat::AutoSi, true);

    if missing_or_stale {
        let reason = if request.service_up.is_none() {
            "serviceUp es nulo; no se asume disponibilidad sin muestra válida.".to_owned()
        } else {
            format!(
                "La muestra tiene {age_seconds}s de antigüedad y supera el límite de {stale_limit}s."
            )
        };
        matched_rules.push(MatchedRuleResult {
            rule_id: "rule-telemetry-stale".to_owned(),
            rule_name: "Telemetría obsoleta o ausente".to_owned(),
            category: RuleCategory::Health,
            severity: RuleSeverity::Warning,
            triggered: true,
            reason,
            observed_value: Some(age_seconds as f64),
            threshold: Some(f64::from(thresholds.stale_after_seconds)),
        });
        for (rule_id, rule_name, category, severity, threshold) in [
            (
                "rule-service-down",
                "Servicio caído",
                RuleCategory::Health,
                RuleSeverity::Critical,
                None,
            ),
            (
                "rule-dependency-cascade",
                "Fallo en cascada de dependencia",
                RuleCategory::Diagnosis,
                RuleSeverity::Critical,
                Some(0.5),
            ),
            (
                "rule-http-5xx-spike",
                "Pico de errores HTTP 5xx",
                RuleCategory::Health,
                RuleSeverity::Warning,
                Some(thresholds.http5xx_rate_threshold),
            ),
            (
                "rule-latency-p95-high",
                "Latencia HTTP p95 elevada",
                RuleCategory::Health,
                RuleSeverity::Warning,
                Some(thresholds.latency_p95_ms_threshold),
            ),
            (
                "rule-resource-saturation",
                "Saturación de recursos CPU o memoria",
                RuleCategory::RiskAssessment,
                RuleSeverity::Warning,
                Some(
                    thresholds
                        .cpu_usage_threshold
                        .min(thresholds.memory_usage_threshold),
                ),
            ),
        ] {
            matched_rules.push(MatchedRuleResult {
                rule_id: rule_id.to_owned(),
                rule_name: rule_name.to_owned(),
                category,
                severity,
                triggered: false,
                reason: "No evaluada por telemetría obsoleta o ausente.".to_owned(),
                observed_value: None,
                threshold,
            });
        }

        return Ok(RuleEvaluationResult {
            service_id: request.service_id.trim().to_owned(),
            state: RuleObservationState::Unknown,
            severity: RuleSeverity::Warning,
            risk_level: RuleRiskLevel::Unknown,
            risk_score: None,
            probable_cause_code: "STALE_OR_MISSING_TELEMETRY".to_owned(),
            probable_cause: "No hay telemetría fresca o estado de disponibilidad válido para determinar la salud del servicio.".to_owned(),
            recommended_action: "Verificar el scrape de Prometheus y el endpoint /actuator/health del servicio antes de tomar acciones.".to_owned(),
            evaluated_at: evaluated_at_str,
            thresholds_used: thresholds.clone(),
            matched_rules,
        });
    }

    let is_up = service_up.expect("checked Some above");
    let down_triggered = !is_up;
    let dep_triggered = !request.upstream_down_services.is_empty()
        || request
            .dependency_failure_ratio
            .is_some_and(|ratio| ratio >= 0.5);
    let err_triggered = request
        .http5xx_rate
        .is_some_and(|rate| rate >= thresholds.http5xx_rate_threshold);
    let latency_triggered = request
        .http_p95_milliseconds
        .is_some_and(|latency| latency > thresholds.latency_p95_ms_threshold);
    let cpu_triggered = request
        .cpu_usage_ratio
        .is_some_and(|cpu| cpu >= thresholds.cpu_usage_threshold);
    let mem_triggered = request
        .memory_usage_ratio
        .is_some_and(|mem| mem >= thresholds.memory_usage_threshold);
    let resource_triggered = cpu_triggered || mem_triggered;
    let any_fault_triggered =
        down_triggered || dep_triggered || err_triggered || latency_triggered || resource_triggered;
    let incomplete_http_telemetry =
        is_up && (request.http5xx_rate.is_none() || request.http_p95_milliseconds.is_none());
    let stale_rule_triggered = !any_fault_triggered && incomplete_http_telemetry;

    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-telemetry-stale".to_owned(),
        rule_name: "Telemetría obsoleta o ausente".to_owned(),
        category: RuleCategory::Health,
        severity: RuleSeverity::Warning,
        triggered: stale_rule_triggered,
        reason: if stale_rule_triggered {
            "Falta http5xxRate o httpP95Milliseconds para confirmar estado UP.".to_owned()
        } else {
            format!("Muestra fresca ({age_seconds}s <= {stale_limit}s).")
        },
        observed_value: Some(age_seconds as f64),
        threshold: Some(f64::from(thresholds.stale_after_seconds)),
    });

    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-service-down".to_owned(),
        rule_name: "Servicio caído".to_owned(),
        category: RuleCategory::Health,
        severity: RuleSeverity::Critical,
        triggered: down_triggered,
        reason: if down_triggered {
            "El servicio reporta serviceUp == false.".to_owned()
        } else {
            "El servicio reporta serviceUp == true.".to_owned()
        },
        observed_value: Some(if is_up { 1.0 } else { 0.0 }),
        threshold: Some(1.0),
    });

    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-dependency-cascade".to_owned(),
        rule_name: "Fallo en cascada de dependencia".to_owned(),
        category: RuleCategory::Diagnosis,
        severity: RuleSeverity::Critical,
        triggered: dep_triggered,
        reason: if !request.upstream_down_services.is_empty() {
            format!(
                "Dependencias upstream caídas: {}.",
                request.upstream_down_services.join(", ")
            )
        } else if let Some(ratio) = request.dependency_failure_ratio {
            if dep_triggered {
                format!("Tasa de fallo de dependencia ({ratio:.2}) >= 0.50.")
            } else {
                format!("Tasa de fallo de dependencia ({ratio:.2}) dentro del rango normal.")
            }
        } else {
            "Sin fallos upstream reportados.".to_owned()
        },
        observed_value: request
            .dependency_failure_ratio
            .or_else(|| (!request.upstream_down_services.is_empty()).then_some(1.0)),
        threshold: Some(0.5),
    });

    let err_severity = if request.http5xx_rate.is_some_and(|rate| rate >= 0.10) {
        RuleSeverity::Critical
    } else {
        RuleSeverity::Warning
    };
    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-http-5xx-spike".to_owned(),
        rule_name: "Pico de errores HTTP 5xx".to_owned(),
        category: RuleCategory::Health,
        severity: err_severity,
        triggered: err_triggered,
        reason: match request.http5xx_rate {
            Some(rate) if err_triggered => format!(
                "Tasa HTTP 5xx ({rate:.4}) >= umbral ({:.4}).",
                thresholds.http5xx_rate_threshold
            ),
            Some(rate) => format!(
                "Tasa HTTP 5xx ({rate:.4}) por debajo del umbral ({:.4}).",
                thresholds.http5xx_rate_threshold
            ),
            None => "Tasa HTTP 5xx no disponible.".to_owned(),
        },
        observed_value: request.http5xx_rate,
        threshold: Some(thresholds.http5xx_rate_threshold),
    });

    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-latency-p95-high".to_owned(),
        rule_name: "Latencia HTTP p95 elevada".to_owned(),
        category: RuleCategory::Health,
        severity: RuleSeverity::Warning,
        triggered: latency_triggered,
        reason: match request.http_p95_milliseconds {
            Some(lat) if latency_triggered => format!(
                "Latencia p95 ({lat:.1} ms) > umbral ({:.1} ms).",
                thresholds.latency_p95_ms_threshold
            ),
            Some(lat) => format!(
                "Latencia p95 ({lat:.1} ms) dentro del umbral ({:.1} ms).",
                thresholds.latency_p95_ms_threshold
            ),
            None => "Latencia HTTP p95 no disponible.".to_owned(),
        },
        observed_value: request.http_p95_milliseconds,
        threshold: Some(thresholds.latency_p95_ms_threshold),
    });

    let resource_observed = match (request.cpu_usage_ratio, request.memory_usage_ratio) {
        (Some(c), Some(m)) => Some(c.max(m)),
        (Some(c), None) => Some(c),
        (None, Some(m)) => Some(m),
        (None, None) => None,
    };
    let resource_threshold = if cpu_triggered && !mem_triggered {
        thresholds.cpu_usage_threshold
    } else if mem_triggered && !cpu_triggered {
        thresholds.memory_usage_threshold
    } else {
        thresholds
            .cpu_usage_threshold
            .min(thresholds.memory_usage_threshold)
    };
    matched_rules.push(MatchedRuleResult {
        rule_id: "rule-resource-saturation".to_owned(),
        rule_name: "Saturación de recursos CPU o memoria".to_owned(),
        category: RuleCategory::RiskAssessment,
        severity: RuleSeverity::Warning,
        triggered: resource_triggered,
        reason: if resource_triggered {
            format!(
                "Saturación detectada (CPU: {}, Memoria: {}).",
                request
                    .cpu_usage_ratio
                    .map_or_else(|| "N/D".to_owned(), |v| format!("{v:.2}")),
                request
                    .memory_usage_ratio
                    .map_or_else(|| "N/D".to_owned(), |v| format!("{v:.2}"))
            )
        } else {
            "Uso de CPU y memoria dentro de los límites configurados.".to_owned()
        },
        observed_value: resource_observed,
        threshold: Some(resource_threshold),
    });

    if down_triggered {
        return Ok(RuleEvaluationResult {
            service_id: request.service_id.trim().to_owned(),
            state: RuleObservationState::Down,
            severity: RuleSeverity::Critical,
            risk_level: RuleRiskLevel::Critical,
            risk_score: Some(1.0),
            probable_cause_code: "CONTAINER_DOWN".to_owned(),
            probable_cause: "El servicio o contenedor objetivo no responde al sondeo de disponibilidad.".to_owned(),
            recommended_action: "Inspeccionar el estado del contenedor, registros recientes y aprobar reinicio controlado si procede.".to_owned(),
            evaluated_at: evaluated_at_str,
            thresholds_used: thresholds.clone(),
            matched_rules,
        });
    }

    if dep_triggered || err_triggered || latency_triggered || resource_triggered {
        let mut breaches = Vec::new();
        if dep_triggered {
            let dep_breach = if !request.upstream_down_services.is_empty() {
                1.0
            } else {
                let ratio = request.dependency_failure_ratio.unwrap_or(0.5);
                ((ratio - 0.5) / 0.5).max(0.65).clamp(0.0, 1.0)
            };
            breaches.push(dep_breach);
        }
        if err_triggered {
            let rate = request.http5xx_rate.unwrap_or(0.0);
            let breach = if thresholds.http5xx_rate_threshold < 1.0 {
                ((rate - thresholds.http5xx_rate_threshold)
                    / (1.0 - thresholds.http5xx_rate_threshold))
                    .clamp(0.0, 1.0)
            } else {
                1.0
            };
            breaches.push(breach);
        }
        if latency_triggered {
            let lat = request.http_p95_milliseconds.unwrap_or(0.0);
            let breach = ((lat - thresholds.latency_p95_ms_threshold)
                / thresholds.latency_p95_ms_threshold)
                .clamp(0.0, 1.0);
            breaches.push(breach);
        }
        if cpu_triggered {
            let cpu = request.cpu_usage_ratio.unwrap_or(0.0);
            let breach = if thresholds.cpu_usage_threshold < 1.0 {
                ((cpu - thresholds.cpu_usage_threshold) / (1.0 - thresholds.cpu_usage_threshold))
                    .clamp(0.0, 1.0)
            } else {
                1.0
            };
            breaches.push(breach);
        }
        if mem_triggered {
            let mem = request.memory_usage_ratio.unwrap_or(0.0);
            let breach = if thresholds.memory_usage_threshold < 1.0 {
                ((mem - thresholds.memory_usage_threshold)
                    / (1.0 - thresholds.memory_usage_threshold))
                    .clamp(0.0, 1.0)
            } else {
                1.0
            };
            breaches.push(breach);
        }
        let max_breach = breaches.into_iter().fold(0.0_f64, f64::max).clamp(0.0, 1.0);
        let risk_score = round4((0.50 + 0.39 * max_breach).clamp(0.50, 0.89));
        let risk_level = if risk_score >= 0.75 {
            RuleRiskLevel::High
        } else {
            RuleRiskLevel::Medium
        };
        let severity = if dep_triggered || err_severity == RuleSeverity::Critical {
            RuleSeverity::Critical
        } else {
            RuleSeverity::Warning
        };
        let (probable_cause_code, probable_cause, recommended_action) = if dep_triggered {
            (
                "DEPENDENCY_UNAVAILABLE",
                "Una o más dependencias upstream presentan caída o elevada tasa de fallos.",
                "Priorizar diagnóstico y recuperación de la dependencia upstream afectada antes de reiniciar este servicio.",
            )
        } else if err_triggered {
            (
                "HTTP_5XX_SPIKE",
                "El servicio está respondiendo con errores HTTP 5xx por encima del umbral configurado.",
                "Revisar registros de aplicación, excepciones recientes y estado de conexiones a base de datos.",
            )
        } else if latency_triggered {
            (
                "ELEVATED_LATENCY",
                "La latencia HTTP p95 supera el umbral configurado para operación nominal.",
                "Analizar cuellos de botella en consultas, pool de conexiones y tiempos de respuesta de dependencias.",
            )
        } else {
            (
                "RESOURCE_SATURATION",
                "El consumo de CPU o memoria alcanzó el umbral de saturación configurado.",
                "Verificar presión de memoria/CPU, posibles fugas de recursos y evaluar escalado o reinicio controlado.",
            )
        };

        return Ok(RuleEvaluationResult {
            service_id: request.service_id.trim().to_owned(),
            state: RuleObservationState::Degraded,
            severity,
            risk_level,
            risk_score: Some(risk_score),
            probable_cause_code: probable_cause_code.to_owned(),
            probable_cause: probable_cause.to_owned(),
            recommended_action: recommended_action.to_owned(),
            evaluated_at: evaluated_at_str,
            thresholds_used: thresholds.clone(),
            matched_rules,
        });
    }

    if incomplete_http_telemetry {
        return Ok(RuleEvaluationResult {
            service_id: request.service_id.trim().to_owned(),
            state: RuleObservationState::Unknown,
            severity: RuleSeverity::Warning,
            risk_level: RuleRiskLevel::Unknown,
            risk_score: None,
            probable_cause_code: "STALE_OR_MISSING_TELEMETRY".to_owned(),
            probable_cause: "El servicio responde pero faltan métricas HTTP 5xx o latencia p95 para confirmar salud completa.".to_owned(),
            recommended_action: "Verificar la exportación de métricas HTTP hacia Prometheus.".to_owned(),
            evaluated_at: evaluated_at_str,
            thresholds_used: thresholds.clone(),
            matched_rules,
        });
    }

    let mut pressures = Vec::new();
    if let Some(rate) = request.http5xx_rate
        && thresholds.http5xx_rate_threshold > 0.0
    {
        pressures.push((rate / thresholds.http5xx_rate_threshold).clamp(0.0, 1.0));
    }
    if let Some(lat) = request.http_p95_milliseconds {
        pressures.push((lat / thresholds.latency_p95_ms_threshold).clamp(0.0, 1.0));
    }
    if let Some(cpu) = request.cpu_usage_ratio
        && thresholds.cpu_usage_threshold > 0.0
    {
        pressures.push((cpu / thresholds.cpu_usage_threshold).clamp(0.0, 1.0));
    }
    if let Some(mem) = request.memory_usage_ratio
        && thresholds.memory_usage_threshold > 0.0
    {
        pressures.push((mem / thresholds.memory_usage_threshold).clamp(0.0, 1.0));
    }
    if let Some(dep) = request.dependency_failure_ratio {
        pressures.push((dep / 0.5).clamp(0.0, 1.0));
    }
    let max_pressure = pressures
        .into_iter()
        .fold(0.0_f64, f64::max)
        .clamp(0.0, 1.0);
    let risk_score = round4((0.49 * max_pressure).clamp(0.0, 0.49));

    Ok(RuleEvaluationResult {
        service_id: request.service_id.trim().to_owned(),
        state: RuleObservationState::Up,
        severity: RuleSeverity::Info,
        risk_level: RuleRiskLevel::Low,
        risk_score: Some(risk_score),
        probable_cause_code: "HEALTHY".to_owned(),
        probable_cause:
            "Todas las métricas observadas están dentro de los umbrales deterministas configurados."
                .to_owned(),
        recommended_action: "Sin acción requerida; continuar supervisión periódica.".to_owned(),
        evaluated_at: evaluated_at_str,
        thresholds_used: thresholds.clone(),
        matched_rules,
    })
}

pub fn assess_snapshot(
    snapshot: Option<&TelemetrySnapshot>,
    dependencies: &[DependencyFailureRatio],
    thresholds: &RuleThresholds,
    now_unix_ms: i64,
) -> RuleAssessmentResponse {
    let observed_at = snapshot
        .and_then(|s| s.overview.observed_at_unix_ms)
        .and_then(DateTime::<Utc>::from_timestamp_millis)
        .map(|dt| dt.to_rfc3339_opts(SecondsFormat::AutoSi, true));

    let Some(snapshot) = snapshot else {
        return RuleAssessmentResponse {
            status: RuleAssessmentStatus::Unknown,
            risk_level: RuleRiskLevel::Unknown,
            risk_score: None,
            horizon_seconds: 60,
            eligible_for_decision: false,
            observed_at: None,
            summary: "Sin instantánea de telemetría disponible para evaluar reglas.".to_owned(),
            matched_rules: Vec::new(),
        };
    };

    let now_dt = DateTime::<Utc>::from_timestamp_millis(now_unix_ms).unwrap_or_else(Utc::now);
    let mut evaluated = Vec::new();
    for node in snapshot
        .topology
        .nodes
        .iter()
        .filter(|node| !node.is_database())
    {
        let age_seconds = node
            .observed_at_unix_ms
            .map(|at| now_unix_ms.saturating_sub(at).max(0) / 1_000);
        let service_up = match node.state {
            ObservationState::Down => Some(false),
            ObservationState::Up | ObservationState::Degraded => Some(true),
            ObservationState::Unknown => None,
        };
        if service_up.is_none()
            || node
                .observed_at_unix_ms
                .is_none_or(|at| now_unix_ms.saturating_sub(at) > STALE_AFTER_MS)
        {
            continue;
        }
        let dep_ratio = dependencies
            .iter()
            .filter(|d| d.application == node.id)
            .map(|d| d.failure_ratio)
            .reduce(f64::max);
        let upstream_down: Vec<String> = snapshot
            .topology
            .edges
            .iter()
            .filter(|edge| edge.relation == "CALLS" && edge.source == node.id)
            .filter_map(|edge| {
                snapshot
                    .topology
                    .nodes
                    .iter()
                    .find(|target| {
                        target.id == edge.target && target.state == ObservationState::Down
                    })
                    .map(|target| target.id.clone())
            })
            .collect();
        let req = RuleEvaluationRequest {
            application_id: None,
            service_id: node.id.clone(),
            service_up,
            requests_per_second: node.requests_per_second,
            http5xx_rate: node.http5xx_rate,
            http_p95_milliseconds: node.http_p95_milliseconds,
            cpu_usage_ratio: node.process_cpu_usage_ratio,
            memory_usage_ratio: node.system_memory_usage_ratio,
            dependency_failure_ratio: dep_ratio,
            upstream_down_services: upstream_down,
            sample_age_seconds: age_seconds,
        };
        if let Ok(result) = evaluate_rules(&req, thresholds, now_dt) {
            evaluated.push(result);
        }
    }

    if evaluated.is_empty() {
        return RuleAssessmentResponse {
            status: RuleAssessmentStatus::Unknown,
            risk_level: RuleRiskLevel::Unknown,
            risk_score: None,
            horizon_seconds: 60,
            eligible_for_decision: false,
            observed_at,
            summary: "No hay muestras frescas de servicios supervisados para evaluar el riesgo."
                .to_owned(),
            matched_rules: Vec::new(),
        };
    }

    let worst = evaluated
        .iter()
        .max_by(|a, b| {
            a.risk_score
                .unwrap_or(-1.0)
                .total_cmp(&b.risk_score.unwrap_or(-1.0))
                .then_with(|| a.severity.cmp(&b.severity))
        })
        .expect("non-empty evaluated results");

    let status = if evaluated.iter().any(|r| {
        matches!(
            r.state,
            RuleObservationState::Down | RuleObservationState::Degraded
        )
    }) {
        RuleAssessmentStatus::Degraded
    } else if evaluated
        .iter()
        .all(|r| r.state == RuleObservationState::Up)
    {
        RuleAssessmentStatus::Available
    } else {
        RuleAssessmentStatus::Unknown
    };

    let summary = format!(
        "Evaluación determinista sobre {} servicios: peor estado {:?} en {} ({}).",
        evaluated.len(),
        worst.state,
        worst.service_id,
        worst.probable_cause_code
    );

    RuleAssessmentResponse {
        status,
        risk_level: worst.risk_level,
        risk_score: worst.risk_score,
        horizon_seconds: 60,
        eligible_for_decision: false,
        observed_at,
        summary,
        matched_rules: worst.matched_rules.clone(),
    }
}

fn round4(value: f64) -> f64 {
    (value * 10_000.0).round() / 10_000.0
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::{
        RuleEvaluationRequest, RuleObservationState, RuleRiskLevel, RuleSeverity, RuleThresholds,
        RuleValidationError, default_rule_catalog, evaluate_rules,
    };

    fn base_request() -> RuleEvaluationRequest {
        RuleEvaluationRequest {
            application_id: None,
            service_id: "microservices-orders".to_owned(),
            service_up: Some(true),
            requests_per_second: Some(12.0),
            http5xx_rate: Some(0.0),
            http_p95_milliseconds: Some(45.0),
            cpu_usage_ratio: Some(0.25),
            memory_usage_ratio: Some(0.40),
            dependency_failure_ratio: Some(0.0),
            upstream_down_services: Vec::new(),
            sample_age_seconds: None,
        }
    }

    #[test]
    fn catalog_contains_all_six_deterministic_rules_and_is_not_decision_eligible() {
        let catalog = default_rule_catalog();
        assert_eq!(catalog.items.len(), 6);
        assert!(
            catalog
                .items
                .iter()
                .all(|item| item.enabled && !item.eligible_for_decision)
        );
    }

    #[test]
    fn healthy_sample_with_omitted_age_defaults_to_fresh_and_up() {
        let result =
            evaluate_rules(&base_request(), &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result.state, RuleObservationState::Up);
        assert_eq!(result.severity, RuleSeverity::Info);
        assert_eq!(result.risk_level, RuleRiskLevel::Low);
        assert_eq!(result.probable_cause_code, "HEALTHY");
        assert!(result.risk_score.is_some_and(|s| (0.0..=0.49).contains(&s)));
        assert!(result.matched_rules.iter().all(|r| !r.triggered));
    }

    #[test]
    fn incomplete_telemetry_when_up_without_5xx_or_p95_returns_unknown() {
        let mut req = base_request();
        req.http5xx_rate = None;
        let result = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result.state, RuleObservationState::Unknown);
        assert_eq!(result.risk_level, RuleRiskLevel::Unknown);
        assert_eq!(result.risk_score, None);
        assert_eq!(result.probable_cause_code, "STALE_OR_MISSING_TELEMETRY");

        let mut req2 = base_request();
        req2.http_p95_milliseconds = None;
        let result2 = evaluate_rules(&req2, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result2.state, RuleObservationState::Unknown);
        assert_eq!(result2.risk_score, None);
    }

    #[test]
    fn stale_sample_or_null_service_up_triggers_stale_rule_even_if_down() {
        let mut req = base_request();
        req.sample_age_seconds = Some(20);
        req.service_up = Some(false);
        let result = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result.state, RuleObservationState::Unknown);
        assert_eq!(result.risk_level, RuleRiskLevel::Unknown);
        assert_eq!(result.risk_score, None);
        assert_eq!(result.probable_cause_code, "STALE_OR_MISSING_TELEMETRY");

        req.sample_age_seconds = Some(0);
        req.service_up = None;
        let result_null = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result_null.state, RuleObservationState::Unknown);
        assert_eq!(
            result_null.probable_cause_code,
            "STALE_OR_MISSING_TELEMETRY"
        );
    }

    #[test]
    fn service_down_takes_precedence_over_dependency_cascade() {
        let mut req = base_request();
        req.service_up = Some(false);
        req.upstream_down_services = vec!["microservices-products".to_owned()];
        req.http5xx_rate = Some(0.5);
        let result = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(result.state, RuleObservationState::Down);
        assert_eq!(result.severity, RuleSeverity::Critical);
        assert_eq!(result.risk_level, RuleRiskLevel::Critical);
        assert_eq!(result.risk_score, Some(1.0));
        assert_eq!(result.probable_cause_code, "CONTAINER_DOWN");
        assert!(
            result
                .matched_rules
                .iter()
                .any(|r| r.rule_id == "rule-dependency-cascade" && r.triggered)
        );
    }

    #[test]
    fn precedence_orders_dependency_then_5xx_then_latency_then_resource() {
        let mut req = base_request();
        req.upstream_down_services = vec!["microservices-products".to_owned()];
        req.http5xx_rate = Some(0.15);
        req.http_p95_milliseconds = Some(1200.0);
        req.cpu_usage_ratio = Some(0.95);
        let dep = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(dep.state, RuleObservationState::Degraded);
        assert_eq!(dep.severity, RuleSeverity::Critical);
        assert_eq!(dep.risk_level, RuleRiskLevel::High);
        assert_eq!(dep.probable_cause_code, "DEPENDENCY_UNAVAILABLE");

        req.upstream_down_services.clear();
        let err = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(err.probable_cause_code, "HTTP_5XX_SPIKE");
        assert_eq!(err.severity, RuleSeverity::Critical);

        req.http5xx_rate = Some(0.0);
        let lat = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(lat.probable_cause_code, "ELEVATED_LATENCY");
        assert_eq!(lat.severity, RuleSeverity::Warning);

        req.http_p95_milliseconds = Some(100.0);
        let res = evaluate_rules(&req, &RuleThresholds::default(), Utc::now()).unwrap();
        assert_eq!(res.probable_cause_code, "RESOURCE_SATURATION");
        assert_eq!(res.severity, RuleSeverity::Warning);
    }

    #[test]
    fn rejects_invalid_request_bounds() {
        let mut req = base_request();
        req.service_id = "   ".to_owned();
        assert_eq!(req.validate(), Err(RuleValidationError::InvalidServiceId));

        let mut req = base_request();
        req.http5xx_rate = Some(1.1);
        assert_eq!(
            req.validate(),
            Err(RuleValidationError::InvalidMetric("http5xxRate"))
        );

        let mut req = base_request();
        req.http_p95_milliseconds = Some(-1.0);
        assert_eq!(
            req.validate(),
            Err(RuleValidationError::InvalidMetric("httpP95Milliseconds"))
        );
    }
}
