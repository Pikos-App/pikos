//! pikos-calendar-sync — external calendar sync: HTTP + OS-keychain plumbing and provider
//! impls (CalDAV, Google) producing `pikos-db`'s `SyncDelta`.
//!
//! Kept apart from `pikos-db` so its OS-specific, networked deps (`keyring`,
//! `reqwest`) stay out of that crate's toolchain-agnostic workspace check.

pub mod caldav;
pub mod commands;
pub mod engine;
pub mod google;
pub mod http;
pub mod keychain;
pub mod palette;
pub mod provider;
pub mod scheduler;

#[cfg(test)]
#[path = "test_support.rs"]
mod test_support;

#[cfg(any(test, feature = "test-support"))]
pub mod memory_store;

#[cfg(any(test, feature = "test-support"))]
pub mod replay;

#[cfg(test)]
#[path = "replay_tests.rs"]
mod replay_tests;

pub use caldav::{
    caldav_account_identity, caldav_base_url, CaldavCredentials, CaldavError, CaldavProvider,
};
pub use commands::{
    connect_caldav, connect_google, disconnect_account, disconnect_all_accounts, reconnect_caldav,
    refresh_account, refresh_account_auto, release_all_credentials, resync_account,
    resync_account_auto, CalendarSyncResult,
};
pub use engine::{sync_calendar, SyncOutcome};
pub use google::{GoogleCredentials, GoogleError, GoogleProvider};
pub use keychain::{Keychain, KeychainError};
pub use provider::AnyProvider;
pub use scheduler::{
    run_sync_loop, PassError, PassReport, SchedulerConfig, SyncTrigger, TriggerSource,
};
