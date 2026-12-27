//! The Settings half of iCloud sync on the Mac: whether it's on, the line under the switch, and the
//! switch itself. Every build registers these commands. One compiled without the `icloud-sync`
//! feature answers that sync isn't in it, and its frontend, built without `VITE_ICLOUD_SYNC`, never
//! asks.

use serde::Serialize;
use tauri::State;

use super::DbState;
use crate::error::AppResult;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ICloudSyncState {
    pub on: bool,
    pub text: String,
    pub action: String,
    /// A fetch or send is under way.
    pub syncing: bool,
    /// What the sidebar says while syncing: how far a big send or fetch has got, or just that one is under way.
    pub progress: String,
    /// Sync can't go on until something changes, such as signing in, room in iCloud, or the
    /// person choosing what to do.
    pub stopped: bool,
    /// Whether deleting, restoring or importing has to wait for iCloud.
    pub guard: UnsentGuard,
    /// Changes on this device that iCloud doesn't have yet, counted as this is read.
    pub to_send: i64,
    /// How much of a send big enough to count has gone.
    pub sent_percent: Option<i64>,
}

/// `UnsentGuard.swift` holds the phone's copy of this rule and what each case means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(
    not(any(test, all(target_os = "macos", feature = "icloud-sync"))),
    expect(dead_code, reason = "only a build with iCloud sync decides one")
)]
pub enum UnsentGuard {
    Clear,
    Sending,
    Stuck,
}

#[cfg(any(test, all(target_os = "macos", feature = "icloud-sync")))]
impl UnsentGuard {
    pub fn new(to_send: i64, syncing: bool, stopped: bool, refused: i64) -> Self {
        let only_refused_left = to_send <= refused;

        if syncing {
            Self::Sending
        } else if to_send == 0 {
            Self::Clear
        } else if stopped || only_refused_left {
            Self::Stuck
        } else {
            Self::Sending
        }
    }
}

#[cfg(not(all(target_os = "macos", feature = "icloud-sync")))]
fn unavailable() -> crate::error::AppError {
    crate::error::AppError::Invalid("iCloud sync isn’t in this build".into())
}

#[tauri::command]
pub async fn icloud_sync_state(state: State<'_, DbState>) -> AppResult<ICloudSyncState> {
    #[cfg(all(target_os = "macos", feature = "icloud-sync"))]
    return super::icloud::state(&state.get_pool().await?).await;
    #[cfg(not(all(target_os = "macos", feature = "icloud-sync")))]
    {
        let _ = state;
        Err(unavailable())
    }
}

#[tauri::command]
pub async fn icloud_sync_set(state: State<'_, DbState>, on: bool) -> AppResult<()> {
    #[cfg(all(target_os = "macos", feature = "icloud-sync"))]
    return super::icloud::set_on(&state.get_pool().await?, on).await;
    #[cfg(not(all(target_os = "macos", feature = "icloud-sync")))]
    {
        let _ = (state, on);
        Err(unavailable())
    }
}

#[tauri::command]
pub async fn icloud_sync_report(state: State<'_, DbState>) -> AppResult<String> {
    #[cfg(all(target_os = "macos", feature = "icloud-sync"))]
    return super::icloud::report(&state.get_pool().await?).await;
    #[cfg(not(all(target_os = "macos", feature = "icloud-sync")))]
    {
        let _ = state;
        Err(unavailable())
    }
}

#[tauri::command]
pub async fn icloud_sync_act(state: State<'_, DbState>) -> AppResult<()> {
    #[cfg(all(target_os = "macos", feature = "icloud-sync"))]
    return super::icloud::act(&state.get_pool().await?).await;
    #[cfg(not(all(target_os = "macos", feature = "icloud-sync")))]
    {
        let _ = state;
        Err(unavailable())
    }
}

#[cfg(test)]
mod tests {
    use super::UnsentGuard;

    #[test]
    fn unsent_changes_hold_bulk_actions_until_sent_and_only_warn_when_stuck() {
        let cases = [
            ("up to date", (0, false, false, 0), UnsentGuard::Clear),
            (
                "waiting to send",
                (4, false, false, 0),
                UnsentGuard::Sending,
            ),
            ("sending", (4, true, false, 0), UnsentGuard::Sending),
            ("receiving", (0, true, false, 0), UnsentGuard::Sending),
            ("stopped", (4, false, true, 0), UnsentGuard::Stuck),
            ("stopped, all sent", (0, false, true, 0), UnsentGuard::Clear),
            (
                "only refused left",
                (2, false, false, 2),
                UnsentGuard::Stuck,
            ),
            (
                "an edit after a refusal",
                (3, false, false, 2),
                UnsentGuard::Sending,
            ),
        ];

        for (name, (to_send, syncing, stopped, refused), expected) in cases {
            assert_eq!(
                UnsentGuard::new(to_send, syncing, stopped, refused),
                expected,
                "{name}"
            );
        }
    }
}
