//! Explicitly enabled development inference. Operational prediction and recovery
//! remain independent of these synthetic, decision-ineligible observations.

use std::{path::PathBuf, time::Duration};

use chrono::Utc;
use tokio::{
    sync::{mpsc, watch},
    time::MissedTickBehavior,
};

use crate::features::{
    intelligence::{
        application::diagnosis_features::DiagnosisSample,
        application::diagnosis_sampling::assemble_diagnosis_sample,
        infrastructure::{
            development_window::{DevelopmentWindowEngine, DevelopmentWindowResult},
            per_second_telemetry::PerSecondTelemetrySource,
        },
    },
    observability::infrastructure::collector::PrometheusHttpAdapter,
};

const ORDERS: &str = "laboratory-orders";

#[derive(Clone, Debug)]
pub enum DevelopmentInferenceState {
    WaitingForWindow,
    TelemetryUnavailable,
    InvalidWindow,
    InferenceFailed,
    Observed(Box<DevelopmentWindowResult>),
}

#[derive(Clone)]
pub struct DevelopmentInferenceHandle {
    state: watch::Receiver<DevelopmentInferenceState>,
}

impl DevelopmentInferenceHandle {
    pub fn subscribe(&self) -> watch::Receiver<DevelopmentInferenceState> {
        self.state.clone()
    }

    pub fn current(&self) -> DevelopmentInferenceState {
        let state = self.state.borrow().clone();
        if let DevelopmentInferenceState::Observed(result) = &state
            && !Utc::now()
                .timestamp()
                .checked_sub(result.window_end_seconds)
                .is_some_and(|age| (0..=3).contains(&age))
        {
            return DevelopmentInferenceState::TelemetryUnavailable;
        }
        state
    }
}

enum Frame {
    Sample(Box<DiagnosisSample>),
    Invalidate,
}

/// One bounded input queue and one CPU worker: slow inference cannot spawn an
/// unbounded task per sample or block the HTTP runtime. No executor is connected.
pub async fn spawn(
    collector: PrometheusHttpAdapter,
) -> Result<DevelopmentInferenceHandle, &'static str> {
    let source =
        PerSecondTelemetrySource::new().map_err(|_| "invalid development telemetry client")?;
    let directory = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models/development-only");
    let mut engine =
        tokio::task::spawn_blocking(move || DevelopmentWindowEngine::load(&directory, 1))
            .await
            .map_err(|_| "development model worker failed to initialize")?
            .map_err(|_| "development model artifacts are unavailable or invalid")?;
    let (input, mut frames) = mpsc::channel::<Frame>(1);
    let (state, receiver) = watch::channel(DevelopmentInferenceState::WaitingForWindow);
    tokio::task::spawn_blocking(move || {
        while let Some(frame) = frames.blocking_recv() {
            let observation = match frame {
                Frame::Invalidate => {
                    engine.invalidate_service(ORDERS);
                    DevelopmentInferenceState::TelemetryUnavailable
                }
                Frame::Sample(sample) => match engine.observe(*sample) {
                    Ok(Some(result)) => {
                        tracing::info!(service = ORDERS, window_end_seconds = result.window_end_seconds,
                            eligible_for_decision = false, "Development ONNX window observed");
                        DevelopmentInferenceState::Observed(Box::new(result))
                    }
                    Ok(None) => DevelopmentInferenceState::WaitingForWindow,
                    Err(crate::features::intelligence::infrastructure::development_window::DevelopmentWindowError::Window(_)) => {
                        engine.invalidate_service(ORDERS);
                        DevelopmentInferenceState::InvalidWindow
                    }
                    Err(_) => {
                        engine.invalidate_service(ORDERS);
                        DevelopmentInferenceState::InferenceFailed
                    }
                },
            };
            state.send_replace(observation);
        }
    });
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        let mut last_submitted = None;
        let mut last_failure_reason = None;
        loop {
            interval.tick().await;
            let container = collector
                .latest_container_runtime_samples()
                .ok()
                .and_then(|samples| {
                    samples
                        .into_iter()
                        .find(|sample| sample.application == ORDERS)
                });
            let (sample, failure_reason) = if let Some(container) = container {
                let second = container.observed_at_unix_ms.div_euclid(1_000);
                if last_submitted.is_some_and(|previous| second == previous) {
                    continue;
                }
                match source.collect_for_second(second).await {
                    Ok(bundle) => match assemble_diagnosis_sample(
                        &bundle.service,
                        Some(&bundle.http5xx_failures),
                        Some(&bundle.pool),
                        Some(&bundle.dependency),
                        Some(&container),
                        Utc::now().timestamp_millis(),
                        bundle.temporal_semantics,
                    ) {
                        Ok(sample) => (Some(sample), None),
                        Err(error) => (None, Some(error.to_string())),
                    },
                    Err(error) => (None, Some(error.to_string())),
                }
            } else {
                (None, Some("container observation unavailable".to_owned()))
            };
            // These typed reasons contain only signal/schema names, never
            // request bodies or credentials. Log changes, not every poll.
            if let Some(reason) = &failure_reason {
                if last_failure_reason.as_ref() != Some(reason) {
                    tracing::warn!(service = ORDERS, reason = %reason,
                        "Development sample unavailable");
                }
            }
            last_failure_reason = failure_reason;
            let frame = if let Some(sample) = sample {
                last_submitted = Some(sample.timestamp_seconds);
                Frame::Sample(Box::new(sample))
            } else {
                last_submitted = None;
                Frame::Invalidate
            };
            // Awaiting a capacity-one queue bounds memory and CPU demand; no HTTP
            // handler is involved. The source skips missed ticks and never fills gaps.
            if input.send(frame).await.is_err() {
                break;
            }
        }
    });
    Ok(DevelopmentInferenceHandle { state: receiver })
}
