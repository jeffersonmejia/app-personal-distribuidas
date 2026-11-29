use super::model::*;
use deadpool_postgres::{Object, Pool};

pub type StoreError = Box<dyn std::error::Error + Send + Sync>;

/// One dedicated session owns the local controller lease; disconnects fail closed.
pub struct Store {
    pub client: Object,
    pub document: Document,
    revision: i64,
}
impl Store {
    pub async fn open(pool: &Pool) -> Result<Self, StoreError> {
        let client = pool.get().await?;
        let locked: bool = client
            .query_one("SELECT pg_try_advisory_lock(1213156947, 9)", &[])
            .await?
            .get(0);
        if !locked {
            return Err("another local recovery controller owns this database".into());
        }
        let initial = serde_json::to_value(Document::default())?;
        client.execute("INSERT INTO aiops.container_recovery_state(id,document) VALUES (1,$1) ON CONFLICT DO NOTHING", &[&initial]).await?;
        let row = client
            .query_one(
                "SELECT revision,document FROM aiops.container_recovery_state WHERE id=1",
                &[],
            )
            .await?;
        let document: Document = serde_json::from_value(row.get(1))?;
        if document.policies.len() != 3
            || SERVICES.iter().any(|service| {
                document
                    .policies
                    .iter()
                    .filter(|p| p.service == *service && p.valid())
                    .count()
                    != 1
            })
        {
            return Err("invalid persisted container recovery policies".into());
        }
        Ok(Self {
            client,
            document,
            revision: row.get(0),
        })
    }

    pub async fn save(&mut self, next: Document, events: Vec<Event>) -> Result<(), StoreError> {
        let document = serde_json::to_value(&next)?;
        let transaction = self.client.transaction().await?;
        let changed = transaction.execute("UPDATE aiops.container_recovery_state SET revision=revision+1,document=$1 WHERE id=1 AND revision=$2", &[&document,&self.revision]).await?;
        if changed != 1 {
            return Err("recovery revision conflict".into());
        }
        for event in events {
            transaction.execute("INSERT INTO aiops.container_recovery_events(id,incident_id,request_id,service,event_type,actor_id,occurred_at_ms,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", &[&uuid::Uuid::new_v4(), &event.incident, &event.request, &event.service, &event.kind, &event.actor, &now(), &event.details]).await?;
        }
        transaction.commit().await?;
        self.document = next;
        self.revision += 1;
        Ok(())
    }

    pub async fn restart_budget(&self, service: &str) -> Result<(i64, Option<i64>), StoreError> {
        let row = self.client.query_one("SELECT count(*),max(occurred_at_ms) FROM aiops.container_recovery_events WHERE service=$1 AND event_type='APPROVED' AND occurred_at_ms >= $2", &[&service,&(now()-3_600_000)]).await?;
        Ok((row.get(0), row.get(1)))
    }
}
