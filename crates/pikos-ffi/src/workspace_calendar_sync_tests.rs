//! The phone's calendar sync through the calls its Settings screen and foreground return make,
//! against a recorded Fastmail account, with an in-memory keychain standing in for the phone's.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test code: a panic is how a test fails"
)]

use std::sync::Arc;

use pikos_calendar_sync::memory_store::MemoryStore;
use pikos_calendar_sync::replay::{fixture, recording, Replay};

use super::Workspace;

/// A file rather than `:memory:`, because a relaunch opens the same path again.
struct TempPath(String);

impl TempPath {
    fn new() -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock is after the epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("pikos-ffi-calendar-{nanos}.db"));
        TempPath(path.to_string_lossy().into_owned())
    }
}

impl Drop for TempPath {
    fn drop(&mut self) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", self.0));
        }
    }
}

async fn titles(workspace: &Workspace) -> Vec<String> {
    sqlx::query_scalar("SELECT title FROM pages ORDER BY title")
        .fetch_all(&workspace.pool)
        .await
        .expect("read the page titles")
}

/// What the phone does on return to the foreground: sync every account not waiting on a password.
async fn sync_all(workspace: &Workspace) {
    for entry in workspace.sync_status().await.expect("read the accounts") {
        assert!(
            !entry.account.reconnect_needed,
            "the relaunch lost the account's password"
        );

        let results = workspace
            .sync_account_now(entry.account.id.clone())
            .await
            .expect("sync");
        assert!(
            results.iter().all(|r| r.status == "synced"),
            "a calendar didn't sync: {results:?}"
        );
    }
}

// qa: IOS-51, IOS-78
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_connected_calendar_survives_a_relaunch_and_the_next_foreground_brings_its_changes() {
    let replay = Replay::start(&fixture(&recording("fastmail"))).await;
    let db = TempPath::new();
    let keychain = MemoryStore::default();

    let first_launch: Arc<Workspace> = Workspace::open_with_keychain(&db.0, keychain.keychain())
        .await
        .expect("open");
    let connected = first_launch
        .connect_caldav(
            replay.url.replace("http://", "HTTP://"),
            "pikos".to_string(),
            "replay-password".to_string(),
        )
        .await
        .expect("connect");
    assert_eq!(
        connected.account.display_name,
        format!("pikos · {}/", replay.url)
    );
    assert!(titles(&first_launch).await.is_empty());

    for calendar in &connected.calendars {
        first_launch
            .set_calendar_enabled(calendar.id.clone(), true)
            .await
            .expect("turn the calendar on");
    }
    first_launch
        .sync_account_now(connected.account.id.clone())
        .await
        .expect("sync on turning a calendar on");

    let seeded = titles(&first_launch).await;
    assert!(seeded.iter().any(|t| t == "Team standup"), "{seeded:?}");
    drop(first_launch);

    let relaunched = Workspace::open_with_keychain(&db.0, keychain.keychain())
        .await
        .expect("reopen");
    for _ in 0..20 {
        if replay.spent() {
            break;
        }
        sync_all(&relaunched).await;
    }

    assert!(replay.spent(), "twenty syncs didn't use up the recording");
    assert_eq!(replay.unanswered(), Vec::<String>::new());
    let after = titles(&relaunched).await;
    assert!(
        after.iter().any(|t| t == "Team standup (new room)"),
        "{after:?}"
    );
    assert!(!after.iter().any(|t| t == "Company offsite"), "{after:?}");
}
