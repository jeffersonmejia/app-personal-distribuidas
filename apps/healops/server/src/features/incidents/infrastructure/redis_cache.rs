//! Optional Redis cache for incident list reads. Decision paths bypass this adapter.

use std::{
    env,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use redis::{
    Client, ConnectionAddr, RedisResult,
    aio::{ConnectionManager, ConnectionManagerConfig},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::{sync::Mutex, time::timeout};
use uuid::Uuid;

use crate::features::incidents::{
    application::ports::{
        IncidentObservationStore, IncidentReadError, IncidentReader, IncidentStoreError,
    },
    domain::{
        IncidentDetail, IncidentObservation, IncidentPage, IncidentStatus, IncidentStatusEvent,
    },
};

const TTL_MS: u64 = 2_000;
const IO_BUDGET: Duration = Duration::from_millis(40);
const RETRY_DELAY_MS: u64 = 5_000;
const MAX_PAYLOAD_BYTES: usize = 256 * 1024;

#[derive(Deserialize, Serialize)]
struct CachedPage {
    read_started_at_ms: u64,
    page: IncidentPage,
}

/// Redis is disposable and optional: errors are cache misses, never persistence errors.
pub struct RedisIncidentCache {
    client: Client,
    manager: Mutex<Option<ConnectionManager>>,
    prefix: String,
    retry_after_ms: AtomicU64,
}

impl RedisIncidentCache {
    /// Configure only when AIOPS_REDIS_URL is explicitly set. Restrict local plaintext
    /// Redis to numeric loopback, like the existing local PostgreSQL deployment.
    pub fn from_env(database_url: &str) -> Result<Option<Arc<Self>>, &'static str> {
        let url = match env::var("AIOPS_REDIS_URL") {
            Err(env::VarError::NotPresent) => return Ok(None),
            Ok(value) if value.trim().is_empty() => return Ok(None),
            Ok(value) => value,
            Err(_) => return Err("AIOPS_REDIS_URL must be valid Unicode"),
        };
        let client =
            Client::open(url).map_err(|_| "AIOPS_REDIS_URL must be a valid local Redis URL")?;
        if !matches!(&client.get_connection_info().addr,
            ConnectionAddr::Tcp(host, port) if host == "127.0.0.1" && *port != 0)
        {
            return Err("AIOPS_REDIS_URL must use redis://127.0.0.1 with a nonzero port");
        }
        // Keep databases/credentials isolated without exposing the connection URL.
        let database_scope = hex::encode(Sha256::digest(database_url.as_bytes()));
        Ok(Some(Arc::new(Self {
            client,
            manager: Mutex::new(None),
            prefix: format!("healops:incidents:v1:{database_scope}"),
            retry_after_ms: AtomicU64::new(0),
        })))
    }

    async fn connection(&self) -> RedisResult<ConnectionManager> {
        let mut manager = self.manager.lock().await;
        if let Some(connection) = manager.as_ref() {
            return Ok(connection.clone());
        }
        let config = ConnectionManagerConfig::new()
            .set_number_of_retries(0)
            .set_connection_timeout(IO_BUDGET)
            .set_response_timeout(IO_BUDGET);
        let connection = ConnectionManager::new_with_config(self.client.clone(), config).await?;
        *manager = Some(connection.clone());
        Ok(connection)
    }

    fn available(&self) -> bool {
        now_ms().is_some_and(|now| now >= self.retry_after_ms.load(Ordering::Relaxed))
    }

    fn failed(&self) {
        let retry_at = now_ms().unwrap_or_default().saturating_add(RETRY_DELAY_MS);
        let previous = self.retry_after_ms.swap(retry_at, Ordering::Relaxed);
        if previous <= now_ms().unwrap_or_default() {
            // Do not log Redis error details, URLs, credentials, or cached records.
            tracing::warn!(
                "Incident list cache unavailable; using PostgreSQL for at least five seconds"
            );
        }
    }

    fn generation_key(&self) -> String {
        format!("{}:generation", self.prefix)
    }

    fn page_key(
        &self,
        generation: &str,
        page: u32,
        size: u32,
        status: Option<IncidentStatus>,
    ) -> String {
        format!("{}:{generation}:{status:?}:{page}:{size}", self.prefix)
    }

    async fn lookup(
        &self,
        page: u32,
        size: u32,
        status: Option<IncidentStatus>,
    ) -> (Option<IncidentPage>, Option<String>) {
        if !self.available() {
            return (None, None);
        }
        let result = timeout(IO_BUDGET, async {
            let mut connection = self.connection().await?;
            let generation: Option<String> = redis::cmd("GET")
                .arg(self.generation_key())
                .query_async(&mut connection)
                .await?;
            let key = self.page_key(generation.as_deref().unwrap_or("0"), page, size, status);
            let payload: Option<Vec<u8>> = redis::cmd("GET")
                .arg(&key)
                .query_async(&mut connection)
                .await?;
            RedisResult::Ok((key, payload))
        })
        .await;
        match result {
            Ok(Ok((key, payload))) => {
                let cached = payload
                    .filter(|bytes| bytes.len() <= MAX_PAYLOAD_BYTES)
                    .and_then(|bytes| serde_json::from_slice::<CachedPage>(&bytes).ok())
                    .filter(|cached| {
                        now_ms()
                            .and_then(|now| now.checked_sub(cached.read_started_at_ms))
                            .is_some_and(|age| age < TTL_MS)
                            && cached.page.page == page
                            && cached.page.size == size
                            && cached.page.items.len() <= size as usize
                            && cached
                                .page
                                .items
                                .iter()
                                .all(|item| status.is_none_or(|filter| item.status == filter))
                    });
                tracing::debug!(cache_hit = cached.is_some(), "Incident list cache lookup");
                (cached.map(|value| value.page), Some(key))
            }
            _ => {
                self.failed();
                (None, None)
            }
        }
    }

    async fn store(&self, key: &str, page: &IncidentPage, started_at: u64) {
        let Some(remaining) = now_ms()
            .and_then(|now| now.checked_sub(started_at))
            .and_then(|age| TTL_MS.checked_sub(age))
            .filter(|value| *value > 0)
        else {
            return;
        };
        let Ok(payload) = serde_json::to_vec(&CachedPage {
            read_started_at_ms: started_at,
            page: page.clone(),
        }) else {
            return;
        };
        if payload.len() > MAX_PAYLOAD_BYTES || !self.available() {
            return;
        }
        let result = timeout(IO_BUDGET, async {
            let mut connection = self.connection().await?;
            redis::cmd("SET")
                .arg(key)
                .arg(payload)
                .arg("PX")
                .arg(remaining)
                .query_async::<()>(&mut connection)
                .await
        })
        .await;
        if !matches!(result, Ok(Ok(()))) {
            self.failed();
        }
    }

    /// Switch generations after a committed status change and before publishing its
    /// socket event. In-flight reads can only populate the old, unreachable generation.
    async fn invalidate(&self) {
        if !self.available() {
            return;
        }
        let result = timeout(IO_BUDGET, async {
            let mut connection = self.connection().await?;
            redis::cmd("SET")
                .arg(self.generation_key())
                .arg(Uuid::new_v4().to_string())
                .query_async::<()>(&mut connection)
                .await
        })
        .await;
        if !matches!(result, Ok(Ok(()))) {
            self.failed();
        }
    }
}

fn now_ms() -> Option<u64> {
    u64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()?
            .as_millis(),
    )
    .ok()
}

pub struct CachedIncidentReader {
    source: Arc<dyn IncidentReader>,
    cache: Arc<RedisIncidentCache>,
}

impl CachedIncidentReader {
    pub fn new(source: Arc<dyn IncidentReader>, cache: Arc<RedisIncidentCache>) -> Self {
        Self { source, cache }
    }
}

#[async_trait]
impl IncidentReader for CachedIncidentReader {
    async fn find(
        &self,
        page: u32,
        size: u32,
        status: Option<IncidentStatus>,
    ) -> Result<IncidentPage, IncidentReadError> {
        // Bound the working set to the first five pages and valid HTTP page sizes.
        if page > 4 || !(1..=100).contains(&size) {
            return self.source.find(page, size, status).await;
        }
        let started_at = now_ms();
        let (hit, key) = self.cache.lookup(page, size, status).await;
        if let Some(value) = hit {
            return Ok(value);
        }
        let value = self.source.find(page, size, status).await?;
        if let (Some(key), Some(started_at)) = (key, started_at) {
            self.cache.store(&key, &value, started_at).await;
        }
        Ok(value)
    }

    async fn find_by_id(&self, id: Uuid) -> Result<Option<IncidentDetail>, IncidentReadError> {
        self.source.find_by_id(id).await
    }
}

pub struct CacheInvalidatingObservationStore {
    source: Arc<dyn IncidentObservationStore>,
    cache: Option<Arc<RedisIncidentCache>>,
}

impl CacheInvalidatingObservationStore {
    pub fn new(
        source: Arc<dyn IncidentObservationStore>,
        cache: Option<Arc<RedisIncidentCache>>,
    ) -> Self {
        Self { source, cache }
    }
}

#[async_trait]
impl IncidentObservationStore for CacheInvalidatingObservationStore {
    async fn observe(
        &self,
        observation: &IncidentObservation,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
        let event = self.source.observe(observation).await?;
        if event.is_some()
            && let Some(cache) = &self.cache
        {
            cache.invalidate().await;
        }
        Ok(event)
    }

    async fn resolve(
        &self,
        service_id: &str,
        observed_at: &str,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
        let event = self.source.resolve(service_id, observed_at).await?;
        if event.is_some()
            && let Some(cache) = &self.cache
        {
            cache.invalidate().await;
        }
        Ok(event)
    }
}
