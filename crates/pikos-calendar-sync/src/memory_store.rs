//! In-memory stand-in for the OS keychain. keyring's own mock backend can't be used: it doesn't
//! share state across `Entry` instances, so a store-then-load round-trip never sees its own write.

#![allow(
    clippy::unwrap_used,
    reason = "test double: a poisoned lock is a test that already failed"
)]

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use crate::keychain::{CredentialStore, Keychain, KeychainError};

/// Cloneable so a test can still inspect the backing map after `Keychain` has taken ownership of
/// its copy, and so a reopened workspace finds what the last one stored, as the OS keychain does.
#[derive(Clone, Default)]
pub struct MemoryStore(Arc<Mutex<HashMap<String, String>>>);

impl CredentialStore for MemoryStore {
    fn set(&self, key: &str, secret: &str) -> Result<(), KeychainError> {
        self.0
            .lock()
            .unwrap()
            .insert(key.to_string(), secret.to_string());
        Ok(())
    }

    fn get(&self, key: &str) -> Result<String, KeychainError> {
        self.0
            .lock()
            .unwrap()
            .get(key)
            .cloned()
            .ok_or(KeychainError::NotFound)
    }

    fn delete(&self, key: &str) -> Result<(), KeychainError> {
        self.0.lock().unwrap().remove(key);
        Ok(())
    }

    fn delete_all(&self) -> Result<(), KeychainError> {
        self.0.lock().unwrap().clear();
        Ok(())
    }
}

impl MemoryStore {
    pub fn is_empty(&self) -> bool {
        self.0.lock().unwrap().is_empty()
    }

    pub fn keychain(&self) -> Keychain {
        Keychain::with_store(Box::new(self.clone()))
    }
}
