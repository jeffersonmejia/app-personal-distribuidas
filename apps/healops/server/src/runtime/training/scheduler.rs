use std::fs;
use std::sync::Arc;

use chrono::{Datelike, Duration, TimeZone, Utc};

use super::TrainingHttpState;
use super::colab::{
    execute_healops_colab_training, humanize_colab_error, run_colab_doctor_cmd,
    training_phase_island_copy,
};
use super::collector::build_balanced_stratified_dataset;
use super::drive::upload_csv_to_google_drive;
fn local_window_at(date: chrono::NaiveDate, hour: u32) -> Option<chrono::DateTime<chrono::Local>> {
    let naive = date.and_hms_opt(hour, 0, 0)?;
    chrono::Local
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| chrono::Local.from_local_datetime(&naive).latest())
}

fn compute_last_due_window(
    now_local: chrono::DateTime<chrono::Local>,
    frequency: &str,
    schedule_hour: u8,
) -> chrono::DateTime<Utc> {
    let hour = u32::from(schedule_hour.min(23));
    let today = now_local.date_naive();
    let chosen_local = match frequency {
        "every_12h" => {
            let h1 = hour % 12;
            let h2 = h1 + 12;
            let yesterday = today - Duration::days(1);
            [
                local_window_at(yesterday, h1),
                local_window_at(yesterday, h2),
                local_window_at(today, h1),
                local_window_at(today, h2),
            ]
            .into_iter()
            .flatten()
            .filter(|dt| *dt <= now_local)
            .max()
        }
        "weekly" => {
            let days_from_monday = i64::from(now_local.weekday().num_days_from_monday());
            let this_monday = today - Duration::days(days_from_monday);
            let prev_monday = this_monday - Duration::days(7);
            match local_window_at(this_monday, hour) {
                Some(dt) if dt <= now_local => Some(dt),
                _ => local_window_at(prev_monday, hour),
            }
        }
        _ => {
            let yesterday = today - Duration::days(1);
            match local_window_at(today, hour) {
                Some(dt) if dt <= now_local => Some(dt),
                _ => local_window_at(yesterday, hour),
            }
        }
    };
    chosen_local
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or_else(|| now_local.with_timezone(&Utc))
}

struct RetrainingInFlightGuard(Arc<std::sync::atomic::AtomicBool>);

impl Drop for RetrainingInFlightGuard {
    fn drop(&mut self) {
        self.0.store(false, std::sync::atomic::Ordering::Release);
    }
}

pub(super) async fn maybe_run_scheduled_retraining(state: &TrainingHttpState) {
    let (schedule, integrations, active_running) = {
        let guard = state.inner.read();
        let active_running = guard
            .active_run
            .as_ref()
            .is_some_and(|run| run.status == "running");
        (
            guard.retraining_schedule.clone(),
            guard.integrations.clone(),
            active_running,
        )
    };
    if !schedule.enabled || active_running {
        return;
    }

    let now_local = chrono::Local::now();
    let now = now_local.with_timezone(&Utc);
    let min_interval_hours: i64 = match schedule.frequency.as_str() {
        "every_12h" => 12,
        "weekly" => 168,
        _ => 24,
    };
    let last_due_window = compute_last_due_window(now_local, &schedule.frequency, schedule.hour);

    if let Some(last_iso) = schedule.last_triggered_at.as_deref()
        && let Ok(last_dt) = chrono::DateTime::parse_from_rfc3339(last_iso)
    {
        let last_utc = last_dt.with_timezone(&Utc);
        if last_utc >= last_due_window {
            return;
        }
        if (now - last_utc).num_hours() < min_interval_hours {
            return;
        }
    }

    let current_samples = state.real_samples_count();
    let new_samples = current_samples.saturating_sub(schedule.last_sample_count);
    if new_samples < schedule.min_new_samples {
        return;
    }

    if state
        .retraining_in_flight
        .compare_exchange(
            false,
            true,
            std::sync::atomic::Ordering::AcqRel,
            std::sync::atomic::Ordering::Acquire,
        )
        .is_err()
    {
        return;
    }
    let in_flight_guard = RetrainingInFlightGuard(state.retraining_in_flight.clone());

    let (csv_bytes, _total_rows, _class_count) = build_balanced_stratified_dataset(state).await;
    if integrations.drive_configured() {
        let upload_res =
            upload_csv_to_google_drive(&state.http_client, &integrations, &csv_bytes).await;
        let mut guard = state.inner.write();
        guard.last_drive_upload = Some(upload_res);
        state.persist(&guard);
    }

    let _ = fs::write(
        state.artifacts_dir.join("scheduled_dataset.csv"),
        &csv_bytes,
    );
    if schedule.execution_mode == "colab_wsl" {
        let run_id = format!("healops-sched-{}", now.format("%Y%m%d-%H%M%S"));
        let doctor = run_colab_doctor_cmd().await;
        if !doctor.ready {
            let msg = "Requiere autorizar Google Colab en Ajustes → Modelo IA.".to_owned();
            let island_detail = if doctor.tools_ready && !doctor.adc_valid {
                "Sesión de Colab expirada"
            } else {
                "Revisa Colab"
            };
            state.emit_training_progress(
                &run_id,
                1,
                None,
                "error",
                "Error en entrenamiento",
                Some(island_detail.to_owned()),
            );
            let mut guard = state.inner.write();
            guard.retraining_schedule.last_status = Some(msg);
            state.persist(&guard);
            return;
        }

        let (phase_title, phase_detail) = training_phase_island_copy(1);
        state.emit_training_progress(
            &run_id,
            1,
            Some(10),
            "running",
            phase_title,
            Some(phase_detail),
        );
        let bg_state = state.clone();
        let bg_run_id = run_id.clone();
        tokio::spawn(async move {
            let _guard = in_flight_guard;
            let dataset_path = bg_state
                .artifacts_dir
                .join("balanced_stratified_dataset.csv");
            let status_msg = match execute_healops_colab_training(
                &bg_state,
                &bg_run_id,
                &dataset_path,
            )
            .await
            {
                Ok(_) => {
                    let (phase_title, phase_detail) = training_phase_island_copy(6);
                    bg_state.emit_training_progress(
                        &bg_run_id,
                        6,
                        Some(95),
                        "running",
                        phase_title,
                        Some(phase_detail),
                    );
                    bg_state.reload_onnx_models();
                    let ok_msg =
                        format!("Entrenamiento automático {bg_run_id} completado en Colab WSL.");
                    bg_state.emit_training_progress(
                        &bg_run_id,
                        6,
                        Some(100),
                        "success",
                        "Modelo actualizado",
                        Some("ONNX activo".to_owned()),
                    );
                    ok_msg
                }
                Err(raw_err) => {
                    tracing::warn!(run_id = %bg_run_id, error = %raw_err, "Scheduled Colab training failed");
                    humanize_colab_error(&raw_err)
                }
            };
            let mut guard = bg_state.inner.write();
            guard.retraining_schedule.last_status = Some(status_msg);
            bg_state.persist(&guard);
        });
        let mut guard = state.inner.write();
        guard.retraining_schedule.last_triggered_at = Some(now.to_rfc3339());
        guard.retraining_schedule.last_sample_count = current_samples;
        guard.retraining_schedule.last_status = Some(format!(
            "Entrenamiento automático {run_id} iniciado en Colab WSL."
        ));
        state.persist(&guard);
        return;
    }

    let drive_res = if integrations.drive_configured() {
        Some(upload_csv_to_google_drive(&state.http_client, &integrations, &csv_bytes).await)
    } else {
        None
    };

    let status_msg = match &drive_res {
        Some(res) if res.status == "uploaded" => format!(
            "Dataset actualizado con {new_samples} muestras nuevas y subido a Google Drive."
        ),
        Some(res) => format!(
            "Dataset generado ({new_samples} muestras nuevas); Drive: {}",
            res.error.as_deref().unwrap_or("omitido")
        ),
        None => {
            format!("Dataset programado generado localmente con {new_samples} muestras nuevas.")
        }
    };

    let mut guard = state.inner.write();
    guard.retraining_schedule.last_triggered_at = Some(now.to_rfc3339());
    guard.retraining_schedule.last_sample_count = current_samples;
    guard.retraining_schedule.last_status = Some(status_msg);
    if let Some(res) = drive_res {
        guard.last_drive_upload = Some(res);
    }
    state.persist(&guard);
}
