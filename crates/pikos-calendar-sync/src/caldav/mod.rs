//! CalDAV provider: basic auth over HTTPS with an app password,
//! `.well-known` autodiscovery, incremental `sync-collection`, and a targeted
//! single-resource fetch. Everything CalDAV-specific lives here, behind the
//! shared `CalendarProvider` trait.

mod credentials;
mod discovery;
mod error;
mod ics;
mod report_xml;
mod sync;
mod transport;
mod xml;

pub use credentials::{caldav_account_identity, caldav_base_url, CaldavCredentials};
pub use error::CaldavError;

use pikos_db::error::{AppError, AppResult};
use pikos_db::sync::{SyncAccountRow, SyncCalendarRow};
use pikos_db::sync_delta::{CalendarProvider, EventUpsert, RemoteCalendar, SyncDelta, SyncToken};

use crate::keychain::Keychain;
use transport::ReqwestDav;

/// CalDAV provider. Credentials are loaded from the keychain per call (keyed by
/// the `sync_account` row id), never held in memory beyond a sync.
pub struct CaldavProvider {
    keychain: Keychain,
}

impl CaldavProvider {
    pub fn new(keychain: Keychain) -> Self {
        Self { keychain }
    }

    /// Validate credentials by discovering calendars directly from them, before any
    /// account or keychain entry exists — proves the URL + password before anything
    /// is persisted.
    pub async fn discover_with(creds: &CaldavCredentials) -> AppResult<Vec<RemoteCalendar>> {
        let transport = ReqwestDav::new(creds.username.clone(), creds.password.clone());
        Ok(discovery::discover_calendars(&transport, &creds.base_url).await?)
    }

    fn credentials(&self, account: &SyncAccountRow) -> AppResult<CaldavCredentials> {
        self.credentials_by_id(&account.id)
    }

    fn credentials_by_id(&self, account_id: &str) -> AppResult<CaldavCredentials> {
        stored_credentials(&self.keychain, account_id)
    }
}

/// Load + deserialize an account's keychain blob. A keychain miss or a blob that no
/// longer reads maps to a user-actionable "reconnect needed", not a transient network
/// error; a keychain that can't be reached right now is retried as offline.
///
/// Free rather than a method because the reconnect command needs the stored server
/// URL and username while still owning the keychain to write the new blob back.
pub(crate) fn stored_credentials(
    keychain: &Keychain,
    account_id: &str,
) -> AppResult<CaldavCredentials> {
    let blob = keychain.load(account_id).map_err(|e| {
        if e.is_reconnect_needed() {
            AppError::Invalid("CalDAV credentials missing — reconnect the account".into())
        } else {
            AppError::Network(e.to_string())
        }
    })?;
    CaldavCredentials::from_blob(&blob).map_err(|e| {
        // serde's message can quote the blob, so only its category and position are logged.
        log::warn!(
            "caldav_credentials_unreadable account={account_id} serde={:?} at {}:{}",
            e.classify(),
            e.line(),
            e.column()
        );
        AppError::Invalid(
            "Pikos can't read this account's saved sign-in. Disconnect it and connect it again."
                .into(),
        )
    })
}

impl CalendarProvider for CaldavProvider {
    async fn list_calendars(&self, account: &SyncAccountRow) -> AppResult<Vec<RemoteCalendar>> {
        let creds = self.credentials(account)?;
        let transport = ReqwestDav::new(creds.username, creds.password);
        Ok(discovery::discover_calendars(&transport, &creds.base_url).await?)
    }

    async fn sync(
        &self,
        calendar: &SyncCalendarRow,
        since: Option<SyncToken>,
    ) -> AppResult<SyncDelta> {
        let creds = self.credentials_by_id(&calendar.account_id)?;
        let transport = ReqwestDav::new(creds.username, creds.password);
        Ok(sync::sync_calendar(&transport, &calendar.calendar_id, since.as_ref()).await?)
    }

    async fn fetch_event(
        &self,
        calendar: &SyncCalendarRow,
        event_ref: &str,
    ) -> AppResult<EventUpsert> {
        let creds = self.credentials_by_id(&calendar.account_id)?;
        let transport = ReqwestDav::new(creds.username, creds.password);
        Ok(sync::fetch_one(&transport, &calendar.calendar_id, event_ref).await?)
    }

    async fn current_sync_token(&self, calendar: &SyncCalendarRow) -> AppResult<Option<SyncToken>> {
        let creds = self.credentials_by_id(&calendar.account_id)?;
        let transport = ReqwestDav::new(creds.username, creds.password);
        Ok(sync::current_sync_token(&transport, &calendar.calendar_id).await?)
    }

    async fn current_ctag(&self, calendar: &SyncCalendarRow) -> AppResult<Option<String>> {
        let creds = self.credentials_by_id(&calendar.account_id)?;
        let transport = ReqwestDav::new(creds.username, creds.password);
        Ok(sync::current_ctag(&transport, &calendar.calendar_id).await?)
    }
}
