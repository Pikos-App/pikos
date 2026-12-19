//! Feeds `pikos_calendar_sync::run_sync_loop` from a tokio interval, window focus, and
//! explicit pokes; this file is only the platform half of the `TriggerSource` seam.

use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

use pikos_calendar_sync::{
    run_sync_loop, AnyProvider, Keychain, PassReport, SchedulerConfig, SyncTrigger, TriggerSource,
};

use super::DbState;

/// Poll cadence while the app is open. Every install's Google polls draw on one
/// shared per-minute project quota, so the background poll stays slow; switching
/// back to the window is what makes a change feel immediate (`min_focus_gap`).
const POLL_INTERVAL: Duration = Duration::from_secs(5 * 60);

/// Emitted after a background pass that changed page data; the frontend
/// listens and reloads (see `useSyncAppliedReload`).
pub(crate) const SYNC_APPLIED_EVENT: &str = "calendar-sync:applied";

/// Emitted after every completed pass, changed or not: the panel's freshness moves on a
/// no-change poll, and an enable's backfill lands after the toggle's own read. Separate
/// from the applied event, whose `changed` gate exists to stop a reload on every poll.
const SYNC_PASS_EVENT: &str = "calendar-sync:pass";

/// The pass event's payload. An offline calendar is an outcome rather than a failure, so an
/// account named here answered with something sync couldn't use, which the not-syncing banner
/// says apart from not reaching it at all.
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PassSummary<'a> {
    failed_account_ids: Vec<&'a str>,
}

impl<'a> PassSummary<'a> {
    fn of(report: &'a PassReport) -> Self {
        let mut failed_account_ids: Vec<&str> = report
            .errors
            .iter()
            .map(|f| f.account_id.as_str())
            .collect();
        failed_account_ids.sort_unstable();
        failed_account_ids.dedup();
        Self { failed_account_ids }
    }
}

pub struct SyncTriggerSender(mpsc::Sender<SyncTrigger>);

impl SyncTriggerSender {
    pub fn new() -> (Self, mpsc::Receiver<SyncTrigger>) {
        // A full buffer means a poll is already pending — dropping the extra
        // trigger is correct, so the tiny capacity + `try_send` suffice.
        let (tx, rx) = mpsc::channel(4);
        (Self(tx), rx)
    }

    fn send(&self, trigger: SyncTrigger) {
        let _ = self.0.try_send(trigger);
    }
}

pub fn on_focus(app: &AppHandle) {
    app.state::<SyncTriggerSender>().send(SyncTrigger::Focus);
}

/// Generic over the runtime: a command taking a concrete `AppHandle` can't be registered
/// under `MockRuntime`, which puts it out of reach of the IPC argument tests.
pub fn poke<R: tauri::Runtime>(app: &AppHandle<R>) {
    app.state::<SyncTriggerSender>().send(SyncTrigger::Poke);
}

struct DesktopTriggers {
    rx: mpsc::Receiver<SyncTrigger>,
    interval: tokio::time::Interval,
}

impl TriggerSource for DesktopTriggers {
    async fn next(&mut self) -> Option<SyncTrigger> {
        tokio::select! {
            _ = self.interval.tick() => Some(SyncTrigger::Interval),
            trigger = self.rx.recv() => trigger,
        }
    }
}

pub async fn run(app: AppHandle, rx: mpsc::Receiver<SyncTrigger>) {
    // The frontend calls connect_db after mount — wait for the pool so the interval's
    // first tick becomes the launch sync instead of a dropped trigger.
    loop {
        if app.state::<DbState>().get_pool().await.is_ok() {
            break;
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    log::info!("Calendar-sync scheduler started");

    let mut interval = tokio::time::interval(POLL_INTERVAL);
    // After a sleep/wake gap, run once and re-space — don't burst missed ticks.
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    let pool_app = app.clone();
    run_sync_loop(
        DesktopTriggers { rx, interval },
        move || {
            let app = pool_app.clone();
            async move { app.state::<DbState>().get_pool().await.ok() }
        },
        |account| AnyProvider::for_account(account, Keychain::system()),
        SchedulerConfig::default(),
        super::watch::suppress_begin,
        move |report: &PassReport| {
            super::watch::suppress_end(super::watch::TRAILING_COVER);
            for failure in &report.errors {
                // `log_summary`, not Display, which can echo SQL fragments or user-derived
                // values. The calendar-sync crate logs the cause beside it.
                log::warn!(
                    "calendar_sync_pass_failed account={} calendar={} error={}",
                    failure.account_id,
                    failure.calendar_id.as_deref().unwrap_or("none"),
                    failure.error.log_summary()
                );
            }
            if report.changed {
                log::info!("calendar_sync_applied_changes");
                let _ = app.emit(SYNC_APPLIED_EVENT, ());
            }
            let _ = app.emit(SYNC_PASS_EVENT, PassSummary::of(report));
        },
    )
    .await;
}
