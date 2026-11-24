use crate::features::incidents::{
    application::ports::{IncidentEventPublisher, IncidentObservationStore},
    domain::{ObservationState, ServiceObservation},
};

pub struct IncidentMonitor<S, P> {
    store: S,
    publisher: P,
}

impl<S, P> IncidentMonitor<S, P>
where
    S: IncidentObservationStore,
    P: IncidentEventPublisher,
{
    pub fn new(store: S, publisher: P) -> Self {
        Self { store, publisher }
    }

    /// Processes one telemetry snapshot. Persistence and publish failures do not
    /// stop observation of the other services in the snapshot.
    pub async fn accept(&self, services: &[ServiceObservation]) {
        for service in services {
            if !service.is_incident_candidate() {
                continue;
            }

            let result = match service.state {
                ObservationState::Down | ObservationState::Degraded => {
                    match service.clone().into_incident_observation() {
                        Some(observation) => match self.store.observe(&observation).await {
                            Ok(event) => event,
                            Err(_) => {
                                tracing::warn!(service_id = %service.service_id, "Could not persist incident observation; telemetry remains available.");
                                None
                            }
                        },
                        None => None,
                    }
                }
                ObservationState::Up => {
                    let Some(observed_at) = service.observed_at.as_deref() else {
                        continue;
                    };
                    match self
                        .store
                        .resolve(service.service_id.as_str(), observed_at)
                        .await
                    {
                        Ok(event) => event,
                        Err(_) => {
                            tracing::warn!(service_id = %service.service_id, "Could not resolve incident observation; telemetry remains available.");
                            None
                        }
                    }
                }
                ObservationState::Unknown => None,
            };

            if let Some(event) = result {
                // Do not log event payloads or persistence errors: telemetry may contain sensitive context.
                if self.publisher.publish(&event).is_err() {
                    tracing::warn!(incident_id = %event.incident_id, "Could not publish incident event.");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;
    use std::sync::{Arc, Mutex};

    use uuid::Uuid;

    use super::IncidentMonitor;
    use crate::features::incidents::{
        application::ports::{
            IncidentEventPublisher, IncidentObservationStore, IncidentPublishError,
            IncidentStoreError,
        },
        domain::{
            IncidentObservation, IncidentStatus, IncidentStatusEvent, ObservationState,
            ServiceObservation,
        },
    };

    #[derive(Clone, Default)]
    struct FakeStore {
        observations: Arc<Mutex<Vec<IncidentObservation>>>,
        resolved: Arc<Mutex<Vec<String>>>,
    }

    #[async_trait]
    impl IncidentObservationStore for FakeStore {
        async fn observe(
            &self,
            observation: &IncidentObservation,
        ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
            self.observations.lock().unwrap().push(observation.clone());
            Ok(Some(IncidentStatusEvent::new(
                Uuid::from_u128(1),
                Uuid::from_u128(2),
                IncidentStatus::Detectado,
                observation.observed_at.clone(),
            )))
        }

        async fn resolve(
            &self,
            service_id: &str,
            _observed_at: &str,
        ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
            self.resolved.lock().unwrap().push(service_id.into());
            Ok(None)
        }
    }

    #[derive(Clone, Default)]
    struct FakePublisher {
        published: Arc<Mutex<Vec<IncidentStatusEvent>>>,
    }

    impl IncidentEventPublisher for FakePublisher {
        fn publish(&self, event: &IncidentStatusEvent) -> Result<(), IncidentPublishError> {
            self.published.lock().unwrap().push(event.clone());
            Ok(())
        }
    }

    fn service(kind: &str, state: ObservationState, at: Option<&str>) -> ServiceObservation {
        ServiceObservation {
            service_id: "orders".into(),
            service_name: "Orders".into(),
            kind: kind.into(),
            state,
            observed_at: at.map(str::to_owned),
            requests_per_second: Some(1.0),
            http_p95_milliseconds: Some(50.0),
            http5xx_rate: Some(0.0),
        }
    }

    #[tokio::test]
    async fn ignores_database_unknown_and_untimestamped_services() {
        let store = FakeStore::default();
        let publisher = FakePublisher::default();
        let monitor = IncidentMonitor::new(store.clone(), publisher.clone());
        monitor
            .accept(&[
                service(
                    "DATABASE",
                    ObservationState::Down,
                    Some("2026-11-23T10:00:00Z"),
                ),
                service(
                    "SERVICE",
                    ObservationState::Unknown,
                    Some("2026-11-23T10:00:00Z"),
                ),
                service("SERVICE", ObservationState::Up, None),
            ])
            .await;
        assert!(store.observations.lock().unwrap().is_empty());
        assert!(store.resolved.lock().unwrap().is_empty());
        assert!(publisher.published.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn records_down_and_degraded_and_resolves_up() {
        let store = FakeStore::default();
        let publisher = FakePublisher::default();
        let monitor = IncidentMonitor::new(store.clone(), publisher.clone());
        let at = "2026-11-23T10:00:00Z";
        monitor
            .accept(&[
                service("SERVICE", ObservationState::Down, Some(at)),
                service("SERVICE", ObservationState::Degraded, Some(at)),
                service("SERVICE", ObservationState::Up, Some(at)),
            ])
            .await;
        let observations = store.observations.lock().unwrap();
        assert_eq!(observations.len(), 2);
        assert_eq!(observations[0].state, ObservationState::Down);
        assert_eq!(observations[1].state, ObservationState::Degraded);
        assert_eq!(store.resolved.lock().unwrap().as_slice(), &["orders"]);
        assert_eq!(publisher.published.lock().unwrap().len(), 2);
    }
}
