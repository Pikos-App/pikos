//! CalDAV connection credentials — the single opaque keychain blob per
//! `sync_account` (the parallel of Google serializing its tokens into one blob).
//! Never persisted to SQLite; `sync_account` holds only the row id that keys it.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CaldavCredentials {
    pub base_url: String,
    pub username: String,
    pub password: String,
}

impl CaldavCredentials {
    pub fn to_blob(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string(self)
    }

    pub fn from_blob(blob: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(blob)
    }
}

/// One spelling for a CalDAV server, from whatever the user typed:
/// `Caldav.fastmail.com`, `caldav.fastmail.com` and `https://caldav.fastmail.com/` are one
/// server, so they are one account rather than three that each sync every event.
///
/// The path's case is kept, because a CalDAV path is case-sensitive even when the host is
/// not. A string that doesn't parse comes back trimmed rather than rejected; discovery
/// reports a bad server better than this can.
pub fn caldav_base_url(typed: &str) -> String {
    let trimmed = typed.trim();
    let has_scheme = ["http://", "https://"].iter().any(|scheme| {
        trimmed
            .get(..scheme.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(scheme))
    });
    let with_scheme = if has_scheme {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };

    match url::Url::parse(&with_scheme) {
        Ok(url) => url.into(),
        Err(_) => trimmed.to_string(),
    }
}

/// The name a CalDAV account is shown and matched by on reconnect: `username · server`,
/// with the server already reduced by [`caldav_base_url`].
pub fn caldav_account_identity(username: &str, base_url: &str) -> String {
    format!("{} · {}", username.trim(), base_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blob_round_trips() {
        let creds = CaldavCredentials {
            base_url: "https://caldav.fastmail.com/".into(),
            username: "me@example.com".into(),
            password: "app-specific-pw".into(),
        };
        let restored = CaldavCredentials::from_blob(&creds.to_blob().unwrap()).unwrap();
        assert_eq!(creds, restored);
    }

    // qa: SYNC-03:3
    #[test]
    fn every_spelling_of_one_server_reduces_to_one() {
        let spellings = [
            "caldav.fastmail.com",
            "Caldav.Fastmail.com",
            "  CALDAV.FASTMAIL.COM  ",
            "https://caldav.fastmail.com",
            "HTTPS://caldav.fastmail.com/",
        ]
        .map(caldav_base_url);

        assert_eq!(spellings, ["https://caldav.fastmail.com/"; 5]);
    }

    #[test]
    fn a_servers_path_keeps_its_case() {
        assert_eq!(
            caldav_base_url("https://Example.com/DAV/Home"),
            "https://example.com/DAV/Home"
        );
    }

    #[test]
    fn plain_http_is_kept() {
        assert_eq!(
            caldav_base_url("http://nas.local:5232"),
            "http://nas.local:5232/"
        );
    }

    #[test]
    fn an_address_that_does_not_parse_comes_back_trimmed() {
        assert_eq!(caldav_base_url("  https://  "), "https://");
    }

    // qa: SYNC-03:3
    #[test]
    fn a_bare_host_and_the_host_in_capitals_name_one_account() {
        let identities = ["caldav.fastmail.com", "CALDAV.FASTMAIL.COM"]
            .map(|typed| caldav_account_identity(" me@example.com ", &caldav_base_url(typed)));

        assert_eq!(
            identities,
            ["me@example.com · https://caldav.fastmail.com/"; 2]
        );
    }

    #[test]
    fn an_unreadable_caldav_credential_is_a_reconnect_that_quotes_none_of_it() {
        let keychain = crate::test_support::memory_keychain();
        keychain
            .store(
                "acc",
                r#"{"base_url":"https://x/","username":"me","password":"hunter2-secr"#,
            )
            .unwrap();

        let err = crate::caldav::stored_credentials(&keychain, "acc").unwrap_err();

        assert!(
            matches!(err, pikos_db::error::AppError::Invalid(_)),
            "got {err:?}"
        );
        assert!(!err.to_string().contains("hunter2"), "{err}");
    }
}
