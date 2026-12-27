use super::*;
use chrono::TimeZone;
use pikos_db::{insert_test_page, insert_test_page_sync, test_pool, TestPage};

fn settings_with_quiet(start: &str, end: &str) -> NotificationSettings {
    NotificationSettings {
        enabled: true,
        default_minutes_before: 10,
        overdue_alerts: true,
        summary_time: "07:00".to_string(),
        quiet_hours_enabled: true,
        quiet_hours_start: start.to_string(),
        quiet_hours_end: end.to_string(),
    }
}

fn local_at(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> chrono::DateTime<chrono::Local> {
    chrono::Local.with_ymd_and_hms(y, mo, d, h, mi, 0).unwrap()
}

#[test]
fn classify_sqlx_returns_stable_label_without_message() {
    // The label must be content-free: no Display formatting or user strings leak through.
    assert_eq!(classify_sqlx(&sqlx::Error::RowNotFound), "row_not_found");
    assert_eq!(classify_sqlx(&sqlx::Error::PoolTimedOut), "pool_timed_out");
    assert_eq!(classify_sqlx(&sqlx::Error::PoolClosed), "pool_closed");
    assert_eq!(classify_sqlx(&sqlx::Error::WorkerCrashed), "worker_crashed");
}

#[test]
fn quiet_hours_disabled_always_false() {
    let mut s = settings_with_quiet("22:00", "08:00");
    s.quiet_hours_enabled = false;
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 23, 0)));
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 3, 0)));
}

#[test]
fn quiet_hours_overnight_window() {
    let s = settings_with_quiet("22:00", "08:00");
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 18, 22, 0))); // start inclusive
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 18, 23, 30)));
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 19, 2, 0)));
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 19, 7, 59)));
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 19, 8, 0))); // end exclusive
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 12, 0)));
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 21, 59)));
}

#[test]
fn quiet_hours_daytime_window() {
    let s = settings_with_quiet("13:00", "15:00");
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 18, 13, 0)));
    assert!(is_quiet_hours(&s, &local_at(2026, 4, 18, 14, 30)));
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 15, 0)));
    assert!(!is_quiet_hours(&s, &local_at(2026, 4, 18, 12, 59)));
}

#[test]
fn summary_blocked_when_overdue_alerts_off() {
    let mut s = settings_with_quiet("22:00", "08:00");
    s.overdue_alerts = false;
    let rt = SchedulerRuntime::default();
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 8, 0)
    ));
}

#[test]
fn summary_blocked_during_quiet_hours() {
    let s = settings_with_quiet("22:00", "08:00");
    let rt = SchedulerRuntime::default();
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        true,
        &local_at(2026, 4, 18, 23, 0)
    ));
}

// qa: NOTIF-06:4
#[test]
fn summary_fires_after_quiet_hours_end_when_summary_time_passed() {
    let s = settings_with_quiet("22:00", "08:00");
    let rt = SchedulerRuntime::default();
    assert!(should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 8, 0)
    ));
}

// qa: NOTIF-05:2
#[test]
fn summary_fires_at_configured_time_when_quiet_hours_off() {
    let mut s = settings_with_quiet("22:00", "08:00");
    s.quiet_hours_enabled = false;
    s.summary_time = "09:30".to_string();
    let rt = SchedulerRuntime::default();
    assert!(should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 9, 30)
    ));
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 9, 29)
    ));
}

#[test]
fn summary_deferred_when_summary_time_inside_daytime_quiet_hours() {
    // Summary 14:00, quiet 13:00-15:00 (daytime focus block).
    // At 14:00 now_quiet=true → don't fire.
    // At 15:00 now_quiet=false, summary_time passed → fire.
    let mut s = settings_with_quiet("13:00", "15:00");
    s.summary_time = "14:00".to_string();
    let rt = SchedulerRuntime::default();
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        true, // caller determines now_quiet
        &local_at(2026, 4, 18, 14, 0)
    ));
    assert!(should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 15, 0)
    ));
}

#[test]
fn summary_deferred_when_summary_time_inside_late_quiet_hours() {
    // Summary 09:00, quiet 22:00-10:00 (late-wake user).
    // At 09:00 now_quiet=true → don't fire. At 10:00 → fire.
    let mut s = settings_with_quiet("22:00", "10:00");
    s.summary_time = "09:00".to_string();
    let rt = SchedulerRuntime::default();
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        true,
        &local_at(2026, 4, 18, 9, 0)
    ));
    assert!(should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 10, 0)
    ));
}

// qa: NOTIF-05:2
#[test]
fn summary_does_not_refire_same_day() {
    let s = settings_with_quiet("22:00", "08:00");
    let today = local_at(2026, 4, 18, 9, 0).date_naive();
    let rt = SchedulerRuntime {
        last_summary_date: Some(today),
        ..SchedulerRuntime::default()
    };
    assert!(!should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 9, 0)
    ));
}

#[test]
fn summary_fires_next_day_after_previous() {
    let s = settings_with_quiet("22:00", "08:00");
    let yesterday = local_at(2026, 4, 17, 8, 0).date_naive();
    let rt = SchedulerRuntime {
        last_summary_date: Some(yesterday),
        ..SchedulerRuntime::default()
    };
    assert!(should_fire_daily_summary(
        &rt,
        &s,
        false,
        &local_at(2026, 4, 18, 8, 0)
    ));
}

fn local_wall(now: &chrono::DateTime<chrono::Local>, offset_min: i64) -> String {
    (*now + chrono::Duration::minutes(offset_min))
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string()
}

/// UTC never shifts, so expected instants don't depend on the machine's zone.
fn utc_wall(now: &chrono::DateTime<chrono::Local>, offset_min: i64) -> String {
    (now.to_utc() + chrono::Duration::minutes(offset_min))
        .format("%Y-%m-%dT%H:%M:%S")
        .to_string()
}

async fn insert_schedule(
    pool: &SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    timezone: Option<&str>,
) {
    sqlx::query(
        "INSERT INTO page_schedules (id, page_id, scheduled_start, timezone, status, created_at)
         VALUES (?, ?, ?, ?, 'not_started', '2026-05-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .bind(scheduled_start)
    .bind(timezone)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_override(
    pool: &SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    original_date: &str,
    timezone: &str,
) {
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, timezone, rule_id, original_date, status, created_at)
         VALUES (?, ?, ?, ?, (SELECT id FROM page_recurrence_rules WHERE page_id = ?), ?,
                 'not_started', '2026-05-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .bind(scheduled_start)
    .bind(timezone)
    .bind(page_id)
    .bind(original_date)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_rule(pool: &SqlitePool, page_id: &str, base_start: &str) {
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, scheduled_start, timezone, created_at)
         VALUES (?, ?, 'FREQ=DAILY', ?, 'UTC', '2026-05-01T00:00:00')",
    )
    .bind(format!("rule-{page_id}"))
    .bind(page_id)
    .bind(base_start)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_reminder(pool: &SqlitePool, page_id: &str, minutes_before: i64) {
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES (?, ?, ?, '2026-05-01T00:00:00')",
    )
    .bind(format!("rem-{page_id}"))
    .bind(page_id)
    .bind(minutes_before)
    .execute(pool)
    .await
    .unwrap();
}

async fn seed_every_due_class(pool: &SqlitePool, now: &chrono::DateTime<chrono::Local>) {
    for id in ["explicit", "default", "rec", "synced", "moved"] {
        insert_test_page(pool, TestPage::new(id, id)).await.unwrap();
    }

    insert_schedule(pool, "s-explicit", "explicit", &local_wall(now, 15), None).await;
    insert_reminder(pool, "explicit", 15).await;

    insert_schedule(pool, "s-default", "default", &local_wall(now, 10), None).await;

    insert_rule(pool, "rec", &local_wall(now, 30)).await;
    insert_reminder(pool, "rec", 30).await;

    insert_test_page_sync(pool, "synced", "active")
        .await
        .unwrap();
    insert_schedule(pool, "s-synced", "synced", &utc_wall(now, 10), Some("UTC")).await;

    insert_test_page_sync(pool, "moved", "active")
        .await
        .unwrap();
    insert_rule(pool, "moved", &utc_wall(now, 0)).await;
    insert_override(
        pool,
        "s-moved",
        "moved",
        &utc_wall(now, 10),
        &utc_wall(now, 0),
        "UTC",
    )
    .await;
}

#[tokio::test]
async fn one_tick_collects_every_due_class_into_one_batch() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;

    let batch = collect_due(&pool, &settings, &SchedulerRuntime::default(), &now)
        .await
        .unwrap();

    let mut found: Vec<&str> = batch
        .reminders
        .iter()
        .map(|r| r.schedule_id.as_str())
        .collect();
    found.sort_unstable();
    let recurring = format!("rec@{}#30", local_wall(&now, 30));
    let mut expected = vec![
        "s-explicit#15",
        "s-default",
        recurring.as_str(),
        "s-synced#10",
        "s-moved#10",
    ];
    expected.sort_unstable();
    assert_eq!(found, expected);
    assert!(matches!(batch.summary, DueSummary::Due { .. }));
}

/// `last_summary_date` is lost on restart, so the log marker stops a second summary.
#[tokio::test]
async fn a_summary_already_in_the_log_is_not_counted_again() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    pikos_db::log_daily_summary(&pool, &now.format("%Y-%m-%d %H:%M:%S").to_string())
        .await
        .unwrap();
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;

    let batch = collect_due(&pool, &settings, &SchedulerRuntime::default(), &now)
        .await
        .unwrap();

    assert_eq!(batch.summary, DueSummary::AlreadyLogged);
    assert_eq!(batch.reminders.len(), 5);
}

#[tokio::test]
async fn quiet_hours_mark_the_batch_and_hold_the_summary() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;

    let batch = collect_due(
        &pool,
        &settings_with_quiet("08:00", "10:00"),
        &SchedulerRuntime::default(),
        &now,
    )
    .await
    .unwrap();

    // `quiet` is what stops delivery; the reminders are resolved to be logged as silenced.
    assert!(batch.quiet);
    assert_eq!(batch.reminders.len(), 5);
    assert_eq!(batch.summary, DueSummary::NotDue);
}

#[tokio::test]
async fn a_quiet_hours_suppression_is_logged_without_arming_the_dedup() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let quiet = settings_with_quiet("08:00", "10:00");

    let batch = collect_due(&pool, &quiet, &SchedulerRuntime::default(), &now)
        .await
        .unwrap();
    for row in &batch.reminders {
        record_not_shown(&pool, row, &now, pikos_db::NotShown::QuietHours)
            .await
            .unwrap();
    }

    let suppressed: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM notification_log WHERE type = 'suppressed'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(suppressed, 5);
    let fired: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM notification_log WHERE type = 'reminder'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(fired, 0, "a suppression is not a delivery");

    // The same tick outside quiet hours still owes every one of them — the
    // suppression rows are invisible to the dedup.
    let mut loud = quiet.clone();
    loud.quiet_hours_enabled = false;
    let again = collect_due(&pool, &loud, &SchedulerRuntime::default(), &now)
        .await
        .unwrap();
    assert!(!again.quiet);
    assert_eq!(again.reminders.len(), 5);
}

/// A reminder on a whole minute sits exactly on a tick, which a closed window put in two ticks.
/// Delivery is saved by the dedup row; suppression writes none, so it was listed twice.
#[tokio::test]
async fn a_reminder_on_a_tick_boundary_is_collected_once() {
    let pool = test_pool().await;
    let first = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &first).await;
    let quiet = settings_with_quiet("08:00", "10:00");

    let batch = collect_due(&pool, &quiet, &SchedulerRuntime::default(), &first)
        .await
        .unwrap();
    assert_eq!(batch.reminders.len(), 5);
    for row in &batch.reminders {
        record_not_shown(&pool, row, &first, pikos_db::NotShown::QuietHours)
            .await
            .unwrap();
    }

    let runtime = SchedulerRuntime {
        last_window_end: Some(first),
        ..SchedulerRuntime::default()
    };
    let next = local_at(2026, 5, 25, 9, 1);
    let again = collect_due(&pool, &quiet, &runtime, &next).await.unwrap();
    assert!(
        again.reminders.is_empty(),
        "the 09:00 reminders were collected again: {:?}",
        again.reminders
    );
}

/// Without a floor, ticks seconds apart after sleep share most of a minute and both collect it.
#[tokio::test]
async fn two_ticks_seconds_apart_do_not_share_a_window() {
    let pool = test_pool().await;
    let drifted = local_at(2026, 5, 25, 9, 0).with_second(57).unwrap();
    seed_every_due_class(&pool, &local_at(2026, 5, 25, 9, 0)).await;
    let quiet = settings_with_quiet("08:00", "10:00");

    let batch = collect_due(&pool, &quiet, &SchedulerRuntime::default(), &drifted)
        .await
        .unwrap();
    assert_eq!(batch.reminders.len(), 5, "the drifted tick owes them");

    let runtime = SchedulerRuntime {
        last_window_end: Some(drifted),
        ..SchedulerRuntime::default()
    };
    let realigned = local_at(2026, 5, 25, 9, 1);
    let again = collect_due(&pool, &quiet, &runtime, &realigned)
        .await
        .unwrap();
    assert!(
        again.reminders.is_empty(),
        "the overlapping 57 seconds were collected twice: {:?}",
        again.reminders
    );
}

type Shown = Vec<(String, String, String)>;

async fn run_tick(
    pool: &SqlitePool,
    settings: &NotificationSettings,
    runtime: &mut SchedulerRuntime,
    now: chrono::DateTime<chrono::Local>,
) -> Shown {
    run_tick_with(pool, settings, runtime, now, Permission::Allowed).await
}

async fn run_tick_with(
    pool: &SqlitePool,
    settings: &NotificationSettings,
    runtime: &mut SchedulerRuntime,
    now: chrono::DateTime<chrono::Local>,
    permission: Permission,
) -> Shown {
    let mut shown = Shown::new();
    tick(
        pool,
        settings,
        runtime,
        now,
        async || permission,
        &mut |title, body, id| {
            shown.push((title.into(), body.into(), id.into()));
            true
        },
    )
    .await
    .unwrap();
    shown
}

async fn logged(pool: &SqlitePool, kind: &str) -> Vec<String> {
    sqlx::query_scalar("SELECT fired_at FROM notification_log WHERE type = ? ORDER BY fired_at")
        .bind(kind)
        .fetch_all(pool)
        .await
        .unwrap()
}

// qa: NOTIF-02
#[tokio::test]
async fn a_tick_shows_each_due_reminder_and_the_summary_and_logs_them_at_its_time() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    let mut runtime = SchedulerRuntime::default();

    let shown = run_tick(&pool, &settings, &mut runtime, now).await;

    let mut titles: Vec<&str> = shown.iter().map(|(t, _, _)| t.as_str()).collect();
    titles.sort_unstable();
    assert_eq!(
        titles,
        vec![
            "Monday, May 25",
            "default",
            "explicit",
            "moved",
            "rec",
            "synced"
        ]
    );
    let stamp = now.format("%Y-%m-%d %H:%M:%S").to_string();
    assert_eq!(logged(&pool, "reminder").await, vec![stamp.clone(); 5]);
    assert_eq!(logged(&pool, "overdue").await, vec![stamp]);
    assert_eq!(runtime.last_summary_date, Some(now.date_naive()));
    assert_eq!(runtime.last_window_end, Some(now));
}

#[tokio::test]
async fn the_next_tick_shows_nothing_already_shown() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    let mut runtime = SchedulerRuntime::default();
    run_tick(&pool, &settings, &mut runtime, now).await;

    let next = run_tick(&pool, &settings, &mut runtime, local_at(2026, 5, 25, 9, 1)).await;

    assert!(next.is_empty(), "shown twice: {next:?}");
}

// qa: NOTIF-06:4
#[tokio::test]
async fn a_quiet_tick_shows_nothing_and_records_each_silenced_reminder() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut runtime = SchedulerRuntime::default();

    let shown = run_tick(
        &pool,
        &settings_with_quiet("08:00", "10:00"),
        &mut runtime,
        now,
    )
    .await;

    assert!(shown.is_empty());
    assert_eq!(logged(&pool, "suppressed").await.len(), 5);
    assert_eq!(
        runtime.last_summary_date, None,
        "the summary waits for quiet hours to end"
    );
    assert_eq!(runtime.last_window_end, Some(now));
}

#[tokio::test]
async fn with_notifications_off_a_tick_shows_no_reminder_and_records_each_as_refused() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut runtime = SchedulerRuntime::default();

    let shown = run_tick_with(&pool, &reminders_only(), &mut runtime, now, Permission::Off).await;

    assert!(shown.is_empty(), "shown with notifications off: {shown:?}");
    assert_eq!(logged(&pool, "refused").await.len(), 5);
    assert!(logged(&pool, "reminder").await.is_empty());
    assert_eq!(runtime.last_window_end, Some(now));
}

#[tokio::test]
async fn a_refused_reminder_is_not_shown_once_notifications_are_allowed() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(&pool, &reminders_only(), &mut runtime, now, Permission::Off).await;

    let after = run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        now + chrono::Duration::seconds(30),
        Permission::Allowed,
    )
    .await;

    assert!(after.is_empty(), "replayed: {after:?}");
}

/// Timed pages with the default 10-minute lead, as `(title, minutes from now to the start)`.
async fn seed_timed(
    pool: &SqlitePool,
    now: &chrono::DateTime<chrono::Local>,
    pages: &[(&str, i64)],
) {
    for (title, start) in pages {
        insert_test_page(pool, TestPage::new(title, title))
            .await
            .unwrap();
        insert_schedule(
            pool,
            &format!("s-{title}"),
            title,
            &local_wall(now, *start),
            None,
        )
        .await;
    }
}

fn titles(shown: &Shown) -> Vec<&str> {
    shown.iter().map(|(title, _, _)| title.as_str()).collect()
}

#[tokio::test]
async fn reminders_due_while_the_permission_prompt_waits_show_once_it_is_allowed() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    seed_timed(
        &pool,
        &asked,
        &[("first", 10), ("second", 20), ("later", 60)],
    )
    .await;
    let settings = reminders_only();
    let mut runtime = SchedulerRuntime::default();

    for minute in 0..15 {
        let at = asked + chrono::Duration::minutes(minute);
        let shown = run_tick_with(&pool, &settings, &mut runtime, at, Permission::Waiting).await;
        assert!(shown.is_empty(), "shown before the answer: {shown:?}");
    }
    assert!(logged(&pool, "reminder").await.is_empty());

    let answered = asked + chrono::Duration::minutes(15);
    let shown = run_tick(&pool, &settings, &mut runtime, answered).await;
    assert_eq!(titles(&shown), ["first", "second"]);
    assert!(shown[0].1.starts_with("Today · 9:10"), "{}", shown[0].1);

    let next = run_tick(
        &pool,
        &settings,
        &mut runtime,
        answered + chrono::Duration::minutes(1),
    )
    .await;
    assert!(next.is_empty(), "shown twice: {next:?}");
}

#[tokio::test]
async fn a_prompt_answered_at_once_keeps_the_reminders_lead() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    seed_timed(&pool, &asked, &[("standup", 10)]).await;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        asked,
        Permission::Waiting,
    )
    .await;

    let answered = asked + chrono::Duration::seconds(20);
    let shown = run_tick(&pool, &reminders_only(), &mut runtime, answered).await;

    assert_eq!(titles(&shown), ["standup"]);
    assert!(shown[0].1.starts_with("Starts in 10 min"), "{}", shown[0].1);
}

#[tokio::test]
async fn a_prompt_answered_no_records_everything_that_waited_as_refused() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    seed_timed(&pool, &asked, &[("first", 10), ("second", 20)]).await;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        asked,
        Permission::Waiting,
    )
    .await;

    let answered = asked + chrono::Duration::minutes(15);
    let shown = run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        answered,
        Permission::Off,
    )
    .await;

    assert!(shown.is_empty(), "shown with notifications off: {shown:?}");
    assert_eq!(logged(&pool, "refused").await.len(), 2);
}

#[tokio::test]
async fn a_page_finished_while_the_prompt_waits_is_not_shown() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    seed_timed(&pool, &asked, &[("first", 10), ("second", 20)]).await;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        asked,
        Permission::Waiting,
    )
    .await;
    sqlx::query("UPDATE pages SET status = 'done' WHERE id = 'first'")
        .execute(&pool)
        .await
        .unwrap();

    let answered = asked + chrono::Duration::minutes(15);
    let shown = run_tick(&pool, &reminders_only(), &mut runtime, answered).await;

    assert_eq!(titles(&shown), ["second"]);
}

#[tokio::test]
async fn quiet_hours_starting_while_the_prompt_waits_silence_what_is_owed() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 7, 55);
    seed_timed(&pool, &asked, &[("first", 10)]).await;
    let mut settings = settings_with_quiet("08:00", "09:00");
    settings.overdue_alerts = false;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(&pool, &settings, &mut runtime, asked, Permission::Waiting).await;
    run_tick(&pool, &settings, &mut runtime, local_at(2026, 5, 25, 8, 0)).await;

    let shown = run_tick(&pool, &settings, &mut runtime, local_at(2026, 5, 25, 9, 0)).await;

    assert!(shown.is_empty(), "replayed after quiet hours: {shown:?}");
    assert_eq!(logged(&pool, "suppressed").await.len(), 1);
}

#[tokio::test]
async fn a_prompt_ignored_for_days_owes_only_the_last_day() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    let day = 24 * 60;
    seed_timed(&pool, &asked, &[("old", 10), ("recent", 2 * day + 60)]).await;
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        asked,
        Permission::Waiting,
    )
    .await;

    let answered = asked + chrono::Duration::minutes(3 * day);
    let shown = run_tick(&pool, &reminders_only(), &mut runtime, answered).await;

    assert_eq!(titles(&shown), ["recent"]);
    assert!(
        shown[0].1.starts_with("Yesterday · 10:00"),
        "{}",
        shown[0].1
    );
}

#[tokio::test]
async fn a_page_with_two_leads_owed_is_named_once() {
    let pool = test_pool().await;
    let asked = local_at(2026, 5, 25, 9, 0);
    seed_timed(&pool, &asked, &[("p", 30)]).await;
    for (id, lead) in [("r30", 30), ("r20", 20)] {
        sqlx::query(
            "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
             VALUES (?, 'p', ?, '2026-05-01T00:00:00')",
        )
        .bind(id)
        .bind(lead)
        .execute(&pool)
        .await
        .unwrap();
    }
    let mut runtime = SchedulerRuntime::default();
    run_tick_with(
        &pool,
        &reminders_only(),
        &mut runtime,
        asked,
        Permission::Waiting,
    )
    .await;

    let answered = asked + chrono::Duration::minutes(15);
    let shown = run_tick(&pool, &reminders_only(), &mut runtime, answered).await;

    assert_eq!(titles(&shown), ["p"]);
}

#[tokio::test]
async fn quiet_hours_name_a_reminder_they_silence_even_with_notifications_off() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;

    run_tick_with(
        &pool,
        &settings_with_quiet("08:00", "10:00"),
        &mut SchedulerRuntime::default(),
        now,
        Permission::Off,
    )
    .await;

    assert_eq!(logged(&pool, "suppressed").await.len(), 5);
    assert!(logged(&pool, "refused").await.is_empty());
}

async fn asks_for_permission(
    pool: &SqlitePool,
    settings: &NotificationSettings,
    now: chrono::DateTime<chrono::Local>,
) -> bool {
    let mut asked = false;
    tick(
        pool,
        settings,
        &mut SchedulerRuntime::default(),
        now,
        async || {
            asked = true;
            Permission::Allowed
        },
        &mut |_, _, _| true,
    )
    .await
    .unwrap();
    asked
}

#[tokio::test]
async fn a_tick_with_nothing_to_show_never_asks_for_notification_permission() {
    let pool = test_pool().await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;

    assert!(!asks_for_permission(&pool, &settings, local_at(2026, 5, 25, 9, 0)).await);
}

#[tokio::test]
async fn a_quiet_tick_never_asks_for_notification_permission() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;

    assert!(!asks_for_permission(&pool, &settings_with_quiet("08:00", "10:00"), now).await);
}

#[tokio::test]
async fn a_tick_asks_for_notification_permission_once_a_reminder_is_due() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;

    assert!(asks_for_permission(&pool, &reminders_only(), now).await);
}

#[test]
fn the_loop_wakes_at_the_start_of_the_next_minute() {
    let at = |s: u32, ms: u32| {
        local_at(2026, 5, 25, 9, 0).with_second(s).unwrap()
            + chrono::Duration::milliseconds(ms.into())
    };
    assert_eq!(until_next_minute(at(0, 0)), Duration::from_secs(60));
    assert_eq!(until_next_minute(at(30, 0)), Duration::from_secs(30));
    assert_eq!(until_next_minute(at(59, 500)), Duration::from_millis(500));
}

// qa: NOTIF-04:3
#[tokio::test]
async fn an_all_day_page_reminds_the_day_before_at_nine() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("allday", "allday"))
        .await
        .unwrap();
    insert_schedule(&pool, "s-allday", "allday", "2026-05-26", None).await;
    insert_reminder(&pool, "allday", pikos_db::DAY_BEFORE_MINUTES).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;

    let batch = collect_due(&pool, &settings, &SchedulerRuntime::default(), &now)
        .await
        .unwrap();

    let found: Vec<&str> = batch
        .reminders
        .iter()
        .map(|r| r.schedule_id.as_str())
        .collect();
    assert_eq!(found, ["s-allday#-2"]);
    // An all-day event has no clock time, so the body says the day, not a lead.
    assert_eq!(
        format_lead_time(batch.reminders[0].minutes_before),
        "tomorrow"
    );
}

// qa: NOTIF-06:4
#[tokio::test]
async fn a_reminder_silenced_by_quiet_hours_is_not_replayed_when_they_end() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    seed_every_due_class(&pool, &now).await;
    let mut runtime = SchedulerRuntime::default();
    let mut quiet = settings_with_quiet("08:00", "10:00");
    quiet.overdue_alerts = false;
    assert!(run_tick(&pool, &quiet, &mut runtime, now).await.is_empty());

    let mut loud = quiet.clone();
    loud.quiet_hours_enabled = false;
    let after = run_tick(
        &pool,
        &loud,
        &mut runtime,
        now + chrono::Duration::seconds(30),
    )
    .await;

    assert!(after.is_empty(), "replayed: {after:?}");
}

fn reminders_only() -> NotificationSettings {
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings.overdue_alerts = false;
    settings
}

async fn run_minutes(
    pool: &SqlitePool,
    runtime: &mut SchedulerRuntime,
    from: chrono::DateTime<chrono::Local>,
    to: chrono::DateTime<chrono::Local>,
) -> Vec<(chrono::DateTime<chrono::Local>, String)> {
    let settings = reminders_only();
    let mut shown = Vec::new();
    let mut at = from;
    while at <= to {
        for (title, _, _) in run_tick(pool, &settings, runtime, at).await {
            shown.push((at, title));
        }
        at += chrono::Duration::minutes(1);
    }
    shown
}

// qa: NOTIF-03:4
#[tokio::test]
async fn two_leads_on_one_page_each_fire_in_their_own_tick() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("p", "Standup"))
        .await
        .unwrap();
    insert_schedule(&pool, "s", "p", &local_wall(&now, 30), None).await;
    for (id, lead) in [("r15", 15), ("r5", 5)] {
        sqlx::query(
            "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
             VALUES (?, 'p', ?, '2026-05-01T00:00:00')",
        )
        .bind(id)
        .bind(lead)
        .execute(&pool)
        .await
        .unwrap();
    }

    let shown = run_minutes(
        &pool,
        &mut SchedulerRuntime::default(),
        now,
        now + chrono::Duration::minutes(30),
    )
    .await;

    let at: Vec<_> = shown.iter().map(|(at, _)| *at).collect();
    assert_eq!(
        at,
        [
            now + chrono::Duration::minutes(15),
            now + chrono::Duration::minutes(25)
        ]
    );
}

// qa: NOTIF-03:4
#[tokio::test]
async fn a_none_reminder_keeps_a_page_silent_against_the_default_lead() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("p", "Quiet one"))
        .await
        .unwrap();
    insert_schedule(&pool, "s", "p", &local_wall(&now, 20), None).await;
    insert_reminder(&pool, "p", -1).await;

    let shown = run_minutes(
        &pool,
        &mut SchedulerRuntime::default(),
        now,
        now + chrono::Duration::minutes(20),
    )
    .await;

    assert!(shown.is_empty(), "fired: {shown:?}");
}

// qa: NOTIF-03:4
#[tokio::test]
async fn an_event_moved_after_its_reminder_fired_fires_again_at_its_new_time() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("p", "Review"))
        .await
        .unwrap();
    insert_schedule(&pool, "s", "p", &local_wall(&now, 15), None).await;
    insert_reminder(&pool, "p", 15).await;
    let mut runtime = SchedulerRuntime::default();
    assert_eq!(run_minutes(&pool, &mut runtime, now, now).await.len(), 1);

    pikos_db::update_page_schedule_impl(
        &pool,
        "s".to_string(),
        pikos_db::PageScheduleUpdate {
            scheduled_start: Some(local_wall(&now, 60)),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let shown = run_minutes(
        &pool,
        &mut runtime,
        now + chrono::Duration::minutes(1),
        now + chrono::Duration::minutes(60),
    )
    .await;

    let at: Vec<_> = shown.iter().map(|(at, _)| *at).collect();
    assert_eq!(at, [now + chrono::Duration::minutes(45)]);
}

// qa: NOTIF-03:4
#[tokio::test]
async fn nothing_fires_again_after_a_relaunch() {
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("p", "Call"))
        .await
        .unwrap();
    insert_schedule(&pool, "s", "p", &local_wall(&now, 15), None).await;
    insert_reminder(&pool, "p", 15).await;
    assert_eq!(
        run_minutes(&pool, &mut SchedulerRuntime::default(), now, now)
            .await
            .len(),
        1
    );

    // A relaunch starts with nothing in memory; the log is all that remembers the banner.
    let again = run_minutes(
        &pool,
        &mut SchedulerRuntime::default(),
        now,
        now + chrono::Duration::minutes(15),
    )
    .await;

    assert!(again.is_empty(), "fired again: {again:?}");
}

// qa: NOTIF-04:3
#[tokio::test]
async fn an_all_day_page_never_fires_a_minutes_before_lead() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("allday", "allday"))
        .await
        .unwrap();
    insert_schedule(&pool, "s-allday", "allday", "2026-05-26", None).await;
    insert_reminder(&pool, "allday", 15).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings.overdue_alerts = false;
    let mut runtime = SchedulerRuntime::default();

    // A lead counted back from a day has no clock time to count back from.
    let mut shown = Shown::new();
    let mut at = local_at(2026, 5, 25, 0, 0);
    while at < local_at(2026, 5, 27, 0, 0) {
        shown.extend(run_tick(&pool, &settings, &mut runtime, at).await);
        at += chrono::Duration::minutes(1);
    }
    assert!(shown.is_empty(), "fired: {shown:?}");
}

// qa: NOTIF-04:3
#[tokio::test]
async fn a_synced_all_day_page_reminds_the_day_before_at_nine_reading_starts_tomorrow() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("mirror", "Offsite"))
        .await
        .unwrap();
    insert_test_page_sync(&pool, "mirror", "active")
        .await
        .unwrap();
    insert_schedule(&pool, "s-mirror", "mirror", "2026-05-26", None).await;
    insert_reminder(&pool, "mirror", pikos_db::DAY_BEFORE_MINUTES).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings.overdue_alerts = false;

    let shown = run_tick(
        &pool,
        &settings,
        &mut SchedulerRuntime::default(),
        local_at(2026, 5, 25, 9, 0),
    )
    .await;

    let banners: Vec<(&str, &str)> = shown
        .iter()
        .map(|(t, b, _)| (t.as_str(), b.as_str()))
        .collect();
    assert_eq!(banners, [("Offsite", "Starts tomorrow")]);
}

async fn synced_reminder_body(synced_hours_ago: i64, reconnect_needed: bool) -> String {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("mirror", "Offsite"))
        .await
        .unwrap();
    insert_test_page_sync(&pool, "mirror", "active")
        .await
        .unwrap();
    insert_schedule(&pool, "s-mirror", "mirror", "2026-05-26", None).await;
    insert_reminder(&pool, "mirror", pikos_db::DAY_BEFORE_MINUTES).await;
    let now = local_at(2026, 5, 25, 9, 0);
    let synced = (now.to_utc() - chrono::Duration::hours(synced_hours_ago))
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    sqlx::query(
        "INSERT INTO sync_calendar (id, account_id, calendar_id, display_name, enabled,
            last_synced_at, created_at, updated_at)
         VALUES ('row', 'test-acct', 'cal', 'Work', 1, ?1, ?1, ?1)",
    )
    .bind(&synced)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE sync_account SET reconnect_needed = ? WHERE id = 'test-acct'")
        .bind(reconnect_needed)
        .execute(&pool)
        .await
        .unwrap();
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings.overdue_alerts = false;

    let shown = run_tick(&pool, &settings, &mut SchedulerRuntime::default(), now).await;
    let [(_, body, _)] = shown.as_slice() else {
        panic!("expected one banner, got {shown:?}");
    };
    body.clone()
}

// qa: NOTIF-15
#[tokio::test]
async fn a_reminder_from_a_calendar_that_stopped_syncing_says_it_may_have_changed() {
    assert_eq!(
        synced_reminder_body(2, false).await,
        "Starts tomorrow\nCalendar not syncing, so this may have changed"
    );
    assert_eq!(
        synced_reminder_body(0, true).await,
        "Starts tomorrow\nCalendar not syncing, so this may have changed"
    );
}

#[tokio::test]
async fn a_reminder_from_a_calendar_synced_within_the_hour_says_nothing_more() {
    assert_eq!(synced_reminder_body(0, false).await, "Starts tomorrow");
}

#[test]
fn lead_time_boundaries() {
    assert_eq!(format_lead_time(0), "now");
    assert_eq!(format_lead_time(5), "in 5 min");
    assert_eq!(format_lead_time(59), "in 59 min");
    assert_eq!(format_lead_time(60), "in 1 hour");
    assert_eq!(format_lead_time(120), "in 2 hours");
    assert_eq!(format_lead_time(180), "in 3 hours");
    assert_eq!(format_lead_time(1440), "in 1 day");
    assert_eq!(format_lead_time(2880), "in 2 days");
    assert_eq!(format_lead_time(1500), "in 25 hours");
    assert_eq!(format_lead_time(pikos_db::DAY_BEFORE_MINUTES), "tomorrow");
}

#[test]
fn time_from_iso_valid() {
    assert_eq!(format_time_from_iso("2026-04-18T09:30:00", false), "9:30am");
    assert_eq!(format_time_from_iso("2026-04-18T14:05:00", false), "2:05pm");
}

#[test]
fn time_from_iso_on_a_24_hour_device() {
    assert_eq!(format_time_from_iso("2026-04-18T09:30:00", true), "09:30");
    assert_eq!(format_time_from_iso("2026-04-18T14:05:00", true), "14:05");
}

#[test]
fn time_from_iso_invalid() {
    assert_eq!(format_time_from_iso("2026-04-18", false), ""); // all-day string
    assert_eq!(format_time_from_iso("garbage", false), "");
}

fn summary_only() -> NotificationSettings {
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings
}

/// Pages made well before the tick, so none reads as a fresh import the overdue count skips.
async fn seed_day(pool: &SqlitePool, pages: &[(&str, &str)]) {
    for (title, start) in pages {
        insert_test_page(pool, TestPage::new(title, title))
            .await
            .unwrap();
        insert_schedule(pool, &format!("s-{title}"), title, start, None).await;
    }
    sqlx::query("UPDATE pages SET created_at = '2026-09-01T00:00:00'")
        .execute(pool)
        .await
        .unwrap();
}

async fn summary_at(pool: &SqlitePool, now: chrono::DateTime<chrono::Local>) -> (String, String) {
    let shown = run_tick(pool, &summary_only(), &mut SchedulerRuntime::default(), now).await;
    let [(title, body, _)] = shown.as_slice() else {
        panic!("expected the summary alone, got {shown:?}");
    };
    (title.clone(), body.clone())
}

// qa: NOTIF-17:5
#[tokio::test]
async fn the_summary_names_the_day_its_first_page_still_ahead_and_what_is_overdue() {
    let pool = test_pool().await;
    seed_day(
        &pool,
        &[
            ("Gym", "2026-09-15T06:00:00"),
            ("Daily standup", "2026-09-15T09:30:00"),
            ("Lunch", "2026-09-15T12:00:00"),
            ("Water the plants", "2026-09-15"),
        ],
    )
    .await;

    let (title, body) = summary_at(&pool, local_at(2026, 9, 15, 7, 0)).await;

    let at = if crate::clock::uses_24_hour() {
        "09:30"
    } else {
        "9:30am"
    };
    assert_eq!(title, "Tuesday, September 15");
    assert_eq!(
        body,
        format!("Daily standup at {at} first, and 3 more. 1 overdue.")
    );
}

// qa: NOTIF-17:5
#[tokio::test]
async fn with_nothing_timed_ahead_the_summary_counts_the_day_and_what_is_overdue() {
    let pool = test_pool().await;
    seed_day(
        &pool,
        &[
            ("Pay rent", "2026-09-15"),
            ("Call mom", "2026-09-15"),
            ("File taxes", "2026-09-14T17:00:00"),
        ],
    )
    .await;

    assert_eq!(
        summary_at(&pool, local_at(2026, 9, 15, 7, 0)).await.1,
        "2 pages today. 1 overdue."
    );
}

struct Capture(std::sync::Mutex<Vec<String>>);

impl log::Log for Capture {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }

    fn log(&self, record: &log::Record) {
        self.0.lock().unwrap().push(record.args().to_string());
    }

    fn flush(&self) {}
}

static CAPTURE: Capture = Capture(std::sync::Mutex::new(Vec::new()));

#[tokio::test]
async fn a_reminder_the_system_would_not_show_is_not_logged_as_fired() {
    let _ = log::set_logger(&CAPTURE);
    log::set_max_level(log::LevelFilter::Info);
    let pool = test_pool().await;
    let now = local_at(2026, 5, 25, 9, 0);
    insert_test_page(&pool, TestPage::new("refused", "Dentist"))
        .await
        .unwrap();
    insert_schedule(&pool, "s-refused", "refused", &local_wall(&now, 15), None).await;
    insert_reminder(&pool, "refused", 15).await;
    let mut settings = settings_with_quiet("22:00", "08:00");
    settings.quiet_hours_enabled = false;
    settings.overdue_alerts = false;
    let mut handed: Vec<String> = Vec::new();

    tick(
        &pool,
        &settings,
        &mut SchedulerRuntime::default(),
        now,
        async || Permission::Allowed,
        &mut |_, _, log_id| {
            handed.push(log_id.to_string());
            false
        },
    )
    .await
    .unwrap();

    let [log_id] = handed.as_slice() else {
        panic!("expected one reminder handed over, got {handed:?}");
    };
    let fired = CAPTURE
        .0
        .lock()
        .unwrap()
        .iter()
        .any(|line| line.starts_with("notification_fired") && line.contains(log_id.as_str()));
    assert!(!fired, "log_id {log_id} was logged as fired");
}
