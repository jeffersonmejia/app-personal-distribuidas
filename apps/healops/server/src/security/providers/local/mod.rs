use std::sync::Arc;

use async_trait::async_trait;

use crate::{
    features::auth::{application::ports::UserAuthenticator, domain::AuthenticatedUser},
    security::{IdentityProvider, SecurityError, SelfTestResult},
};

#[derive(Clone)]
pub struct LocalIdentityProvider {
    authenticator: Arc<dyn UserAuthenticator>,
}

impl LocalIdentityProvider {
    pub fn new(authenticator: Arc<dyn UserAuthenticator>) -> Self {
        Self { authenticator }
    }

    pub async fn authenticate(
        &self,
        username: &str,
        raw_password: &str,
    ) -> Result<Option<AuthenticatedUser>, SecurityError> {
        self.authenticator
            .authenticate(username, raw_password)
            .await
            .map_err(|_| SecurityError::Session("local authentication error".to_owned()))
    }
}

#[async_trait]
impl IdentityProvider for LocalIdentityProvider {
    fn id(&self) -> &'static str {
        "local"
    }

    fn display_name(&self) -> &'static str {
        "Local Administrator"
    }

    fn is_configured(&self) -> bool {
        true
    }

    async fn self_test(&self) -> SelfTestResult {
        SelfTestResult::ok(
            "local",
            "Local administrative fallback identity provider is active.",
            None,
            0,
        )
    }
}
