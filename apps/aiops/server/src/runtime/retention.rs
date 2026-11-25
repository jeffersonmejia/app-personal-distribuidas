use std::{env, future::Future, io, time::Duration};

use chrono::{NaiveTime, Utc};
use tokio::task::JoinHandle;

/// Reads a daily UTC time from `HH:MM` or `HH:MM:SS` without accepting
/// whitespace, non-padded fields, fractional seconds, or out-of-range values.
/// A missing variable uses `default`; malformed or non-Unicode values fail startup.
pub(super) fn daily_time_from_env(
    name: &str,
    default: NaiveTime,
) -> Result<NaiveTime, Box<dyn std::error::Error>> {
    let value = match env::var(name) {
        Ok(value) => value,
        Err(env::VarError::NotPresent) => return Ok(default),
        Err(error) => return Err(Box::new(error)),
    };

    let fields: Vec<_> = value.split(':').collect();
    let valid_shape = matches!(fields.len(), 2 | 3)
        && fields
            .iter()
            .all(|field| field.len() == 2 && field.bytes().all(|byte| byte.is_ascii_digit()));
    let parsed = if valid_shape {
        let hour = fields[0].parse::<u32>()?;
        let minute = fields[1].parse::<u32>()?;
        let second = fields.get(2).map_or(Ok(0), |field| field.parse::<u32>())?;
        NaiveTime::from_hms_opt(hour, minute, second)
    } else {
        None
    };

    parsed.ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("{name} must use a valid UTC time in HH:MM or HH:MM:SS format"),
        )
        .into()
    })
}

/// Runs one retention job daily at its UTC time. The first run follows the schedule.
pub(super) fn start_daily_job<F, Run, E>(
    name: &'static str,
    time: NaiveTime,
    mut run: F,
) -> JoinHandle<()>
where
    F: FnMut() -> Run + Send + 'static,
    Run: Future<Output = Result<(), E>> + Send,
    E: std::fmt::Debug,
{
    tokio::spawn(async move {
        loop {
            let now = Utc::now().naive_utc();
            let today = now.date().and_time(time);
            let next = if today > now {
                today
            } else {
                today + chrono::TimeDelta::days(1)
            };
            let wait = (next - now).to_std().unwrap_or(Duration::from_secs(1));
            tokio::time::sleep(wait).await;
            if let Err(error) = run().await {
                tracing::warn!(job = name, ?error, "Retention job failed");
            }
        }
    })
}
