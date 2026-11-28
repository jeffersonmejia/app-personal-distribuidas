use std::collections::{BTreeMap, BTreeSet};

use crate::features::agents::{commands::domain::RecoveryAction, identity::domain::TargetId};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LocalPolicy {
    version: u64,
    digest: [u8; 32],
    allowed_actions: BTreeMap<TargetId, BTreeSet<RecoveryAction>>,
}

impl LocalPolicy {
    pub fn deny_all(version: u64, digest: [u8; 32]) -> Self {
        Self {
            version,
            digest,
            allowed_actions: BTreeMap::new(),
        }
    }

    pub fn from_allowlist(
        version: u64,
        digest: [u8; 32],
        allowed_actions: BTreeMap<TargetId, BTreeSet<RecoveryAction>>,
    ) -> Self {
        Self {
            version,
            digest,
            allowed_actions,
        }
    }

    pub const fn version(&self) -> u64 {
        self.version
    }

    pub const fn digest(&self) -> &[u8; 32] {
        &self.digest
    }

    pub fn allows(&self, target: TargetId, action: RecoveryAction) -> bool {
        self.allowed_actions
            .get(&target)
            .is_some_and(|actions| actions.contains(&action))
    }

    pub fn allows_target(&self, target: TargetId) -> bool {
        self.allowed_actions.contains_key(&target)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};

    use uuid::Uuid;

    use super::LocalPolicy;
    use crate::features::agents::{commands::domain::RecoveryAction, identity::domain::TargetId};

    #[test]
    fn local_policy_denies_by_default_and_matches_exact_target_and_action() {
        let target = TargetId::from_uuid(Uuid::from_u128(1));
        let mut allowlist = BTreeMap::new();
        allowlist.insert(target, BTreeSet::from([RecoveryAction::Inspect]));
        let policy = LocalPolicy::from_allowlist(3, [0x11; 32], allowlist);

        assert!(policy.allows(target, RecoveryAction::Inspect));
        assert!(!policy.allows(target, RecoveryAction::RestartApprovedContainer));
        assert!(!policy.allows(
            TargetId::from_uuid(Uuid::from_u128(2)),
            RecoveryAction::Inspect
        ));
        assert!(!LocalPolicy::deny_all(0, [0; 32]).allows(target, RecoveryAction::Inspect));
    }
}
