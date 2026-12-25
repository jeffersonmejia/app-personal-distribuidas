use std::time::Duration;

use async_nats::jetstream::{self, consumer::PullConsumer, stream};
use futures_util::StreamExt;
use tokio::task::JoinHandle;

const STREAM_NAME: &str = "HEALOPS_EVENTS";
const CONSUMER_NAME: &str = "healops-observer";
const DEFAULT_NATS_URL: &str = "nats://127.0.0.1:4222";

pub fn spawn_if_available() -> JoinHandle<()> {
    let url = std::env::var("NATS_URL").unwrap_or_else(|_| DEFAULT_NATS_URL.to_owned());
    tokio::spawn(async move {
        loop {
            match run_observer(&url).await {
                Ok(()) => break,
                Err(error) => {
                    tracing::warn!(url = %url, error = %error, "NATS JetStream observer disconnected; retrying in 10s");
                    tokio::time::sleep(Duration::from_secs(10)).await;
                }
            }
        }
    })
}

async fn run_observer(url: &str) -> Result<(), String> {
    let client = async_nats::connect(url)
        .await
        .map_err(|err| format!("connect failed: {err}"))?;
    let jetstream = jetstream::new(client);

    let stream = jetstream
        .get_or_create_stream(stream::Config {
            name: STREAM_NAME.to_owned(),
            subjects: vec!["lab.>".to_owned()],
            max_messages: 50_000,
            ..Default::default()
        })
        .await
        .map_err(|err| format!("stream init failed: {err}"))?;

    let consumer: PullConsumer = stream
        .get_or_create_consumer(
            CONSUMER_NAME,
            jetstream::consumer::pull::Config {
                durable_name: Some(CONSUMER_NAME.to_owned()),
                filter_subject: "lab.>".to_owned(),
                ..Default::default()
            },
        )
        .await
        .map_err(|err| format!("consumer init failed: {err}"))?;

    tracing::info!(url = %url, stream = STREAM_NAME, consumer = CONSUMER_NAME, "HealOps NATS JetStream observer connected");

    let mut messages = consumer
        .messages()
        .await
        .map_err(|err| format!("messages stream failed: {err}"))?;

    while let Some(next) = messages.next().await {
        match next {
            Ok(message) => {
                let subject = message.subject.to_string();
                let payload = String::from_utf8_lossy(&message.payload).to_string();
                tracing::info!(subject = %subject, payload = %payload, "Observed JetStream domain event");
                if let Err(ack_err) = message.ack().await {
                    tracing::warn!(subject = %subject, error = %ack_err, "Failed to ack JetStream event");
                }
            }
            Err(err) => {
                return Err(format!("stream read error: {err}"));
            }
        }
    }
    Ok(())
}
