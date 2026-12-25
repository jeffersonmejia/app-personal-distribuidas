use std::{collections::HashSet, fs, path::PathBuf, sync::Arc, time::Duration};

use deadpool_postgres::Pool;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::features::observability::{
    application::ports::TelemetrySnapshotSource,
    domain::ObservationState,
    presentation::{ServiceLifecycleAction, execute_local_service_action},
};

#[derive(Clone)]
struct TelegramConfig {
    token: String,
    chat_id: i64,
}

fn find_secret_file(filename: &str) -> Option<PathBuf> {
    let mut current = std::env::current_dir().ok()?;
    for _ in 0..5 {
        let candidate = current.join(".secrets").join(filename);
        if candidate.is_file() {
            return Some(candidate);
        }
        if !current.pop() {
            break;
        }
    }
    None
}

fn load_config() -> Option<TelegramConfig> {
    let token = std::env::var("TELEGRAM_BOT_TOKEN")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            find_secret_file("telegram-bot-token")
                .and_then(|p| fs::read_to_string(p).ok())
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        })?;

    let chat_id_raw = std::env::var("TELEGRAM_CHAT_ID")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            find_secret_file("telegram-chat-id")
                .and_then(|p| fs::read_to_string(p).ok())
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
        })?;

    let chat_id = chat_id_raw.parse::<i64>().ok()?;
    Some(TelegramConfig { token, chat_id })
}

pub fn spawn_if_configured(
    pool: Pool,
    telemetry: Arc<dyn TelemetrySnapshotSource>,
) -> Option<tokio::task::JoinHandle<()>> {
    let config = load_config()?;
    tracing::info!(chat_id = config.chat_id, "Telegram bot integration enabled");
    Some(tokio::spawn(async move {
        run_telegram_runtime(config, pool, telemetry).await;
    }))
}

async fn send_message(
    http: &reqwest::Client,
    config: &TelegramConfig,
    text: &str,
    reply_markup: Option<Value>,
) {
    let url = format!("https://api.telegram.org/bot{}/sendMessage", config.token);
    let mut payload = json!({
        "chat_id": config.chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": true
    });
    if let Some(markup) = reply_markup {
        payload["reply_markup"] = markup;
    }
    if let Err(err) = http.post(url).json(&payload).send().await {
        tracing::warn!(error = %err, "Failed to send Telegram message");
    }
}

async fn answer_callback(
    http: &reqwest::Client,
    config: &TelegramConfig,
    callback_id: &str,
    text: &str,
) {
    let url = format!(
        "https://api.telegram.org/bot{}/answerCallbackQuery",
        config.token
    );
    let _ = http
        .post(url)
        .json(&json!({
            "callback_query_id": callback_id,
            "text": text
        }))
        .send()
        .await;
}

fn service_buttons(service_id: &str) -> Value {
    json!({
        "inline_keyboard": [
            [
                { "text": "▶️ Levantar", "callback_data": format!("svc:START:{service_id}") },
                { "text": "🔄 Reiniciar", "callback_data": format!("svc:RESTART:{service_id}") },
                { "text": "⏹️ Apagar", "callback_data": format!("svc:STOP:{service_id}") }
            ],
            [
                { "text": "📊 Ver estado", "callback_data": "cmd:status" }
            ]
        ]
    })
}

fn main_menu_keyboard() -> Value {
    json!({
        "inline_keyboard": [
            [
                { "text": "📊 Estado de servicios", "callback_data": "cmd:status" },
                { "text": "🚨 Incidentes activos", "callback_data": "cmd:incidents" }
            ],
            [
                { "text": "🔄 Reiniciar Auth", "callback_data": "svc:RESTART:microservices-auth" },
                { "text": "🔄 Reiniciar Productos", "callback_data": "svc:RESTART:microservices-products" }
            ],
            [
                { "text": "🔄 Reiniciar Pedidos", "callback_data": "svc:RESTART:microservices-orders" },
                { "text": "🔄 Reiniciar DB Lab", "callback_data": "svc:RESTART:microservices-postgres" }
            ]
        ]
    })
}

fn state_emoji(state: ObservationState) -> &'static str {
    match state {
        ObservationState::Up => "🟢",
        ObservationState::Degraded => "🟡",
        ObservationState::Down => "🔴",
        ObservationState::Unknown => "⚪",
    }
}

fn build_status_message(telemetry: &Arc<dyn TelemetrySnapshotSource>) -> String {
    match telemetry.latest_snapshot() {
        Ok(snapshot) => {
            let mut lines = vec![format!(
                "<b>📊 Estado actual de HealOps</b>\nSalud global: {} <code>{:?}</code>\n",
                state_emoji(snapshot.overview.collection_status),
                snapshot.overview.collection_status
            )];
            for node in snapshot.topology.nodes.iter().filter(|n| {
                !matches!(
                    n.id.as_str(),
                    "aiops-app" | "aiops-postgres" | "aiops_db" | "prometheus"
                )
            }) {
                let rps = node
                    .requests_per_second
                    .map(|v| format!("{v:.1} req/s"))
                    .unwrap_or_else(|| "—".to_owned());
                let p95 = node
                    .http_p95_milliseconds
                    .map(|v| format!("{v:.0} ms"))
                    .unwrap_or_else(|| "—".to_owned());
                lines.push(format!(
                    "{} <b>{}</b> (<code>{}</code>)\n    RPS: {} | p95: {}",
                    state_emoji(node.state),
                    node.name,
                    node.id,
                    rps,
                    p95
                ));
            }
            lines.join("\n")
        }
        Err(_) => "⚠️ La telemetría no está disponible en este momento.".to_owned(),
    }
}

async fn build_incidents_message(pool: &Pool) -> String {
    let Ok(client) = pool.get().await else {
        return "⚠️ No se pudo consultar la base de datos de incidentes.".to_owned();
    };
    let Ok(rows) = client
        .query(
            "SELECT service_id, severity, status, title
             FROM aiops.incidents
             WHERE status NOT IN ('RESUELTO')
             ORDER BY last_observed_at DESC
             LIMIT 6",
            &[],
        )
        .await
    else {
        return "⚠️ Error al consultar incidentes activos.".to_owned();
    };
    if rows.is_empty() {
        return "✅ No hay incidentes activos en este momento.".to_owned();
    }
    let mut lines = vec!["<b>🚨 Incidentes activos</b>\n".to_owned()];
    for row in rows {
        let service_id: String = row.get(0);
        let severity: String = row.get(1);
        let status: String = row.get(2);
        let title: String = row.get(3);
        let icon = if severity == "CRITICAL" {
            "🔴"
        } else {
            "🟡"
        };
        lines.push(format!(
            "{icon} <b>{title}</b>\n    Servicio: <code>{service_id}</code> | Estado: <code>{status}</code>"
        ));
    }
    lines.join("\n")
}

#[derive(Deserialize)]
struct TgUpdatesResponse {
    ok: bool,
    #[serde(default)]
    result: Vec<TgUpdate>,
}

#[derive(Deserialize)]
struct TgUpdate {
    update_id: i64,
    message: Option<TgMessage>,
    callback_query: Option<TgCallbackQuery>,
}

#[derive(Deserialize)]
struct TgMessage {
    chat: TgChat,
    text: Option<String>,
}

#[derive(Deserialize)]
struct TgCallbackQuery {
    id: String,
    data: Option<String>,
    message: Option<TgMessage>,
}

#[derive(Deserialize)]
struct TgChat {
    id: i64,
}

async fn run_telegram_runtime(
    config: TelegramConfig,
    pool: Pool,
    telemetry: Arc<dyn TelemetrySnapshotSource>,
) {
    let http = match reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
    {
        Ok(client) => client,
        Err(_) => return,
    };

    send_message(
        &http,
        &config,
        "✅ <b>HealOps conectado a Telegram</b>\n\nRecibirás alertas aquí cuando ocurra un incidente crítico y puedes controlar tus servicios con los botones o comandos:\n• /estado — ver estado de servicios\n• /incidentes — ver incidentes activos\n• /help — mostrar menú de acciones",
        Some(main_menu_keyboard()),
    )
    .await;

    // Task 1: Critical incident notifier
    let notifier_http = http.clone();
    let notifier_config = config.clone();
    let notifier_pool = pool.clone();
    tokio::spawn(async move {
        let mut notified: HashSet<Uuid> = HashSet::new();
        // Seed existing incident IDs so startup does not spam old alerts.
        if let Ok(client) = notifier_pool.get().await
            && let Ok(rows) = client
                .query(
                    "SELECT id FROM aiops.incidents WHERE severity = 'CRITICAL'",
                    &[],
                )
                .await
        {
            for row in rows {
                notified.insert(row.get(0));
            }
        }

        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            interval.tick().await;
            let Ok(client) = notifier_pool.get().await else {
                continue;
            };
            let Ok(rows) = client
                .query(
                    "SELECT id, service_id, status, title, probable_cause
                     FROM aiops.incidents
                     WHERE severity = 'CRITICAL' AND status <> 'RESUELTO'
                     ORDER BY first_observed_at DESC
                     LIMIT 10",
                    &[],
                )
                .await
            else {
                continue;
            };
            for row in rows {
                let id: Uuid = row.get(0);
                if !notified.insert(id) {
                    continue;
                }
                let service_id: String = row.get(1);
                let status: String = row.get(2);
                let title: String = row.get(3);
                let cause: Option<String> = row.get(4);
                let cause_line = cause
                    .filter(|c| !c.trim().is_empty())
                    .map(|c| format!("\n<b>Causa probable:</b> {c}"))
                    .unwrap_or_default();
                let text = format!(
                    "🚨 <b>Incidente CRÍTICO en HealOps</b>\n\n<b>{title}</b>\nServicio: <code>{service_id}</code>\nEstado: <code>{status}</code>{cause_line}\n\nElige una acción inmediata:"
                );
                send_message(
                    &notifier_http,
                    &notifier_config,
                    &text,
                    Some(service_buttons(&service_id)),
                )
                .await;
            }
        }
    });

    // Task 2: Long-polling for commands and inline buttons
    let mut offset: i64 = 0;
    loop {
        let url = format!(
            "https://api.telegram.org/bot{}/getUpdates?timeout=20&offset={offset}",
            config.token
        );
        let resp = match http.get(&url).send().await {
            Ok(r) => r,
            Err(_) => {
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
        };
        let Ok(parsed) = resp.json::<TgUpdatesResponse>().await else {
            tokio::time::sleep(Duration::from_secs(3)).await;
            continue;
        };
        if !parsed.ok {
            tokio::time::sleep(Duration::from_secs(5)).await;
            continue;
        }

        for update in parsed.result {
            offset = update.update_id + 1;

            if let Some(msg) = update.message {
                if msg.chat.id != config.chat_id {
                    continue;
                }
                let text = msg.text.unwrap_or_default().trim().to_lowercase();
                if text.starts_with("/estado") || text.starts_with("/servicios") {
                    let status_text = build_status_message(&telemetry);
                    send_message(&http, &config, &status_text, Some(main_menu_keyboard())).await;
                } else if text.starts_with("/incidentes") {
                    let inc_text = build_incidents_message(&pool).await;
                    send_message(&http, &config, &inc_text, Some(main_menu_keyboard())).await;
                } else if text.starts_with("/start") || text.starts_with("/help") {
                    send_message(
                        &http,
                        &config,
                        "🛡️ <b>Menú de control HealOps</b>\n\nComandos:\n• /estado — estado de servicios\n• /incidentes — incidentes activos\n\nO usa los botones de abajo:",
                        Some(main_menu_keyboard()),
                    )
                    .await;
                }
            }

            if let Some(cb) = update.callback_query {
                let from_allowed = cb
                    .message
                    .as_ref()
                    .is_some_and(|m| m.chat.id == config.chat_id);
                if !from_allowed {
                    continue;
                }
                let data = cb.data.unwrap_or_default();
                if data == "cmd:status" {
                    answer_callback(&http, &config, &cb.id, "Actualizando estado…").await;
                    let status_text = build_status_message(&telemetry);
                    send_message(&http, &config, &status_text, Some(main_menu_keyboard())).await;
                } else if data == "cmd:incidents" {
                    answer_callback(&http, &config, &cb.id, "Consultando incidentes…").await;
                    let inc_text = build_incidents_message(&pool).await;
                    send_message(&http, &config, &inc_text, Some(main_menu_keyboard())).await;
                } else if let Some(rest) = data.strip_prefix("svc:") {
                    let mut parts = rest.splitn(2, ':');
                    let action_str = parts.next().unwrap_or("");
                    let service_id = parts.next().unwrap_or("").to_owned();
                    let action = match action_str {
                        "START" => Some(ServiceLifecycleAction::Start),
                        "RESTART" => Some(ServiceLifecycleAction::Restart),
                        "STOP" => Some(ServiceLifecycleAction::Stop),
                        _ => None,
                    };
                    if let Some(act) = action {
                        answer_callback(&http, &config, &cb.id, "Ejecutando acción…").await;
                        let svc_clone = service_id.clone();
                        let exec_res = tokio::task::spawn_blocking(move || {
                            execute_local_service_action(&svc_clone, act)
                        })
                        .await;
                        let reply = match exec_res {
                            Ok(Ok(msg)) => format!("✅ <b>Acción ejecutada</b>\n{msg}"),
                            Ok(Err((_, _, msg))) => format!("⚠️ <b>No se pudo ejecutar</b>\n{msg}"),
                            Err(_) => "❌ Error interno al ejecutar la acción.".to_owned(),
                        };
                        send_message(&http, &config, &reply, Some(service_buttons(&service_id)))
                            .await;
                    }
                }
            }
        }
    }
}
