//! OS keychain wrapper for sync credentials — never SQLite or the Tauri store.
//!
//! One opaque secret per `sync_account` id; a provider needing several secrets
//! (Google's tokens) serializes them into that one blob. `NotFound` is the
//! "reconnect needed" signal — an absent/revoked credential means stop polling
//! and re-auth; a `Backend` error is transient and retried, not a logout.

use std::sync::Arc;

use keyring::Entry;

const SERVICE: &str = "app.pikos.desktop.sync";

#[derive(Debug, thiserror::Error)]
pub enum KeychainError {
    #[error("no credential stored for this account")]
    NotFound,
    #[error("keychain backend error: {0}")]
    Backend(String),
}

impl KeychainError {
    pub fn is_reconnect_needed(&self) -> bool {
        matches!(self, KeychainError::NotFound)
    }

    /// What to show somebody whose credential could not be stored.
    ///
    /// The backend's own message is a D-Bus or Security.framework string, which reads as a crash.
    /// On Linux the usual cause is a session with no Secret Service provider running, which is
    /// fixable and worth naming: a minimal window manager or a headless login has none.
    pub fn user_message(&self) -> String {
        if cfg!(target_os = "linux") {
            format!(
                "Pikos couldn't reach your system keyring, so your sign-in was not saved. \
                 Calendar sync needs GNOME Keyring, KWallet or KeePassXC running. ({self})"
            )
        } else {
            format!("Pikos couldn't reach your system keychain, so your sign-in was not saved. ({self})")
        }
    }
}

/// Tests inject an in-memory map: keyring's mock backend shares no state across `Entry`s.
pub(crate) trait CredentialStore: Send + Sync {
    fn set(&self, key: &str, secret: &str) -> Result<(), KeychainError>;
    fn get(&self, key: &str) -> Result<String, KeychainError>;
    fn delete(&self, key: &str) -> Result<(), KeychainError>;
    /// Every credential under the service, including ones no account row names any more.
    fn delete_all(&self) -> Result<(), KeychainError>;
}

struct KeyringStore;

impl CredentialStore for KeyringStore {
    fn set(&self, key: &str, secret: &str) -> Result<(), KeychainError> {
        entry(key)?.set_password(secret).map_err(map_err)
    }

    fn get(&self, key: &str) -> Result<String, KeychainError> {
        entry(key)?.get_password().map_err(map_err)
    }

    fn delete(&self, key: &str) -> Result<(), KeychainError> {
        // Idempotent — deleting an absent entry is success (disconnect-twice safe).
        match entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(map_err(e)),
        }
    }

    /// Repeated until nothing matches, since a legacy macOS keychain's `SecItemDelete` may remove
    /// only the first match.
    #[cfg(target_os = "macos")]
    fn delete_all(&self) -> Result<(), KeychainError> {
        use security_framework::item::{ItemClass, ItemSearchOptions};

        const ERR_SEC_ITEM_NOT_FOUND: i32 = -25300;

        let mut query = ItemSearchOptions::new();
        query.class(ItemClass::generic_password()).service(SERVICE);

        loop {
            match query.delete() {
                Ok(()) => continue,
                Err(e) if e.code() == ERR_SEC_ITEM_NOT_FOUND => return Ok(()),
                Err(e) => return Err(KeychainError::Backend(e.to_string())),
            }
        }
    }

    /// Elsewhere keyring offers no search by service, so the per-account deletes are all there is.
    #[cfg(not(target_os = "macos"))]
    fn delete_all(&self) -> Result<(), KeychainError> {
        Ok(())
    }
}

fn entry(key: &str) -> Result<Entry, KeychainError> {
    Entry::new(SERVICE, key).map_err(map_err)
}

fn map_err(e: keyring::Error) -> KeychainError {
    match e {
        keyring::Error::NoEntry => KeychainError::NotFound,
        other => KeychainError::Backend(other.to_string()),
    }
}

#[derive(Clone)]
pub struct Keychain {
    store: Arc<dyn CredentialStore>,
}

impl std::fmt::Debug for Keychain {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Keychain").finish_non_exhaustive()
    }
}

impl Keychain {
    pub fn system() -> Self {
        Self {
            store: Arc::new(KeyringStore),
        }
    }

    #[cfg(any(test, feature = "test-support"))]
    pub(crate) fn with_store(store: Box<dyn CredentialStore>) -> Self {
        Self {
            store: Arc::from(store),
        }
    }

    pub fn store(&self, account_id: &str, secret: &str) -> Result<(), KeychainError> {
        self.store.set(account_id, secret)
    }

    pub fn load(&self, account_id: &str) -> Result<String, KeychainError> {
        self.store.get(account_id)
    }

    pub fn delete(&self, account_id: &str) -> Result<(), KeychainError> {
        self.store.delete(account_id)
    }

    pub fn delete_all(&self) -> Result<(), KeychainError> {
        self.store.delete_all()
    }
}

impl Default for Keychain {
    fn default() -> Self {
        Self::system()
    }
}

#[cfg(test)]
#[path = "keychain_tests.rs"]
mod keychain_tests;
