//! The sync engine: the provider-blind loop that turns one calendar poll into
//! page writes. It is the only place that sequences a [`CalendarProvider`] with
//! the shared reconciler and owns the per-calendar bookkeeping the trait
//! deliberately leaves out — cursor storage, post-backfill token bootstrap,
//! orphan-master resolution, and the offline/reconnect classification the UI
//! reads.
//!
//! **Atomic token advance.** A poll's stored cursor (`sync_calendar.sync_token`)
//! is advanced only after the whole run — reconcile *and* any orphan-master
//! fetch — succeeds. A transient failure anywhere short-circuits before the
//! advance, so the next poll re-runs from the same cursor and the reconciler's
//! idempotency (etag no-op, identity dedup) absorbs the re-delivery. No work is
//! buffered across runs.
//!
//! **Accepted backfill/bootstrap race.** A full enumerate carries no cursor, so
//! after reconcile the engine makes a *second* call to fetch the current token
//! (`current_sync_token`). An upstream change landing in that seconds-wide gap is
//! reflected in the fetched token but not in the just-applied delta — the cursor
//! now sits past a change we never ingested, so the next incremental poll skips
//! it. The change resurfaces only when that event next changes (bumping it past
//! the cursor again). Accepted, not fixed: closing it needs a provider-atomic
//! "enumerate-with-token" the CalDAV/Google APIs don't offer, and a full
//! re-enumerate (focus poll, token rejection) recovers it regardless.
//!
//! Scheduling (window-focus + interval polling) is **not** here — that's the
//! command/UI layer. This module is the unit of work a scheduler calls.

use std::time::Instant;

use chrono::{DateTime, Duration, Utc};
use pikos_db::error::{AppError, AppResult};
use pikos_db::reconciler::{reconcile, MissingMaster, ReconcileContext, ReconcileOutcome};
use pikos_db::sync::{SyncAccountRow, SyncCalendarRow};
use pikos_db::sync_commands::{advance_calendar_cursor_impl, mark_calendar_polled_impl};
use pikos_db::sync_delta::{CalendarProvider, SyncDelta, SyncToken, UpsertItem};
use pikos_db::tx::retry_on_busy;

#[cfg(test)]
#[path = "engine_tests.rs"]
mod engine_tests;

/// How long a poll that brought nothing waits on the server before it's worth a log line.
const SLOW_FETCH: std::time::Duration = std::time::Duration::from_secs(5);

/// Transport and credential failures are expected operating states, so they map to
/// variants rather than `Err`. Only a genuine bug (DB/serde/internal) is an `Err`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncOutcome {
    /// Synced cleanly. `full_resync` is true when a rejected cursor forced a
    /// re-enumerate (still idempotent); false for an incremental delta or the
    /// first backfill. `changed` is true when the poll mutated page data — from
    /// the reconciler's applied-write count plus sweep removals, *not* delta
    /// size — so a no-op full re-enumerate reports `false` and a sweep-only
    /// deletion reports `true`.
    Synced { full_resync: bool, changed: bool },
    /// Transport failure: the stored cursor is kept and the next poll retries.
    Offline,
    /// Credentials missing or rejected. Polling stops until the user reconnects;
    /// already-synced pages stay viewable.
    ReconnectNeeded,
}

/// `folder_id` is the calendar's system folder, resolved by the caller: the engine
/// never decides folder policy.
pub async fn sync_calendar<P: CalendarProvider>(
    pool: &sqlx::SqlitePool,
    provider: &P,
    account: &SyncAccountRow,
    calendar: &SyncCalendarRow,
    folder_id: &str,
) -> AppResult<SyncOutcome> {
    match run(pool, provider, account, calendar, folder_id).await {
        Ok(outcome) => {
            note_reachable(&calendar.id, true, None);
            Ok(outcome)
        }
        // CalDAV flattens keychain-miss and 401/403 alike to `Invalid`.
        Err(e @ AppError::Network(_)) => {
            note_reachable(&calendar.id, false, Some(&e));
            Ok(SyncOutcome::Offline)
        }
        Err(e @ AppError::Invalid(_)) => {
            log::info!(
                "calendar_sync_credential_refused calendar={} cause={}",
                calendar.id,
                log_cause(&e)
            );
            Ok(SyncOutcome::ReconnectNeeded)
        }
        Err(e) => Err(e),
    }
}

/// What failed, for a log line. The variants that wrap foreign text (sqlx, serde, io) go through
/// `log_summary`. The rest carry text this crate and `pikos-db`'s sync writers build from fixed
/// words, ids, operation names, HTTP statuses and reqwest's failure chain with the URL stripped,
/// so the message itself is the cause.
pub(crate) fn log_cause(e: &AppError) -> String {
    match e {
        AppError::Network(m)
        | AppError::Invalid(m)
        | AppError::NotFound(m)
        | AppError::Conflict(m)
        | AppError::Internal(m) => format!("{}: {m}", e.kind()),
        other => other.log_summary(),
    }
}

/// Calendars whose latest poll in this process couldn't reach the provider. Offline is
/// an outcome rather than an error, retried every pass, so the log records only the
/// change each way.
static UNREACHABLE: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(Default::default);

fn note_reachable(calendar_id: &str, reachable: bool, cause: Option<&AppError>) {
    let mut unreachable = UNREACHABLE.lock().unwrap_or_else(|e| e.into_inner());
    if reachable {
        if unreachable.remove(calendar_id) {
            log::info!("calendar_sync_reachable_again calendar={calendar_id}");
        }
    } else if unreachable.insert(calendar_id.to_string()) {
        let cause = cause.map(log_cause).unwrap_or_default();
        log::info!("calendar_sync_unreachable calendar={calendar_id} cause={cause}");
    }
}

async fn run<P: CalendarProvider>(
    pool: &sqlx::SqlitePool,
    provider: &P,
    account: &SyncAccountRow,
    calendar: &SyncCalendarRow,
    folder_id: &str,
) -> AppResult<SyncOutcome> {
    let ctx = ReconcileContext {
        account_id: calendar.account_id.clone(),
        calendar_id: calendar.calendar_id.clone(),
        provider: account.provider.clone(),
        folder_id: folder_id.to_string(),
        window_start: pikos_db::reconciler::backfill_window_start(),
    };

    let since = calendar.sync_token.clone().map(SyncToken);
    let had_cursor = since.is_some();
    let asked = Instant::now();

    // A token-less collection would otherwise re-enumerate every poll; skip when
    // the change-tag matches the stored one and no periodic safety re-enumerate is
    // due. Fetched before the enumerate so a mid-gap change isn't masked by a
    // newer stored ctag — convergent, never lossy.
    let ctag = if had_cursor {
        None
    } else {
        provider
            .current_ctag(calendar)
            .await
            .unwrap_or_else(|e| best_effort_miss("ctag", calendar, &e))
    };
    if !had_cursor && can_skip_enumerate(calendar, ctag.as_deref()) {
        mark_calendar_polled_impl(pool, &calendar.id).await?;
        return Ok(SyncOutcome::Synced {
            full_resync: false,
            changed: false,
        });
    }

    let delta = provider.sync(calendar, since).await?;
    let fetching = asked.elapsed();

    // See `SyncDelta::full_enumerate` — `next_token.is_none()` can't stand in,
    // since Google's full enumerate still carries a `nextSyncToken`.
    let was_full = delta.full_enumerate;
    if was_full && had_cursor {
        log::info!(
            "calendar_sync_cursor_rejected calendar={} re-enumerating the window",
            calendar.id
        );
    }

    let writing = Instant::now();
    let outcome = reconcile_batched(pool, &ctx, &delta).await?;
    let mut written_in = writing.elapsed();

    let asked_for_series = Instant::now();
    let resolved_masters = resolve_missing_masters(
        pool,
        provider,
        &ctx,
        calendar,
        &delta,
        &outcome.missing_masters,
    )
    .await?;
    let resolving_series = asked_for_series.elapsed();

    let sweeping = Instant::now();
    let swept = sweep_absent_events(pool, &ctx, &delta, &resolved_masters).await?;
    let ended = pikos_db::reconciler::remove_ended_series(pool, &ctx).await?;
    written_in += sweeping.elapsed();

    let changed = outcome.applied > 0 || !resolved_masters.is_empty() || swept > 0 || ended > 0;
    // Counts and times only, and only for a poll that brought something or kept the server's answer
    // waiting: a line every five minutes per calendar would roll the capped log over in days.
    let brought_something = was_full || !delta.upserts.is_empty() || !delta.removals.is_empty();
    if brought_something || fetching > SLOW_FETCH {
        log::info!(
            "calendar_sync_poll calendar={} kind={} events={} removals={} applied={} fetch_ms={} series_ms={} write_ms={}",
            calendar.id,
            if was_full { "full" } else { "incremental" },
            delta.upserts.len(),
            delta.removals.len(),
            outcome.applied,
            fetching.as_millis(),
            resolving_series.as_millis(),
            written_in.as_millis()
        );
    }

    let next = match delta.next_token {
        Some(token) => Some(token),
        // Best-effort bootstrap: a failure here just leaves the cursor null, so the
        // next poll re-enumerates and retries — wasteful but convergent, never wrong.
        None => provider
            .current_sync_token(calendar)
            .await
            .unwrap_or_else(|e| best_effort_miss("sync_token", calendar, &e)),
    };
    advance_calendar_cursor_impl(pool, &calendar.id, next.as_ref(), was_full, ctag.as_deref())
        .await?;

    Ok(SyncOutcome::Synced {
        full_resync: was_full && had_cursor,
        changed,
    })
}

/// A best-effort read that failed: the poll carries on as if the server had none, which costs a
/// re-enumerate, never a change. Logged so a server that always fails it can be seen, except when
/// offline: the poll's own request fails the same way and is logged once, where this would repeat
/// every poll.
fn best_effort_miss<T>(read: &str, calendar: &SyncCalendarRow, e: &AppError) -> Option<T> {
    if !matches!(e, AppError::Network(_)) {
        log::info!(
            "calendar_sync_{read}_unread calendar={} cause={}",
            calendar.id,
            log_cause(e)
        );
    }
    None
}

/// Runs `reconciler::sweep_absent` on a full authoritative enumerate; no-op otherwise.
/// Runs after the upserts commit, so every returned event is `active` and survives.
/// Returns how many pages it removed.
async fn sweep_absent_events(
    pool: &sqlx::SqlitePool,
    ctx: &ReconcileContext,
    delta: &SyncDelta,
    resolved_masters: &[String],
) -> AppResult<usize> {
    let Some(window_start) = &delta.authoritative_from else {
        return Ok(0);
    };
    let mut present: std::collections::HashSet<String> = delta
        .upserts
        .iter()
        .filter_map(|item| match item {
            UpsertItem::Event(ev) => Some(ev.core.external_id.clone()),
            UpsertItem::Occurrence(_) => None,
        })
        .collect();
    // Spare unresolved-but-present resources from the sweep (see `unresolved_present`).
    present.extend(delta.unresolved_present.iter().cloned());
    // Spare masters fetched this pass to resolve an occurrence — absent from
    // `upserts`, they'd otherwise be detached/deleted in the pass that created them.
    present.extend(resolved_masters.iter().cloned());
    retry_on_busy(|| pikos_db::reconciler::sweep_absent(pool, ctx, &present, window_start)).await
}

/// Above this many delta items, commit the upserts in batches instead of one
/// transaction — a busy calendar's initial backfill would otherwise hold the
/// write lock long enough to stall interactive writes. Small deltas keep the
/// reconciler's single-transaction all-or-nothing semantics.
const RECONCILE_BATCH: usize = 200;

/// A token-less calendar re-enumerates at least this often regardless of ctag,
/// bounding staleness when a server's `getctag` doesn't move on change. The ctag
/// skip is an optimisation over this backstop, not the sole guarantee.
const FORCE_FULL_INTERVAL_HOURS: i64 = 6;

/// Whole-event/series upserts batch freely; occurrence deltas (which may reference a
/// master in the same delta) and removals run last, so a master is stored before its
/// override and only that final pass can surface a missing master.
async fn reconcile_batched(
    pool: &sqlx::SqlitePool,
    ctx: &ReconcileContext,
    delta: &SyncDelta,
) -> AppResult<ReconcileOutcome> {
    if delta.upserts.len() + delta.removals.len() <= RECONCILE_BATCH {
        return reconcile_safe(pool, ctx, delta).await;
    }

    let mut events: Vec<UpsertItem> = Vec::new();
    let mut tail: Vec<UpsertItem> = Vec::new();
    for item in &delta.upserts {
        match item {
            UpsertItem::Event(_) => events.push(item.clone()),
            UpsertItem::Occurrence(_) => tail.push(item.clone()),
        }
    }

    let mut applied = 0;
    for batch in events.chunks(RECONCILE_BATCH) {
        let sub = SyncDelta {
            upserts: batch.to_vec(),
            ..Default::default()
        };
        applied += reconcile_safe(pool, ctx, &sub).await?.applied;
        #[cfg(test)]
        pause_between_batches().await;
    }

    if tail.is_empty() && delta.removals.is_empty() {
        return Ok(ReconcileOutcome {
            missing_masters: vec![],
            applied,
        });
    }
    // Occurrences + removals, once every master in this delta is stored.
    let sub = SyncDelta {
        upserts: tail,
        removals: delta.removals.clone(),
        ..Default::default()
    };
    let mut outcome = reconcile_safe(pool, ctx, &sub).await?;
    outcome.applied += applied;
    Ok(outcome)
}

#[cfg(test)]
tokio::task_local! {
    /// Set by a test around one sync: after each committed batch the backfill hands the
    /// test a resume handle and waits, so the test can act while no batch holds the write
    /// lock. Task-local, so a test running beside it in the same binary never pauses.
    pub(crate) static BATCH_GATE: tokio::sync::mpsc::UnboundedSender<tokio::sync::oneshot::Sender<()>>;
}

#[cfg(test)]
async fn pause_between_batches() {
    let Ok(gate) = BATCH_GATE.try_with(Clone::clone) else {
        return;
    };
    let (resume, wait) = tokio::sync::oneshot::channel();
    if gate.send(resume).is_ok() {
        let _ = wait.await;
    }
}

/// `reconcile` under WAL busy/snapshot retry. Its deferred read-then-write can
/// lose the snapshot race (`SQLITE_BUSY_SNAPSHOT`, 517) — which `busy_timeout`
/// can't clear — when a sync poll collides with the editor; each retry opens a
/// fresh transaction and re-reads, so the write self-heals instead of dropping.
async fn reconcile_safe(
    pool: &sqlx::SqlitePool,
    ctx: &ReconcileContext,
    delta: &SyncDelta,
) -> AppResult<ReconcileOutcome> {
    retry_on_busy(|| reconcile(pool, ctx, delta)).await
}

/// Fetches the one master per orphan occurrence delta (`fetch_event`, not a
/// full-series re-fetch) and re-reconciles it with its occurrences.
///
/// A `404` means the master is gone upstream: the occurrence delta is dropped
/// (terminal, cursor may advance). Any other error blocks the advance, so the run
/// retries next poll. Returns the fetched masters' external ids so the sweep can
/// spare them and the `changed` signal can see them.
async fn resolve_missing_masters<P: CalendarProvider>(
    pool: &sqlx::SqlitePool,
    provider: &P,
    ctx: &ReconcileContext,
    calendar: &SyncCalendarRow,
    original: &SyncDelta,
    missing: &[MissingMaster],
) -> AppResult<Vec<String>> {
    if missing.is_empty() {
        return Ok(vec![]);
    }

    let mut resolved = SyncDelta::default();
    let mut master_ids = Vec::new();
    let mut not_found = 0;
    for mm in missing {
        match provider.fetch_event(calendar, &mm.series_ref).await {
            Ok(master) => {
                master_ids.push(master.core.external_id.clone());
                resolved.upserts.push(UpsertItem::Event(master));
                for item in &original.upserts {
                    if let UpsertItem::Occurrence(occ) = item {
                        if occ.ical_uid == mm.ical_uid {
                            resolved.upserts.push(item.clone());
                        }
                    }
                }
            }
            Err(AppError::NotFound(_)) => not_found += 1,
            Err(e) => return Err(e),
        }
    }
    log::info!(
        "calendar_sync_fetched_series calendar={} asked={} found={} not_found={not_found}",
        calendar.id,
        missing.len(),
        master_ids.len()
    );

    if resolved.upserts.is_empty() {
        return Ok(vec![]);
    }
    // The fetched masters are present, so a lingering signal here is a provider bug.
    reconcile_safe(pool, ctx, &resolved).await?;
    Ok(master_ids)
}

/// Whether a token-less poll may skip enumerating: the change-tag must be present
/// on both sides and match, and no periodic safety re-enumerate must be due. A
/// missing tag (no `getctag` support, or no stored tag yet) forces enumeration —
/// an unreliable tag degrades to bounded staleness, never a dropped change.
fn can_skip_enumerate(calendar: &SyncCalendarRow, current_ctag: Option<&str>) -> bool {
    let (Some(stored), Some(current)) = (calendar.ctag.as_deref(), current_ctag) else {
        return false;
    };
    stored == current && !force_full_due(calendar.last_full_sync_at.as_deref())
}

/// Whether the periodic safety re-enumerate is due. A missing or unparseable
/// timestamp counts as due, so the backstop errs toward enumerating.
fn force_full_due(last_full_sync_at: Option<&str>) -> bool {
    let Some(ts) = last_full_sync_at.and_then(|s| DateTime::parse_from_rfc3339(s).ok()) else {
        return true;
    };
    // Either way round: a timestamp from a clock since set back would otherwise never come due.
    Utc::now()
        .signed_duration_since(ts.with_timezone(&Utc))
        .abs()
        >= Duration::hours(FORCE_FULL_INTERVAL_HOURS)
}
