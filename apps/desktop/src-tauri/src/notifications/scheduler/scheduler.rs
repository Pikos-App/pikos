//! Background notification scheduler.
//!
//! Runs as a Tokio task, not JS setInterval, so it survives a backgrounded or throttled
//! webview. Ticks once per minute on the clock minute boundary.
//!
//! Two delivery paths:
//! 1. Per-reminder, at `scheduled_start - minutes_before` for timed events. All-day events are
//!    excluded: they'd fire at midnight-minus-N.
//! 2. Daily summary, once per local day, at quiet-hours-end or 07:00+ without quiet hours.
//!    It is also the catch-up for reminders that would have fired during quiet hours.

use std::collections::HashSet;
use std::time::Duration;

use chrono::{NaiveDate, Timelike};
use pikos_core::morning::{morning_summary, MorningFirst};
use pikos_db::DueReminder;
use sqlx::SqlitePool;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::db::DbState;

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSettings {
    pub enabled: bool,
    pub default_minutes_before: i64,
    /// Daily summary: one notification per day with today's schedule + overdue.
    pub overdue_alerts: bool,
    /// HH:MM, 24h. Inside quiet hours the summary defers to the first non-quiet tick after it
    /// (quiet hours can be daytime, e.g. a focus block).
    pub summary_time: String, // e.g. "07:00"
    pub quiet_hours_enabled: bool,
    pub quiet_hours_start: String, // e.g. "22:00"
    pub quiet_hours_end: String,   // e.g. "08:00"
}

impl Default for NotificationSettings {
    fn default() -> Self {
        NotificationSettings {
            enabled: true,
            default_minutes_before: 10,
            overdue_alerts: true,
            summary_time: "07:00".to_string(),
            quiet_hours_enabled: false,
            quiet_hours_start: "22:00".to_string(),
            quiet_hours_end: "08:00".to_string(),
        }
    }
}

pub struct NotificationSettingsState(pub tokio::sync::Mutex<NotificationSettings>);

impl NotificationSettingsState {
    pub fn new() -> Self {
        NotificationSettingsState(tokio::sync::Mutex::new(NotificationSettings::default()))
    }
}

#[derive(Clone, Default)]
struct SchedulerRuntime {
    /// Fast-path dedup; the DB marker row is the source of truth across restarts.
    last_summary_date: Option<NaiveDate>,
    /// Where the last successful tick's window ended. Tokio's timer doesn't advance while
    /// the machine sleeps, so after a wake two ticks can fall seconds apart and both collect
    /// a reminder in the overlap. Only a finished tick sets it, so a failed one's reminders
    /// are retried rather than skipped.
    last_window_end: Option<chrono::DateTime<chrono::Local>>,
    /// Where the window opened on the first tick held while macOS's permission prompt waited for
    /// an answer. Nothing can be shown until it's answered, so the window stays open from here.
    owed_since: Option<chrono::DateTime<chrono::Local>>,
}

/// Longer ago than this, a reminder nobody could be shown is left to the daily summary's overdue
/// count.
const LONGEST_CATCH_UP: chrono::Duration = chrono::Duration::hours(24);

/// Past this, "in 10 min" is no longer true of a reminder that waited for the prompt.
const LEAD_STAYS_TRUE_FOR: chrono::Duration = chrono::Duration::minutes(2);

/// Where this tick's window opens. Never more than 60 seconds back, so a wake delivers nothing for
/// the hours slept, unless reminders are owed from while the permission prompt waited.
fn window_start(
    runtime: &SchedulerRuntime,
    now: chrono::DateTime<chrono::Local>,
) -> chrono::DateTime<chrono::Local> {
    if let Some(owed_since) = runtime.owed_since {
        return owed_since.max(now - LONGEST_CATCH_UP);
    }

    let floor = now - chrono::Duration::seconds(60);
    runtime
        .last_window_end
        .filter(|end| *end > floor)
        .unwrap_or(floor)
}

/// Whether the system will show a notification, asked only when there is one to show.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Permission {
    Allowed,
    Off,
    /// The system's prompt is up and unanswered.
    Waiting,
}

pub struct SchedulerRuntimeState(tokio::sync::Mutex<SchedulerRuntime>);

impl SchedulerRuntimeState {
    pub fn new() -> Self {
        SchedulerRuntimeState(tokio::sync::Mutex::new(SchedulerRuntime::default()))
    }

    async fn lock(&self) -> tokio::sync::MutexGuard<'_, SchedulerRuntime> {
        self.0.lock().await
    }
}

#[tauri::command]
pub async fn update_notification_settings(
    state: tauri::State<'_, NotificationSettingsState>,
    settings: NotificationSettings,
) -> crate::error::AppResult<()> {
    *state.0.lock().await = settings;
    Ok(())
}

/// Tauri command: request OS notification permission. Returns true if granted. On macOS
/// it shows the system's prompt only to someone who hasn't answered it, and since macOS
/// never asks again once notifications are turned off, there it opens Pikos's page in
/// System Settings, and the panel's check on returning to the window sees the change.
#[tauri::command]
pub async fn request_notification_permission(
    app: tauri::AppHandle,
) -> crate::error::AppResult<bool> {
    #[cfg(target_os = "macos")]
    {
        let blocked = crate::notifications::macos::notifications_off().await;
        if blocked {
            open_settings_page(&app)?;
            return Ok(false);
        }

        Ok(!crate::notifications::macos::notifications_off_asking_first().await)
    }
    #[cfg(not(target_os = "macos"))]
    match app.notification().request_permission() {
        Ok(state) => Ok(state == tauri_plugin_notification::PermissionState::Granted),
        Err(e) => Err(crate::error::AppError::Internal(e.to_string())),
    }
}

/// Tauri command: check current notification permission status. On macOS it asks the
/// system, as a tick does: the plugin's desktop answer is always granted, so a denial in
/// System Settings never reached the panel's blocked banner.
#[tauri::command]
pub async fn check_notification_permission(app: tauri::AppHandle) -> crate::error::AppResult<bool> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        Ok(!crate::notifications::macos::notifications_off().await)
    }
    #[cfg(not(target_os = "macos"))]
    match app.notification().permission_state() {
        Ok(state) => Ok(state == tauri_plugin_notification::PermissionState::Granted),
        Err(e) => Err(crate::error::AppError::Internal(e.to_string())),
    }
}

/// Tauri command: open Pikos's page in System Settings → Notifications. Opened from
/// Rust because the webview's opener scope admits only web, mail and phone links.
#[tauri::command]
pub async fn open_notification_settings(app: tauri::AppHandle) -> crate::error::AppResult<()> {
    #[cfg(target_os = "macos")]
    open_settings_page(&app)?;
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_settings_page(app: &tauri::AppHandle) -> crate::error::AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let url = format!(
        "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={}",
        app.config().identifier
    );
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| crate::error::AppError::Internal(e.to_string()))
}

pub async fn run(app: AppHandle) {
    // The frontend calls connect_db after mount, so we poll until it's ready.
    loop {
        {
            let db_state = app.state::<crate::db::DbState>();
            if db_state.get_pool().await.is_ok() {
                break;
            }
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }

    log::info!("Notification scheduler started");

    loop {
        // An answered prompt ticks at once, so what waited for it shows as soon as it can.
        tokio::select! {
            () = tokio::time::sleep(until_next_minute(chrono::Local::now())) => {}
            () = permission_answered() => {}
        }

        if let Err(e) = check_and_fire(&app).await {
            // Tick failure is recoverable — next tick retries. Surface as
            // warn so a recurring underlying issue is visible. Pass the
            // sqlx error class only — the Display output can echo SQL
            // fragments and parameter values back into the log.
            log::warn!("scheduler_tick_failed kind={}", classify_sqlx(&e));
        }

        #[cfg(target_os = "macos")]
        if let Err(e) = withdraw_stale_reminders(&app).await {
            log::warn!("withdraw_stale_reminders_failed kind={}", classify_sqlx(&e));
        }
    }
}

#[cfg(target_os = "macos")]
use crate::notifications::macos::permission_answered;

/// Linux and Windows never ask.
#[cfg(not(target_os = "macos"))]
async fn permission_answered() {
    std::future::pending().await
}

/// Takes down delivered reminders that remind about nothing any more, whichever writer made
/// them stale: this app, the CLI, MCP or sync. Runs whether or not reminders are on, so
/// turning them off doesn't strand old ones.
#[cfg(target_os = "macos")]
async fn withdraw_stale_reminders(app: &AppHandle) -> Result<(), sqlx::Error> {
    let Ok(pool) = app.state::<DbState>().get_pool().await else {
        return Ok(());
    };
    let Some(delivered) = crate::notifications::macos::delivered_ids().await else {
        return Ok(());
    };
    if delivered.is_empty() {
        return Ok(());
    }

    let stale = pikos_db::withdrawn_notification_ids(&pool, &delivered).await?;
    if !stale.is_empty() {
        crate::notifications::macos::withdraw(&stale);
        log::info!("notifications_withdrawn count={}", stale.len());
    }

    Ok(())
}

fn until_next_minute(now: chrono::DateTime<chrono::Local>) -> Duration {
    let secs = 60 - now.second() as u64;
    let nanos = now.nanosecond() as u64;
    Duration::from_secs(secs) - Duration::from_nanos(nanos.min(secs * 1_000_000_000))
}

pub(super) use pikos_db::error::classify_sqlx;

fn is_quiet_hours(settings: &NotificationSettings, now: &chrono::DateTime<chrono::Local>) -> bool {
    if !settings.quiet_hours_enabled {
        return false;
    }

    let now_str = now.format("%H:%M").to_string();
    let start = &settings.quiet_hours_start;
    let end = &settings.quiet_hours_end;

    if start <= end {
        &now_str >= start && &now_str < end
    } else {
        &now_str >= start || &now_str < end
    }
}

/// Decide whether the daily summary should fire on this tick.
///
/// Once per local day, when overdue_alerts is on, it is not quiet, and `summary_time` has
/// passed. A summary time inside quiet hours defers to the first non-quiet tick after it,
/// overnight or daytime: 07:00 with 22:00–10:00 quiet defers to 10:00.
fn should_fire_daily_summary(
    runtime: &SchedulerRuntime,
    settings: &NotificationSettings,
    now_quiet: bool,
    now: &chrono::DateTime<chrono::Local>,
) -> bool {
    if !settings.overdue_alerts || now_quiet {
        return false;
    }
    let today = now.date_naive();
    if runtime.last_summary_date == Some(today) {
        return false;
    }
    let now_hm = now.format("%H:%M").to_string();
    now_hm >= settings.summary_time
}

struct DueBatch {
    reminders: Vec<DueReminder>,
    /// These waited for the permission prompt long enough that their leads no longer read true.
    late: bool,
    /// None of `reminders` may be delivered; they are carried so each can be recorded as a suppression.
    quiet: bool,
    summary: DueSummary,
}

#[derive(Debug, PartialEq)]
enum DueSummary {
    NotDue,
    /// Deliver nothing, and consume the day in memory so the rest of it stays query-free.
    AlreadyLogged,
    /// Zero counts suppress the notification, not the marker, or every later tick re-runs the counts.
    Due {
        today_count: i64,
        overdue_count: i64,
        first: Option<pikos_db::FirstTimedPage>,
    },
}

/// Quiet hours mark the batch `quiet` rather than emptying it: nothing in a quiet
/// batch is ever delivered (the caller reads `quiet` in one place), but the
/// reminders are still resolved so each can be logged as a suppression; without
/// that, the user's only evidence is the notification that never came. They
/// resurface in the next summary as overdue. The summary is evaluated above the
/// gate because it defers rather than skips; `should_fire_daily_summary` owns
/// that rule.
async fn collect_due(
    pool: &SqlitePool,
    settings: &NotificationSettings,
    runtime: &SchedulerRuntime,
    now: &chrono::DateTime<chrono::Local>,
) -> Result<DueBatch, sqlx::Error> {
    let now_quiet = is_quiet_hours(settings, now);

    let summary = if should_fire_daily_summary(runtime, settings, now_quiet, now) {
        collect_daily_summary(pool, now).await?
    } else {
        DueSummary::NotDue
    };

    let start = window_start(runtime, *now);
    let late = *now - start > LEAD_STAYS_TRUE_FOR;
    let window = pikos_db::ReminderWindow::between(start, *now);
    let minutes = settings.default_minutes_before;

    let mut reminders = pikos_db::due_explicit_reminders(pool, &window).await?;
    reminders.extend(pikos_db::due_default_reminders(pool, minutes, &window).await?);
    reminders.extend(pikos_db::due_day_before_reminders(pool, &window).await?);
    reminders.extend(pikos_db::due_recurring_reminders(pool, &window, minutes).await?);
    reminders.extend(pikos_db::due_synced_reminders(pool, &window, minutes).await?);
    reminders.extend(pikos_db::due_synced_override_reminders(pool, &window, minutes).await?);

    // Backstop: the six partition the schedules by construction, and nothing
    // logs between them, so an overlap would deliver twice.
    let mut seen = HashSet::new();
    reminders.retain(|r| seen.insert(r.schedule_id.clone()));

    // A late reminder names no lead, so two leads on one page would read the same.
    if late && !now_quiet {
        let mut named = HashSet::new();
        reminders.retain(|r| named.insert((r.page_id.clone(), r.scheduled_start.clone())));
    }

    Ok(DueBatch {
        reminders,
        late,
        quiet: now_quiet,
        summary,
    })
}

async fn collect_daily_summary(
    pool: &SqlitePool,
    now: &chrono::DateTime<chrono::Local>,
) -> Result<DueSummary, sqlx::Error> {
    let today = now.format("%Y-%m-%d").to_string();
    if pikos_db::daily_summary_fired_on(pool, &today).await? {
        return Ok(DueSummary::AlreadyLogged);
    }

    let now_ts = now.format("%Y-%m-%d %H:%M:%S").to_string();
    let stale_cutoff = (*now - chrono::Duration::hours(24))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();

    Ok(DueSummary::Due {
        today_count: pikos_db::today_scheduled_count(pool, &today).await?,
        overdue_count: pikos_db::overdue_count(
            pool,
            &now_ts,
            &stale_cutoff,
            now.with_timezone(&chrono::Utc),
        )
        .await?,
        first: pikos_db::first_timed_page_ahead(pool, &now_ts).await?,
    })
}

/// The daily summary's today and overdue counts at `now`, for the e2e bridge, which runs no
/// scheduler. None once today's summary has been logged.
#[cfg(feature = "e2e-bridge")]
pub(crate) async fn daily_summary_counts(
    pool: &SqlitePool,
    now: &chrono::DateTime<chrono::Local>,
) -> Result<Option<(i64, i64)>, sqlx::Error> {
    Ok(match collect_daily_summary(pool, now).await? {
        DueSummary::Due {
            today_count,
            overdue_count,
            ..
        } => Some((today_count, overdue_count)),
        DueSummary::NotDue | DueSummary::AlreadyLogged => None,
    })
}

/// Internal fns return `sqlx::Error` directly so the log site can use `classify_sqlx`
/// without echoing parameter values through Display.
async fn check_and_fire(app: &AppHandle) -> Result<(), sqlx::Error> {
    let settings = {
        let state = app.state::<NotificationSettingsState>();
        let guard = state.0.lock().await;
        guard.clone()
    };

    if !settings.enabled {
        app.state::<SchedulerRuntimeState>().lock().await.owed_since = None;
        return Ok(());
    }

    let pool = {
        let db_state = app.state::<DbState>();
        match db_state.get_pool().await {
            Ok(p) => p,
            Err(_) => return Ok(()),
        }
    };

    let runtime_state = app.state::<SchedulerRuntimeState>();
    let mut runtime = runtime_state.lock().await.clone();
    let result = tick(
        &pool,
        &settings,
        &mut runtime,
        chrono::Local::now(),
        async || {
            // Linux and Windows have no authorization read, so they always deliver.
            #[cfg(target_os = "macos")]
            return crate::notifications::macos::permission_asking_first().await;
            #[cfg(not(target_os = "macos"))]
            Permission::Allowed
        },
        &mut |title, body, log_id| deliver(app, title, body, log_id),
    )
    .await;
    // Written back on failure too: a summary already marked stays marked, and the window
    // stays open because only a finished tick moves it.
    *runtime_state.lock().await = runtime;
    result
}

/// With notifications off, a due reminder is logged as not shown rather than handed to a
/// system that would drop it. While the permission prompt waits, nothing is shown or logged, and
/// the window stays open so the first tick after the answer owes everything since.
///
/// `permission` is asked only when the tick has something to show, since on macOS
/// asking is what puts the permission prompt up for someone who hasn't answered it.
async fn tick(
    pool: &SqlitePool,
    settings: &NotificationSettings,
    runtime: &mut SchedulerRuntime,
    now: chrono::DateTime<chrono::Local>,
    permission: impl AsyncFnOnce() -> Permission,
    show: &mut impl FnMut(&str, &str, &str) -> bool,
) -> Result<(), sqlx::Error> {
    let batch = collect_due(pool, settings, runtime, &now).await?;

    let summary_to_show = matches!(
        batch.summary,
        DueSummary::Due { today_count, overdue_count, .. } if today_count > 0 || overdue_count > 0
    );
    let reminders_to_show = !batch.quiet && !batch.reminders.is_empty();
    let permission = if summary_to_show || reminders_to_show {
        permission().await
    } else {
        Permission::Allowed
    };
    if permission == Permission::Waiting {
        runtime.owed_since = Some(window_start(runtime, now));
        return Ok(());
    }

    match batch.summary {
        DueSummary::NotDue => {}
        DueSummary::AlreadyLogged => runtime.last_summary_date = Some(now.date_naive()),
        DueSummary::Due {
            today_count,
            overdue_count,
            first,
        } => {
            // Local time, consistent with the date(fired_at) dedup read.
            let now_ts = now.format("%Y-%m-%d %H:%M:%S").to_string();
            let log_id = pikos_db::log_daily_summary(pool, &now_ts).await?;
            let first = first.as_ref().map(|f| MorningFirst {
                title: &f.title,
                start: &f.start,
            });
            let summary = morning_summary(
                now.date_naive(),
                first,
                today_count,
                overdue_count,
                crate::clock::uses_24_hour(),
            );
            if let Some(summary) = summary {
                show(&summary.title, &summary.body, &log_id);
            }
            runtime.last_summary_date = Some(now.date_naive());
        }
    }

    let not_shown = if batch.quiet {
        Some(pikos_db::NotShown::QuietHours)
    } else if permission == Permission::Off {
        Some(pikos_db::NotShown::NotificationsOff)
    } else {
        None
    };

    for row in &batch.reminders {
        match not_shown {
            Some(reason) => record_not_shown(pool, row, &now, reason).await?,
            None => fire_reminder(pool, row, &now, batch.late, show).await?,
        }
    }

    runtime.last_window_end = Some(now);
    runtime.owed_since = None;
    Ok(())
}

/// macOS delivers via UserNotifications (`notifications::macos`) so the banner shows while
/// Pikos is frontmost, falling back to the plugin for an unbundled dev binary; other
/// platforms use the plugin.
///
/// `log_id` becomes the notification's OS identifier on the UserNotifications path, so a
/// click can find its row (see `notifications::click`); the plugin takes no identifier.
///
/// Needs a signed app bundle: unsigned dev builds silently drop notifications.
///
/// `false` when the plugin refused the banner. A UserNotifications refusal arrives after this
/// returns, so it reads as delivered here and `un_deliver_failed` is its only trace.
fn deliver(app: &AppHandle, title: &str, body: &str, log_id: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        if crate::notifications::macos::deliver(title, body, log_id) {
            return true;
        }
    }
    let shown = app
        .notification()
        .builder()
        .title(title)
        .body(body)
        .sound("default")
        .group("pikos-reminders")
        .show();

    match shown {
        Ok(()) => true,
        Err(e) => {
            log::warn!("notification_show_failed log_id={log_id} error={e}");
            false
        }
    }
}

async fn record_not_shown(
    pool: &SqlitePool,
    row: &DueReminder,
    now: &chrono::DateTime<chrono::Local>,
    reason: pikos_db::NotShown,
) -> Result<(), sqlx::Error> {
    let fired_at = now.format("%Y-%m-%d %H:%M:%S").to_string();
    pikos_db::log_reminder_not_shown(pool, &row.page_id, &row.schedule_id, &fired_at, reason)
        .await?;
    log::info!(
        "notification_suppressed reason={} page_id={} schedule_id={}",
        reason.log_type(),
        row.page_id,
        row.schedule_id
    );
    Ok(())
}

fn format_lead_time(minutes: i64) -> String {
    if minutes == pikos_db::DAY_BEFORE_MINUTES {
        // The all-day anchor, not a lead: it fired at 09:00 the day before, and
        // "in 1440 min" would be both wrong and unreadable.
        "tomorrow".to_string()
    } else if minutes == 0 {
        "now".to_string()
    } else if minutes < 60 {
        format!("in {} min", minutes)
    } else if minutes % 1440 == 0 {
        // A whole number of days reads as days: "in 24 hours" is the same span said
        // less plainly.
        let days = minutes / 1440;
        if days == 1 {
            "in 1 day".to_string()
        } else {
            format!("in {} days", days)
        }
    } else {
        let hours = minutes / 60;
        if hours == 1 {
            "in 1 hour".to_string()
        } else {
            format!("in {} hours", hours)
        }
    }
}

fn format_time_from_iso(scheduled_start: &str, is_24_hour: bool) -> String {
    if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(scheduled_start, "%Y-%m-%dT%H:%M:%S") {
        let pattern = if is_24_hour { "%H:%M" } else { "%-I:%M%P" };
        dt.time().format(pattern).to_string()
    } else {
        String::new()
    }
}

/// "Starts in 10 min · 9:10am".
fn reminder_body(row: &DueReminder, is_24_hour: bool) -> String {
    let lead = format_lead_time(row.minutes_before);
    let time = format_time_from_iso(&row.scheduled_start, is_24_hour);
    if time.is_empty() {
        format!("Starts {lead}")
    } else {
        format!("Starts {lead} · {time}")
    }
}

/// "Today · 9:10am", which stays true however long the reminder waited to be shown.
fn late_reminder_body(row: &DueReminder, today: NaiveDate, is_24_hour: bool) -> String {
    let date = row.scheduled_start.get(..10).unwrap_or_default();
    let day = match NaiveDate::parse_from_str(date, "%Y-%m-%d") {
        Ok(day) => match (day - today).num_days() {
            -1 => "Yesterday".to_string(),
            0 => "Today".to_string(),
            1 => "Tomorrow".to_string(),
            _ => day.format("%a, %b %-d").to_string(),
        },
        Err(_) => date.to_string(),
    };
    let time = format_time_from_iso(&row.scheduled_start, is_24_hour);
    if time.is_empty() {
        day
    } else {
        format!("{day} · {time}")
    }
}

const NOT_SYNCING_NOTE: &str = "\nCalendar not syncing, so this may have changed";

async fn fire_reminder(
    pool: &SqlitePool,
    row: &DueReminder,
    now: &chrono::DateTime<chrono::Local>,
    late: bool,
    show: &mut impl FnMut(&str, &str, &str) -> bool,
) -> Result<(), sqlx::Error> {
    let is_24_hour = crate::clock::uses_24_hour();
    let mut body = if late {
        late_reminder_body(row, now.date_naive(), is_24_hour)
    } else {
        reminder_body(row, is_24_hour)
    };
    // Still shown: a reminder flagged as maybe out of date costs less than a real
    // meeting missed.
    if pikos_db::page_calendar_out_of_date(pool, &row.page_id, now.to_utc()).await? {
        body.push_str(NOT_SYNCING_NOTE);
    }

    // Log to prevent re-firing. The row id doubles as the notification's OS
    // identifier, so a click routes back to this page (see `notifications::click`).
    let fired_at = now.format("%Y-%m-%d %H:%M:%S").to_string();
    let log_id =
        pikos_db::log_reminder_fired(pool, &row.page_id, &row.schedule_id, &fired_at).await?;

    // The row stays logged as fired so the reminder isn't retried every tick; the failed show
    // already logged its own line.
    let delivered = show(&row.title, &body, &log_id);
    if !delivered {
        return Ok(());
    }

    // Diagnostic fields explain "fired for a completed page" reports without logging content:
    // has_rule=true with schedule_start != page_start is recurring drift (the head advanced but
    // the reminder keyed off a stale row); status=done is a TOCTOU. A failed read must not stop delivery.
    match pikos_db::reminder_fire_diagnostics(pool, &row.page_id).await {
        Ok(Some(diag)) => {
            let drift = diag.has_rule != 0
                && diag.page_scheduled_start.as_deref() != Some(row.scheduled_start.as_str());
            log::info!(
                "notification_fired type=reminder log_id={log_id} page_id={} schedule_id={} \
                 minutes_before={} schedule_start={} page_start={} has_rule={} status={} \
                 completed={} drift={}",
                row.page_id,
                row.schedule_id,
                row.minutes_before,
                row.scheduled_start,
                diag.page_scheduled_start.as_deref().unwrap_or("none"),
                diag.has_rule != 0,
                diag.status,
                diag.completed_at.is_some(),
                drift,
            );
        }
        Ok(None) => {
            log::info!(
                "notification_fired type=reminder log_id={log_id} page_id={} schedule_id={} (page vanished before diagnostics)",
                row.page_id,
                row.schedule_id
            );
        }
        Err(e) => {
            log::info!(
                "notification_fired type=reminder log_id={log_id} page_id={} schedule_id={} (diagnostics failed kind={})",
                row.page_id,
                row.schedule_id,
                classify_sqlx(&e)
            );
        }
    }

    Ok(())
}

pub async fn prune_notification_log(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let cutoff = (chrono::Local::now() - chrono::Duration::days(30))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string();
    pikos_db::prune_notification_log(pool, &cutoff).await
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
