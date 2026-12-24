use super::*;
use crate::pool::test_pool;

const NOW_TS: &str = "2026-05-25 09:00:00";

/// The tick window the arms take, ending at `NOW_TS` in both readings.
fn window() -> ReminderWindow {
    window_at("2026-05-25T09:00:00")
}

/// A tick window ending at a wall-clock, read as the same instant in UTC.
fn window_at(end: &str) -> ReminderWindow {
    ReminderWindow::for_test(naive(end), naive(end).and_utc())
}

/// A tick window ending at an instant, for the arms that only read the absolute side.
fn window_ending(end_utc: chrono::DateTime<chrono::Utc>) -> ReminderWindow {
    ReminderWindow::for_test(end_utc.naive_utc(), end_utc)
}

async fn insert_page(pool: &sqlx::SqlitePool, id: &str, status: &str, created_at: &str) {
    sqlx::query(
        "INSERT INTO pages
         (id, title, content_text, status, priority, tags, sort_order, created_at, updated_at)
         VALUES (?, ?, '', ?, 0, '[]', 0, ?, ?)",
    )
    .bind(id)
    .bind(id)
    .bind(status)
    .bind(created_at)
    .bind(created_at)
    .execute(pool)
    .await
    .unwrap();
}

async fn soft_delete_page(pool: &sqlx::SqlitePool, id: &str) {
    sqlx::query("UPDATE pages SET deleted_at = '2026-05-24T00:00:00' WHERE id = ?")
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
}

async fn insert_schedule(
    pool: &sqlx::SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    status: &str,
) {
    sqlx::query(
        "INSERT INTO page_schedules (id, page_id, scheduled_start, status, created_at)
         VALUES (?, ?, ?, ?, '2026-05-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .bind(scheduled_start)
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_schedule_tz(
    pool: &sqlx::SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    timezone: &str,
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

async fn insert_reminder(pool: &sqlx::SqlitePool, page_id: &str, minutes_before: i64) {
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES (?, ?, ?, '2026-05-01T00:00:00')",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(page_id)
    .bind(minutes_before)
    .execute(pool)
    .await
    .unwrap();
}

async fn log_count(pool: &sqlx::SqlitePool, kind: &str) -> i64 {
    sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM notification_log WHERE type = ?")
        .bind(kind)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn explicit_reminder_due_in_window_is_returned() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "p1", 10).await;

    let due = due_explicit_reminders(&pool, &window()).await.unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1#10");
    assert_eq!(due[0].page_id, "p1");
    assert_eq!(due[0].title, "p1");
    assert_eq!(due[0].minutes_before, 10);
}

#[tokio::test]
async fn explicit_reminder_outside_window_is_skipped() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T10:00:00", "not_started").await;
    insert_reminder(&pool, "p1", 10).await;

    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn all_day_event_has_no_explicit_reminder() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25", "not_started").await;
    insert_reminder(&pool, "p1", 0).await;

    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn explicit_reminder_excludes_done_and_deleted_and_already_fired() {
    let pool = test_pool().await;
    insert_page(&pool, "done", "done", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "sd", "done", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "done", 10).await;
    insert_page(&pool, "del", "not_started", "2026-05-01T00:00:00").await;
    soft_delete_page(&pool, "del").await;
    insert_schedule(&pool, "sx", "del", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "del", 10).await;
    insert_page(&pool, "skip", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "ss", "skip", "2026-05-25T09:10:00", "done").await;
    insert_reminder(&pool, "skip", 10).await;
    insert_page(&pool, "fired", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "sf", "fired", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "fired", 10).await;
    log_reminder_fired(&pool, "fired", "sf#10", NOW_TS)
        .await
        .unwrap();

    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn explicit_multi_lead_second_reminder_fires_in_a_later_tick() {
    // Two leads on one page fire in separate ticks; dedup is per lead, not per schedule row.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "p1", 70).await; // fires 08:00
    insert_reminder(&pool, "p1", 10).await; // fires 09:00

    let tick_a = due_explicit_reminders(&pool, &window_at("2026-05-25T08:00:00"))
        .await
        .unwrap();
    assert_eq!(tick_a.len(), 1);
    assert_eq!(tick_a[0].minutes_before, 70);
    log_reminder_fired(
        &pool,
        &tick_a[0].page_id,
        &tick_a[0].schedule_id,
        "2026-05-25 08:00:00",
    )
    .await
    .unwrap();

    let tick_b = due_explicit_reminders(&pool, &window_at("2026-05-25T09:00:00"))
        .await
        .unwrap();
    assert_eq!(
        tick_b.len(),
        1,
        "second reminder lead should fire in its own tick"
    );
    assert_eq!(tick_b[0].minutes_before, 10);
}

#[tokio::test]
async fn none_sentinel_reminder_never_fires() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:00:00", "not_started").await;
    insert_reminder(&pool, "p1", -1).await;

    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn floating_synced_oneoff_explicit_reminder_fires_on_native_path() {
    // A synced one-off with no timezone (a floating CalDAV DTSTART) is device-local, so the
    // native explicit path must still fire it; the synced path handles only zoned events.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await; // tz NULL
    insert_reminder(&pool, "p1", 10).await;
    crate::pool::insert_test_page_sync(&pool, "p1", "active")
        .await
        .unwrap();

    let due = due_explicit_reminders(&pool, &window()).await.unwrap();
    assert_eq!(
        due.len(),
        1,
        "floating synced one-off should fire on native path"
    );
    assert_eq!(due[0].schedule_id, "s1#10");
}

#[tokio::test]
async fn zoned_synced_oneoff_is_excluded_from_native_path() {
    // A zoned synced one-off is absolute, so the native explicit query must exclude it.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(&pool, "s1", "p1", "2026-05-25T09:10:00", "America/New_York").await;
    insert_reminder(&pool, "p1", 10).await;
    crate::pool::insert_test_page_sync(&pool, "p1", "active")
        .await
        .unwrap();

    assert!(
        due_explicit_reminders(&pool, &window())
            .await
            .unwrap()
            .is_empty(),
        "zoned synced one-off must not fire on the native path"
    );
}

// The zoned synced one-off path resolves source-zone wall-clock plus lead to an absolute UTC
// instant. Lead selection matches every other origin: explicit if present, else the global
// default, silent on `-1`.

// 09:00 America/New_York (EDT, UTC-4) minus 10 min is 12:50 UTC.
fn synced_oneoff_now() -> chrono::DateTime<chrono::Utc> {
    naive("2026-05-25T12:50:00").and_utc()
}

async fn seed_synced_oneoff(pool: &sqlx::SqlitePool, page_id: &str, schedule_id: &str) {
    insert_page(pool, page_id, "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(
        pool,
        schedule_id,
        page_id,
        "2026-05-25T09:00:00",
        "America/New_York",
    )
    .await;
    crate::pool::insert_test_page_sync(pool, page_id, "active")
        .await
        .unwrap();
}

#[tokio::test]
async fn synced_oneoff_explicit_fires_at_the_absolute_instant() {
    let pool = test_pool().await;
    seed_synced_oneoff(&pool, "p1", "s1").await;
    insert_reminder(&pool, "p1", 10).await;

    // The global default differs, so the explicit lead must win.
    let due = due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 5)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1#10");
    assert_eq!(due[0].minutes_before, 10);
}

#[tokio::test]
async fn synced_oneoff_without_explicit_reminder_uses_the_global_default() {
    let pool = test_pool().await;
    seed_synced_oneoff(&pool, "p1", "s1").await;

    let due = due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 10)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1#10");
    assert_eq!(due[0].minutes_before, 10);
}

#[tokio::test]
async fn synced_oneoff_none_sentinel_beats_the_global_default() {
    // `-1` means never remind, and must survive the fallback.
    let pool = test_pool().await;
    seed_synced_oneoff(&pool, "p1", "s1").await;
    insert_reminder(&pool, "p1", -1).await;

    assert!(
        due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn synced_oneoff_excludes_all_day_done_and_already_fired() {
    let pool = test_pool().await;
    insert_page(&pool, "allday", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(&pool, "sa", "allday", "2026-05-25", "America/New_York").await;
    crate::pool::insert_test_page_sync(&pool, "allday", "active")
        .await
        .unwrap();
    insert_reminder(&pool, "allday", 10).await;
    seed_synced_oneoff(&pool, "done", "sd").await;
    sqlx::query("UPDATE pages SET status = 'done' WHERE id = 'done'")
        .execute(&pool)
        .await
        .unwrap();
    insert_reminder(&pool, "done", 10).await;
    seed_synced_oneoff(&pool, "fired", "sf").await;
    insert_reminder(&pool, "fired", 10).await;
    log_reminder_fired(&pool, "fired", "sf#10", "2026-05-25T12:50:00")
        .await
        .unwrap();

    assert!(
        due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 5)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn synced_oneoff_does_not_catch_up_a_past_instant() {
    // An instant over 60s in the past must not backfill, though the coarse SQL prefilter returns it.
    let pool = test_pool().await;
    seed_synced_oneoff(&pool, "p1", "s1").await;
    insert_reminder(&pool, "p1", 10).await;

    let ten_min_late = naive("2026-05-25T13:00:00").and_utc(); // fire was 12:50
    assert!(due_synced_reminders(&pool, &window_ending(ten_min_late), 5)
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn synced_oneoff_multi_lead_second_fires_in_a_later_tick() {
    // Per-lead dedup, as in the native case.
    let pool = test_pool().await;
    seed_synced_oneoff(&pool, "p1", "s1").await; // 09:00 EDT = 13:00 UTC
    insert_reminder(&pool, "p1", 70).await; // fires 11:50 UTC
    insert_reminder(&pool, "p1", 10).await; // fires 12:50 UTC

    let tick_a = due_synced_reminders(&pool, &window_at("2026-05-25T11:50:00"), 5)
        .await
        .unwrap();
    assert_eq!(tick_a.len(), 1);
    assert_eq!(tick_a[0].minutes_before, 70);
    log_reminder_fired(
        &pool,
        &tick_a[0].page_id,
        &tick_a[0].schedule_id,
        "2026-05-25T11:50:00",
    )
    .await
    .unwrap();

    let tick_b = due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 5)
        .await
        .unwrap();
    assert_eq!(tick_b.len(), 1, "second lead fires in its own tick");
    assert_eq!(tick_b[0].minutes_before, 10);
}

#[tokio::test]
async fn default_reminder_uses_global_lead_time() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await;

    let due = due_default_reminders(&pool, 10, &window()).await.unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1");
    assert_eq!(due[0].minutes_before, 10);
}

#[tokio::test]
async fn default_reminder_skips_pages_with_explicit_reminders() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await;
    insert_reminder(&pool, "p1", 10).await; // has explicit config

    assert!(due_default_reminders(&pool, 10, &window())
        .await
        .unwrap()
        .is_empty());
}

// qa: NOTIF-10
#[tokio::test]
async fn floating_synced_oneoff_default_reminder_fires_on_native_path() {
    // With no page_reminders row the global default is the only lead, and the synced path can't serve a zone-less row.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await; // tz NULL
    crate::pool::insert_test_page_sync(&pool, "p1", "active")
        .await
        .unwrap();

    let due = due_default_reminders(&pool, 10, &window()).await.unwrap();
    assert_eq!(
        due.len(),
        1,
        "floating synced one-off got no default reminder"
    );
    assert_eq!(due[0].schedule_id, "s1");
    assert!(
        due_synced_reminders(&pool, &window_ending(synced_oneoff_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn daily_summary_marker_dedups_per_day() {
    let pool = test_pool().await;
    assert!(!daily_summary_fired_on(&pool, "2026-05-25").await.unwrap());

    log_daily_summary(&pool, NOW_TS).await.unwrap();

    assert!(daily_summary_fired_on(&pool, "2026-05-25").await.unwrap());
    assert!(!daily_summary_fired_on(&pool, "2026-05-26").await.unwrap());
}

#[tokio::test]
async fn today_count_dedups_pages_and_includes_all_day() {
    let pool = test_pool().await;
    insert_page(&pool, "timed", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "t1", "timed", "2026-05-25T09:00:00", "not_started").await;
    insert_schedule(&pool, "t2", "timed", "2026-05-25T14:00:00", "not_started").await; // same page twice
    insert_page(&pool, "allday", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "a1", "allday", "2026-05-25", "not_started").await;
    insert_page(&pool, "done", "done", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "d1", "done", "2026-05-25T10:00:00", "not_started").await;
    insert_page(&pool, "other", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "o1", "other", "2026-05-26T10:00:00", "not_started").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 2);
}

#[tokio::test]
async fn neither_count_names_a_page_set_to_never_remind() {
    let pool = test_pool().await;
    insert_page(&pool, "quiet", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "q1", "quiet", "2026-05-25T10:00:00", "not_started").await;
    insert_page(&pool, "late", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "l1", "late", "2026-05-25T08:00:00", "not_started").await;
    insert_page(&pool, "series", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "series", "2026-05-01T07:00:00").await;
    for page in ["quiet", "late", "series"] {
        crate::create_page_reminder(&pool, page, crate::NO_REMINDERS)
            .await
            .unwrap();
    }
    insert_page(&pool, "loud", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "o1", "loud", "2026-05-25T08:30:00", "not_started").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 1);
    let overdue = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc());
    assert_eq!(overdue.await.unwrap(), 1);
}

#[tokio::test]
async fn today_count_enumerates_the_rule_not_the_head() {
    let pool = test_pool().await;
    // Nothing advances the head but completion, so a series left running for days
    // parks it in the past while the rule keeps yielding — including today.
    insert_page(&pool, "lagging", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "lagging", "2026-05-01T09:00:00").await;
    set_page_start(&pool, "lagging", "2026-05-20T09:00:00").await;
    // Same shape, but the series doesn't open until tomorrow.
    insert_page(&pool, "not_yet", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "not_yet", "2026-05-26T09:00:00").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 1);
}

#[tokio::test]
async fn today_count_ignores_a_recurring_pages_stale_anchor() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    // The series opens tomorrow; only the pre-rule anchor row sits on today, and
    // the rule no longer owns it.
    insert_rule(&pool, "rec", "2026-05-26T09:00:00").await;
    insert_schedule(&pool, "anchor", "rec", "2026-05-25T09:00:00", "not_started").await;
    set_page_start(&pool, "rec", "2026-05-26T09:00:00").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 0);
}

#[tokio::test]
async fn today_count_includes_an_all_day_series() {
    let pool = test_pool().await;
    // Date-only base → all-day occurrences, which sort at midnight and so must
    // land inside the day window the count builds around `date`.
    insert_page(&pool, "ad", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "ad", "2026-05-01").await;
    set_page_start(&pool, "ad", "2026-05-20").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 1);
}

#[tokio::test]
async fn today_count_excludes_skipped_completed_and_exdated_occurrences() {
    let pool = test_pool().await;
    for id in ["skipped", "completed", "exdated"] {
        insert_page(&pool, id, "not_started", "2026-05-01T00:00:00").await;
        insert_rule(&pool, id, "2026-05-01T09:00:00").await;
        set_page_start(&pool, id, "2026-05-20T09:00:00").await;
    }
    set_skipped(&pool, "skipped", "2026-05-25").await;
    set_completed(&pool, "completed", "2026-05-25").await;
    set_exdates(&pool, "exdated", &["2026-05-25"]).await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 0);
}

#[tokio::test]
async fn today_count_includes_a_materialised_override() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-01T09:00:00").await;
    set_page_start(&pool, "rec", "2026-05-27T09:00:00").await;
    // Today's 09:00 occurrence was moved to the afternoon — one page, counted once
    // off the override row while the rule's own slot is excluded.
    insert_override(
        &pool,
        "ovr",
        "rec",
        "2026-05-25T15:00:00",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 1);
}

#[tokio::test]
async fn today_count_follows_an_occurrence_moved_off_the_day() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-01T09:00:00").await;
    // Moved to tomorrow: it counts there, and today's slot is not resurrected.
    insert_override(
        &pool,
        "ovr",
        "rec",
        "2026-05-26T09:00:00",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 0);
    assert_eq!(today_scheduled_count(&pool, "2026-05-26").await.unwrap(), 1);
}

#[tokio::test]
async fn today_count_reads_every_schedule_of_a_non_recurring_page() {
    let pool = test_pool().await;
    insert_page(&pool, "two_blocks", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "s1",
        "two_blocks",
        "2026-05-24T09:00:00",
        "not_started",
    )
    .await;
    insert_schedule(
        &pool,
        "s2",
        "two_blocks",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;
    // The denorm only refreshes on a schedule write, so it can point at the
    // earlier block while a later one falls on `date` — count the rows, not it.
    set_page_start(&pool, "two_blocks", "2026-05-24T09:00:00").await;

    assert_eq!(today_scheduled_count(&pool, "2026-05-25").await.unwrap(), 1);
}

// qa: NOTIF-17:5
#[tokio::test]
async fn the_first_page_ahead_is_the_earliest_open_timed_one_still_to_come_today() {
    let pool = test_pool().await;
    insert_page(&pool, "earlier", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "e1", "earlier", "2026-05-25T08:00:00", "not_started").await;
    insert_page(&pool, "allday", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "a1", "allday", "2026-05-25", "not_started").await;
    insert_page(&pool, "done", "done", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "d1", "done", "2026-05-25T09:15:00", "not_started").await;
    insert_page(&pool, "quiet", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "q1", "quiet", "2026-05-25T09:20:00", "not_started").await;
    crate::create_page_reminder(&pool, "quiet", crate::NO_REMINDERS)
        .await
        .unwrap();
    insert_page(&pool, "standup", "not_started", "2026-05-25T00:00:00").await;
    insert_schedule(&pool, "s1", "standup", "2026-05-25T09:30:00", "not_started").await;
    insert_page(&pool, "lunch", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "l1", "lunch", "2026-05-25T12:00:00", "not_started").await;
    insert_page(&pool, "tomorrow", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "t1",
        "tomorrow",
        "2026-05-26T08:00:00",
        "not_started",
    )
    .await;

    let first = first_timed_page_ahead(&pool, NOW_TS)
        .await
        .unwrap()
        .unwrap();

    assert_eq!(first.title, "standup");
    assert_eq!(first.start, "2026-05-25T09:30:00");
}

// qa: NOTIF-17:5
#[tokio::test]
async fn the_first_page_ahead_can_be_a_series_occurrence_or_one_moved_onto_today() {
    let pool = test_pool().await;
    insert_page(&pool, "series", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "series", "2026-05-01T10:00:00").await;
    set_page_start(&pool, "series", "2026-05-20T10:00:00").await;
    insert_page(&pool, "standup", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "standup", "2026-05-25T11:00:00", "not_started").await;

    let first = first_timed_page_ahead(&pool, NOW_TS)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        (first.title.as_str(), first.start.as_str()),
        ("series", "2026-05-25T10:00:00")
    );

    insert_override(
        &pool,
        "ovr",
        "series",
        "2026-05-25T09:45:00",
        "2026-05-25T10:00:00",
        "not_started",
    )
    .await;

    let first = first_timed_page_ahead(&pool, NOW_TS)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(first.start, "2026-05-25T09:45:00");
}

#[tokio::test]
async fn a_synced_series_from_another_zone_is_ahead_by_the_viewer_s_clock() {
    // The device is UTC here, so 13:00 in Berlin is 11:00, and 10:30 there has already started.
    let pool = test_pool().await;
    for (id, start) in [
        ("started", "2026-05-01T10:30:00"),
        ("team sync", "2026-05-01T13:00:00"),
    ] {
        insert_page(&pool, id, "not_started", "2026-05-01T00:00:00").await;
        insert_rule(&pool, id, start).await;
        sqlx::query(
            "UPDATE page_recurrence_rules SET timezone = 'Europe/Berlin' WHERE page_id = ?",
        )
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
        crate::pool::insert_test_page_sync(&pool, id, "active")
            .await
            .unwrap();
    }

    let first = first_timed_page_ahead(&pool, NOW_TS)
        .await
        .unwrap()
        .unwrap();

    assert_eq!(
        (first.title.as_str(), first.start.as_str()),
        ("team sync", "2026-05-25T11:00:00")
    );
}

// qa: NOTIF-17:5
#[tokio::test]
async fn no_page_is_ahead_once_today_s_timed_pages_have_started() {
    let pool = test_pool().await;
    insert_page(&pool, "earlier", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "e1", "earlier", "2026-05-25T08:00:00", "not_started").await;
    insert_page(&pool, "allday", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "a1", "allday", "2026-05-25", "not_started").await;

    assert!(first_timed_page_ahead(&pool, NOW_TS)
        .await
        .unwrap()
        .is_none());
}

#[tokio::test]
async fn overdue_count_window_and_recency() {
    let pool = test_pool().await;
    let stale_cutoff = "2026-05-24 09:00:00"; // now - 24h

    insert_page(&pool, "od", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s_od", "od", "2026-05-25T07:00:00", "not_started").await;
    // Excluded — just imported (created inside the import-skip window).
    insert_page(&pool, "fresh", "not_started", "2026-05-25T08:59:00").await;
    insert_schedule(
        &pool,
        "s_fresh",
        "fresh",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;
    insert_page(&pool, "ad", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s_ad", "ad", "2026-05-25", "not_started").await;
    insert_page(&pool, "ancient", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "s_anc",
        "ancient",
        "2026-05-23T07:00:00",
        "not_started",
    )
    .await;

    let n = overdue_count(&pool, NOW_TS, stale_cutoff, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 1);
}

const STALE_CUTOFF: &str = "2026-05-24 09:00:00";

// The tick instant the scheduler passes; its import-skip cutoff is 08:55Z, which the fresh
// pages below are dated against. Equals `NOW_TS` read as UTC unless a test names another clock.
fn now_utc() -> chrono::DateTime<chrono::Utc> {
    naive("2026-05-25T09:00:00").and_utc()
}

#[tokio::test]
async fn overdue_count_enumerates_an_occurrence_the_stale_head_missed() {
    let pool = test_pool().await;
    // The head lapsed out of the window days ago, so reading it finds nothing —
    // but the rule yielded an occurrence 2h ago that is still not done, and a
    // recurring page has no page_schedules row to find it by either.
    insert_page(&pool, "lapsed", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "lapsed", "2026-05-01T07:00:00").await;
    set_page_start(&pool, "lapsed", "2026-05-20T07:00:00").await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 1);
}

#[tokio::test]
async fn overdue_count_counts_a_lagging_series_once_for_several_occurrences() {
    let pool = test_pool().await;
    insert_page(&pool, "lapsed", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "lapsed", "2026-05-01T10:00:00").await;
    set_page_start(&pool, "lapsed", "2026-05-20T10:00:00").await;

    // A 48h window holds two of this series' occurrences; the summary reports
    // pages, not occurrences.
    let n = overdue_count(&pool, NOW_TS, "2026-05-23 09:00:00", now_utc())
        .await
        .unwrap();
    assert_eq!(n, 1);
}

#[tokio::test]
async fn overdue_count_excludes_skipped_completed_and_exdated_occurrences() {
    let pool = test_pool().await;
    for id in ["skipped", "completed", "exdated"] {
        insert_page(&pool, id, "not_started", "2026-05-01T00:00:00").await;
        insert_rule(&pool, id, "2026-05-01T07:00:00").await;
        set_page_start(&pool, id, "2026-05-20T07:00:00").await;
    }
    set_skipped(&pool, "skipped", "2026-05-25").await;
    set_completed(&pool, "completed", "2026-05-25").await;
    set_exdates(&pool, "exdated", &["2026-05-25"]).await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn overdue_count_ignores_an_occurrence_moved_out_of_the_window() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-01T07:00:00").await;
    // This morning's occurrence was moved to tonight — nothing is late yet, and
    // the original slot must not count in its place.
    insert_override(
        &pool,
        "ov",
        "rec",
        "2026-05-25T20:00:00",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn overdue_count_skips_a_freshly_created_series() {
    // The recency cutoff exists to skip a fresh import batch, and an import
    // creates recurring pages too — so it has to reach the enumerated arm, not
    // just the page_schedules one. Without it this series' 07:00 occurrence counts.
    let pool = test_pool().await;
    insert_page(&pool, "fresh", "not_started", "2026-05-25T08:59:00").await;
    insert_rule(&pool, "fresh", "2026-05-01T07:00:00").await;
    set_page_start(&pool, "fresh", "2026-05-20T07:00:00").await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 0);
}

// qa: NOTIF-12:2
#[tokio::test]
async fn overdue_count_counts_a_page_created_before_the_utc_recency_cutoff() {
    let pool = test_pool().await;
    // A UTC−7 machine at 02:00 local. `created_at` is UTC, so a page made three
    // hours ago reads 06:00Z — later than the local-clock cutoff, which would
    // swallow it as a fresh import.
    insert_page(&pool, "od", "not_started", "2026-05-25T06:00:00.000Z").await;
    insert_schedule(&pool, "s_od", "od", "2026-05-25T01:00:00", "not_started").await;

    let n = overdue_count(
        &pool,
        "2026-05-25 02:00:00",
        "2026-05-24 02:00:00",
        now_utc(),
    )
    .await
    .unwrap();
    assert_eq!(n, 1);
}

// qa: NOTIF-12:2
#[tokio::test]
async fn overdue_count_skips_a_fresh_import_east_of_utc() {
    let pool = test_pool().await;
    // A UTC+9 machine at 18:00 local: the batch landed a minute ago (08:59Z),
    // earlier than any local-clock cutoff, so the import skip never fires.
    insert_page(&pool, "fresh", "not_started", "2026-05-25T08:59:00.000Z").await;
    insert_rule(&pool, "fresh", "2026-05-01T07:00:00").await;
    set_page_start(&pool, "fresh", "2026-05-20T07:00:00").await;

    let n = overdue_count(
        &pool,
        "2026-05-25 18:00:00",
        "2026-05-24 18:00:00",
        now_utc(),
    )
    .await
    .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn overdue_count_ignores_an_all_day_series() {
    let pool = test_pool().await;
    insert_page(&pool, "ad", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "ad", "2026-05-01").await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 0);
}

#[tokio::test]
async fn overdue_count_ignores_a_synced_occurrence_before_the_connect_day() {
    let pool = test_pool().await;
    // Yesterday's 20:00 occurrence is in the window for both series, but for the
    // calendar connected today it predates the user — a fresh connect must not
    // open its series already overdue.
    insert_page(
        &pool,
        "connected_today",
        "not_started",
        "2026-05-01T00:00:00",
    )
    .await;
    insert_rule(&pool, "connected_today", "2026-05-01T20:00:00").await;
    crate::pool::insert_test_page_sync_connected_at(
        &pool,
        "connected_today",
        "active",
        "2026-05-25T12:00:00.000Z",
    )
    .await
    .unwrap();

    insert_page(
        &pool,
        "connected_before",
        "not_started",
        "2026-05-01T00:00:00",
    )
    .await;
    insert_rule(&pool, "connected_before", "2026-05-01T20:00:00").await;
    crate::pool::insert_test_page_sync(&pool, "connected_before", "active")
        .await
        .unwrap();

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(
        n, 1,
        "only the series connected before the occurrence counts"
    );
}

#[tokio::test]
async fn overdue_count_ignores_a_recurring_pages_stale_anchor() {
    let pool = test_pool().await;
    // The series opens tomorrow; only the lingering pre-rule anchor sits in the
    // overdue window, and it does not represent anything the user still owes.
    insert_page(&pool, "ahead", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "ahead", "2026-05-26T07:00:00").await;
    insert_schedule(
        &pool,
        "anchor",
        "ahead",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;
    set_page_start(&pool, "ahead", "2026-05-26T07:00:00").await;

    let n = overdue_count(&pool, NOW_TS, STALE_CUTOFF, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 0);
}

async fn set_page_start(pool: &sqlx::SqlitePool, page_id: &str, start: &str) {
    sqlx::query("UPDATE pages SET scheduled_start = ? WHERE id = ?")
        .bind(start)
        .bind(page_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn insert_rule(pool: &sqlx::SqlitePool, page_id: &str, scheduled_start: &str) {
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, scheduled_start, timezone, created_at)
         VALUES (?, ?, 'FREQ=DAILY', ?, 'UTC', '2026-05-01T00:00:00')",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(page_id)
    .bind(scheduled_start)
    .execute(pool)
    .await
    .unwrap();
}

/// Provider EXDATEs on the page's rule (the `rrule_exdates` JSON array).
async fn set_exdates(pool: &sqlx::SqlitePool, page_id: &str, dates: &[&str]) {
    sqlx::query("UPDATE page_recurrence_rules SET rrule_exdates = ? WHERE page_id = ?")
        .bind(serde_json::to_string(dates).unwrap())
        .bind(page_id)
        .execute(pool)
        .await
        .unwrap();
}

/// Materialized override row (`rule_id` set) for the page's recurrence rule —
/// represents a moved/edited occurrence, distinct from the lingering anchor.
async fn insert_override(
    pool: &sqlx::SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    original_date: &str,
    status: &str,
) {
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, rule_id, original_date, status, created_at)
         VALUES (?, ?, ?, (SELECT id FROM page_recurrence_rules WHERE page_id = ?), ?, ?,
                 '2026-05-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .bind(scheduled_start)
    .bind(page_id)
    .bind(original_date)
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn diagnostics_flag_recurring_drift() {
    let pool = test_pool().await;
    // Recurring page whose head has advanced to the next occurrence (page denorm
    // start) while a stale page_schedules row still points at the original date.
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    set_page_start(&pool, "rec", "2026-05-26T09:00:00").await; // advanced head
    insert_rule(&pool, "rec", "2026-05-25T09:00:00").await;

    let diag = reminder_fire_diagnostics(&pool, "rec")
        .await
        .unwrap()
        .expect("page exists");
    assert_eq!(diag.has_rule, 1);
    assert_eq!(diag.status, "not_started");
    assert_eq!(
        diag.page_scheduled_start.as_deref(),
        Some("2026-05-26T09:00:00")
    );
    assert!(diag.completed_at.is_none());
    // The firing row (the original 09:00 occurrence) differs from the advanced
    // page start — this is the drift signal the scheduler logs.
    assert_ne!(
        diag.page_scheduled_start.as_deref(),
        Some("2026-05-25T09:00:00")
    );
}

#[tokio::test]
async fn diagnostics_for_one_off_page_have_no_rule() {
    let pool = test_pool().await;
    insert_page(&pool, "once", "not_started", "2026-05-01T00:00:00").await;
    set_page_start(&pool, "once", "2026-05-25T09:00:00").await;

    let diag = reminder_fire_diagnostics(&pool, "once")
        .await
        .unwrap()
        .expect("page exists");
    assert_eq!(diag.has_rule, 0);
    assert_eq!(
        diag.page_scheduled_start.as_deref(),
        Some("2026-05-25T09:00:00")
    );
}

#[tokio::test]
async fn diagnostics_none_for_missing_page() {
    let pool = test_pool().await;
    assert!(reminder_fire_diagnostics(&pool, "ghost")
        .await
        .unwrap()
        .is_none());
}

// Per-occurrence firing (native + synced, DST, dedup, completed-silent) lives in
// `recurrence_derive_tests`. These pin the two things that stay in this module:
// the `due_recurring_reminders` seam threads through to the enumeration, and the
// one-off page_schedules queries partition occurrences correctly with a recurring
// page's rows (skip the stale anchor, still fire a materialized override).

fn naive(s: &str) -> chrono::NaiveDateTime {
    chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S").unwrap()
}

#[tokio::test]
async fn due_recurring_reminders_fires_a_native_occurrence() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-25T09:00:00").await; // daily, timed base
    insert_reminder(&pool, "rec", 30).await;
    // 09:00 with a 30-min lead fires at 08:30 (device-local; native series).
    let now = naive("2026-05-25T08:30:00");

    let due = due_recurring_reminders(&pool, &window_ending(now.and_utc()), 15)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "rec@2026-05-25T09:00:00#30");
}

#[tokio::test]
async fn native_reminder_paths_skip_a_recurring_pages_anchor_row() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    set_page_start(&pool, "rec", "2026-05-25T09:10:00").await;
    insert_rule(&pool, "rec", "2026-05-25T09:10:00").await;
    // The original scheduleOnce anchor (rule_id IS NULL) lingers at the head time.
    // The enumeration owns that occurrence, so firing off the anchor would double it.
    insert_schedule(&pool, "anchor", "rec", "2026-05-25T09:10:00", "not_started").await;

    assert!(due_default_reminders(&pool, 10, &window())
        .await
        .unwrap()
        .is_empty());
    insert_reminder(&pool, "rec", 10).await;
    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn native_default_path_fires_a_recurring_override_row() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    set_page_start(&pool, "rec", "2026-05-25T09:10:00").await;
    insert_rule(&pool, "rec", "2026-05-25T09:10:00").await;
    // A moved/edited occurrence materialized as a real page_schedules row fires via
    // the page_schedules query; the enumeration excludes its original_date, so the
    // two paths partition the series' occurrences rather than double-firing one.
    insert_override(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:10:00",
        "2026-05-25T09:10:00",
        "not_started",
    )
    .await;

    let via_schedule = due_default_reminders(&pool, 10, &window()).await.unwrap();
    assert_eq!(via_schedule.len(), 1);
    assert_eq!(via_schedule[0].schedule_id, "ov");
}

/// A detached series' override renders as an ordinary unlocked block, so its
/// reminder must fire — on the native path, at the device-local wall-clock.
/// Detaching runs `float_wall_clock`, which rewrites the row into the device zone
/// and clears its stamp; from then on the zoned path (active-synced only) no
/// longer owns it. Pins the handoff so neither query drops it and neither doubles it.
#[tokio::test]
async fn a_detached_overrides_reminder_fires_once_on_the_native_path() {
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-25T09:00:00").await;
    crate::pool::insert_test_page_sync(&pool, "rec", "detached")
        .await
        .unwrap();
    // Post-float shape: device-local wall-clock, timezone cleared.
    insert_override(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:10:00",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;

    let due = due_default_reminders(&pool, 10, &window()).await.unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "ov");
    assert_eq!(due[0].scheduled_start, "2026-05-25T09:10:00");
    assert!(
        due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
            .await
            .unwrap()
            .is_empty(),
        "the zoned path is active-synced only and must not double-fire it"
    );
}

#[tokio::test]
async fn trashing_the_page_silences_a_detached_overrides_reminder() {
    // The block is gone from the calendar, so the reminder goes with it — the
    // override row outlives the page until the trash is emptied.
    let pool = test_pool().await;
    insert_page(&pool, "rec", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "rec", "2026-05-25T09:00:00").await;
    crate::pool::insert_test_page_sync(&pool, "rec", "detached")
        .await
        .unwrap();
    insert_override(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:10:00",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;
    soft_delete_page(&pool, "rec").await;

    assert!(due_default_reminders(&pool, 10, &window())
        .await
        .unwrap()
        .is_empty());
}

// See `due_synced_override_reminders`'s doc for the override-materialization
// contract. These tests pin it against completed/skipped, already-fired, floating,
// and multi-instance edge cases.

/// Zoned materialized override row for the page's rule.
async fn insert_override_tz(
    pool: &sqlx::SqlitePool,
    id: &str,
    page_id: &str,
    scheduled_start: &str,
    original_date: &str,
    timezone: &str,
    status: &str,
) {
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, timezone, rule_id, original_date, status, created_at)
         VALUES (?, ?, ?, ?, (SELECT id FROM page_recurrence_rules WHERE page_id = ?), ?, ?,
                 '2026-05-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .bind(scheduled_start)
    .bind(timezone)
    .bind(page_id)
    .bind(original_date)
    .bind(status)
    .execute(pool)
    .await
    .unwrap();
}

async fn mark_synced_override(pool: &sqlx::SqlitePool, page_id: &str) {
    insert_page(pool, page_id, "not_started", "2026-05-01T00:00:00").await;
    insert_rule(pool, page_id, "2026-05-25T09:00:00").await;
    crate::pool::insert_test_page_sync(pool, page_id, "active")
        .await
        .unwrap();
}

async fn set_completed(pool: &sqlx::SqlitePool, page_id: &str, occurrence_date: &str) {
    sqlx::query(
        "INSERT INTO completed_set (page_id, occurrence_date, clone_id) VALUES (?, ?, 'c')",
    )
    .bind(page_id)
    .bind(occurrence_date)
    .execute(pool)
    .await
    .unwrap();
}

async fn set_skipped(pool: &sqlx::SqlitePool, page_id: &str, occurrence_date: &str) {
    sqlx::query("INSERT INTO skip_set (page_id, occurrence_date) VALUES (?, ?)")
        .bind(page_id)
        .bind(occurrence_date)
        .execute(pool)
        .await
        .unwrap();
}

// 09:00 America/New_York (EDT, UTC−4) − 10 min lead = 08:50 EDT = 12:50 UTC.
fn override_now() -> chrono::DateTime<chrono::Utc> {
    naive("2026-05-25T12:50:00").and_utc()
}

#[tokio::test]
async fn synced_override_fires_at_moved_absolute_instant_with_default_lead() {
    let pool = test_pool().await;
    mark_synced_override(&pool, "rec").await;
    insert_override_tz(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;

    let due = due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "ov#10");
    assert_eq!(due[0].minutes_before, 10);
}

#[tokio::test]
async fn synced_override_uses_explicit_reminder_over_default() {
    let pool = test_pool().await;
    mark_synced_override(&pool, "rec").await;
    insert_override_tz(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;
    insert_reminder(&pool, "rec", 30).await; // 09:00 EDT − 30 = 12:30 UTC

    // The default-lead instant (12:50) must NOT fire once an explicit lead exists.
    assert!(
        due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
    let due = due_synced_override_reminders(&pool, &window_at("2026-05-25T12:30:00"), 10)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].minutes_before, 30);
}

#[tokio::test]
async fn completed_or_skipped_synced_override_is_silent() {
    let pool = test_pool().await;
    mark_synced_override(&pool, "done_ov").await;
    insert_override_tz(
        &pool,
        "ov_done",
        "done_ov",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;
    set_completed(&pool, "done_ov", "2026-05-25").await;

    mark_synced_override(&pool, "skip_ov").await;
    insert_override_tz(
        &pool,
        "ov_skip",
        "skip_ov",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;
    set_skipped(&pool, "skip_ov", "2026-05-25").await;

    assert!(
        due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn already_fired_synced_override_is_silent() {
    let pool = test_pool().await;
    mark_synced_override(&pool, "rec").await;
    insert_override_tz(
        &pool,
        "ov",
        "rec",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;
    log_reminder_fired(&pool, "rec", "ov#10", "2026-05-25T12:50:00")
        .await
        .unwrap();

    assert!(
        due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn synced_override_path_ignores_floating_and_unsynced_rows() {
    let pool = test_pool().await;
    // Floating (tz NULL) override on a synced series → device-local, served by
    // the native path, not this one.
    mark_synced_override(&pool, "float").await;
    insert_override(
        &pool,
        "ov_float",
        "float",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;

    // Zoned override but the page isn't actively synced → native path owns it.
    insert_page(&pool, "native", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "native", "2026-05-25T09:00:00").await;
    insert_override_tz(
        &pool,
        "ov_native",
        "native",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;

    assert!(
        due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn synced_override_fires_only_the_in_window_sibling() {
    let pool = test_pool().await;
    mark_synced_override(&pool, "rec").await;
    // Two moved instances of the same series; only the 09:00 one is in-window.
    insert_override_tz(
        &pool,
        "ov_early",
        "rec",
        "2026-05-25T09:00:00",
        "2026-05-25T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;
    insert_override_tz(
        &pool,
        "ov_late",
        "rec",
        "2026-05-25T20:00:00",
        "2026-05-26T09:00:00",
        "America/New_York",
        "not_started",
    )
    .await;

    let due = due_synced_override_reminders(&pool, &window_ending(override_now()), 10)
        .await
        .unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "ov_early#10");
}

#[tokio::test]
async fn prune_removes_only_rows_before_cutoff() {
    let pool = test_pool().await;
    log_reminder_fired(&pool, "p1", "s1", "2026-01-01 00:00:00")
        .await
        .unwrap();
    log_daily_summary(&pool, "2026-05-25 07:00:00")
        .await
        .unwrap();
    assert_eq!(log_count(&pool, "reminder").await, 1);
    assert_eq!(log_count(&pool, "overdue").await, 1);

    prune_notification_log(&pool, "2026-04-25 00:00:00")
        .await
        .unwrap();

    assert_eq!(log_count(&pool, "reminder").await, 0); // pruned
    assert_eq!(log_count(&pool, "overdue").await, 1); // kept
}

// Active synced recurring series fire through the enumeration, which resolves each occurrence's
// source zone to an absolute instant; covered in `recurrence_derive_tests`.

#[test]
fn synced_fire_instant_spring_forward_gap_never_fires() {
    // 2026-03-08 02:30 America/New_York doesn't exist (02:00 EST jumps to 03:00
    // EDT). `earliest()` is None in the gap → the reminder silently never fires.
    assert_eq!(
        synced_fire_instant("2026-03-08T02:30:00", "America/New_York", 0),
        None
    );
}

#[test]
fn synced_fire_instant_is_none_on_bad_zone_or_timestamp() {
    // The two guard branches: an unresolvable IANA zone and an unparseable
    // wall-clock both yield None (the reminder is skipped, never fired at a guess).
    assert_eq!(
        synced_fire_instant("2026-05-25T09:00:00", "Not/AZone", 0),
        None
    );
    assert_eq!(
        synced_fire_instant("not-a-timestamp", "America/New_York", 0),
        None
    );
}

#[test]
fn synced_fire_instant_fall_back_ambiguous_picks_the_earlier_offset() {
    // 2026-11-01 01:30 America/New_York happens twice (02:00 EDT falls back to
    // 01:00 EST). `earliest()` fires once at the first (EDT, UTC-4) instant —
    // 05:30Z, not the later 06:30Z EST one, and never both.
    let fire = synced_fire_instant("2026-11-01T01:30:00", "America/New_York", 0);
    assert_eq!(
        fire,
        Some(
            "2026-11-01T05:30:00Z"
                .parse::<chrono::DateTime<chrono::Utc>>()
                .unwrap()
        )
    );
}

/// Pins `overdue_count`'s origin-independence: a synced page counts and clears
/// like native; only rescheduling is locked.
#[tokio::test]
async fn overdue_count_counts_a_past_synced_one_off() {
    let pool = test_pool().await;
    let stale_cutoff = "2026-05-24 09:00:00";

    // Native one-off, same instant — the control: still overdue.
    insert_page(&pool, "native", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "s_native",
        "native",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;

    insert_page(&pool, "synced", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "s_synced",
        "synced",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;
    crate::pool::insert_test_page_sync(&pool, "synced", "active")
        .await
        .unwrap();

    let n = overdue_count(&pool, NOW_TS, stale_cutoff, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 2, "native and synced one-offs both count");
}

/// A recurring synced head is a real missed occurrence, and a detached page is
/// user-owned — both keep task semantics.
#[tokio::test]
async fn overdue_count_counts_synced_recurring_and_detached() {
    let pool = test_pool().await;
    let stale_cutoff = "2026-05-24 09:00:00";

    insert_page(&pool, "series", "not_started", "2026-05-01T00:00:00").await;
    insert_rule(&pool, "series", "2026-05-25T07:00:00").await;
    // A series' live occurrence is the head, not a schedule row.
    set_page_start(&pool, "series", "2026-05-25T07:00:00").await;
    crate::pool::insert_test_page_sync(&pool, "series", "active")
        .await
        .unwrap();

    insert_page(&pool, "detached", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(
        &pool,
        "s_detached",
        "detached",
        "2026-05-25T07:00:00",
        "not_started",
    )
    .await;
    crate::pool::insert_test_page_sync(&pool, "detached", "detached")
        .await
        .unwrap();

    let n = overdue_count(&pool, NOW_TS, stale_cutoff, now_utc())
        .await
        .unwrap();
    assert_eq!(n, 2, "recurring synced head and detached page both count");
}

// Long leads cross an hour and a date boundary: SQLite's `-N minutes` modifier does the date
// arithmetic, and the per-lead dedup key must stay distinct from the short leads on the row.

#[tokio::test]
async fn a_one_day_lead_fires_a_day_before_the_event() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    // 1440 minutes before 2026-05-26T09:00 is 2026-05-25T09:00 — inside the tick.
    insert_schedule(&pool, "s1", "p1", "2026-05-26T09:00:00", "not_started").await;
    insert_reminder(&pool, "p1", 1440).await;

    let due = due_explicit_reminders(&pool, &window()).await.unwrap();
    assert_eq!(due.len(), 1, "a 1-day lead must cross the date boundary");
    assert_eq!(due[0].schedule_id, "s1#1440");
    assert_eq!(due[0].minutes_before, 1440);
}

#[tokio::test]
async fn long_and_short_leads_on_one_page_dedup_independently() {
    // 2h and 10m on the same event: firing the long one must not pin the short
    // one, and the composite key must not collide across the hour boundary.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T11:00:00", "not_started").await;
    insert_reminder(&pool, "p1", 120).await; // fires 09:00
    insert_reminder(&pool, "p1", 10).await; // fires 10:50

    let tick_a = due_explicit_reminders(&pool, &window()).await.unwrap();
    assert_eq!(tick_a.len(), 1);
    assert_eq!(tick_a[0].schedule_id, "s1#120");
    log_reminder_fired(&pool, "p1", &tick_a[0].schedule_id, NOW_TS)
        .await
        .unwrap();

    let tick_b = due_explicit_reminders(&pool, &window_at("2026-05-25T10:50:00"))
        .await
        .unwrap();
    assert_eq!(tick_b.len(), 1, "the 10-minute lead is still owed");
    assert_eq!(tick_b[0].schedule_id, "s1#10");
}

#[tokio::test]
async fn clearing_a_moved_rows_log_re_arms_a_long_lead() {
    // `clear_reminder_log_tx` matches `<id>#%`, which has to keep covering a
    // four-digit lead — otherwise a moved event's day-before reminder stays
    // pinned as fired until the 30-day prune.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-26T09:00:00", "not_started").await;
    insert_reminder(&pool, "p1", 1440).await;
    log_reminder_fired(&pool, "p1", "s1#1440", NOW_TS)
        .await
        .unwrap();

    let mut tx = pool.begin().await.unwrap();
    clear_reminder_log_tx(&mut tx, "s1").await.unwrap();
    tx.commit().await.unwrap();

    assert_eq!(log_count(&pool, "reminder").await, 0);
    assert_eq!(
        due_explicit_reminders(&pool, &window())
            .await
            .unwrap()
            .len(),
        1,
        "the re-armed long lead must be due again"
    );
}

#[tokio::test]
async fn a_synced_one_day_lead_holds_its_instant_across_a_dst_shift() {
    // 2026-03-08 09:00 America/New_York is EDT (UTC−4, the clocks went forward at
    // 02:00 that morning); the day before is still EST (UTC−5). A 1440-minute
    // lead is an absolute 24 hours, so it lands at 08:00 EST on the 7th — one
    // wall-clock hour earlier than the event, which is what "a day before" means
    // for an absolute, synced event. A naive "same time yesterday" would fire an
    // hour late.
    let event = "2026-03-08T09:00:00";
    let fire = synced_fire_instant(event, "America/New_York", 1440).unwrap();
    assert_eq!(
        fire,
        "2026-03-07T13:00:00Z"
            .parse::<chrono::DateTime<chrono::Utc>>()
            .unwrap(),
        "a 1-day lead over a spring-forward is an absolute 24h, not 24 wall-clock hours"
    );

    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-03-01T00:00:00").await;
    insert_schedule_tz(&pool, "s1", "p1", event, "America/New_York").await;
    crate::pool::insert_test_page_sync(&pool, "p1", "active")
        .await
        .unwrap();
    insert_reminder(&pool, "p1", 1440).await;

    let due = due_synced_reminders(&pool, &window_ending(fire), 10)
        .await
        .unwrap();
    assert_eq!(due.len(), 1, "the long-lead synced reminder must be due");
    assert_eq!(due[0].schedule_id, "s1#1440");
}

async fn insert_all_day(pool: &sqlx::SqlitePool, id: &str, page_id: &str, date: &str) {
    insert_schedule(pool, id, page_id, date, "not_started").await;
}

#[tokio::test]
async fn day_before_reminder_fires_at_nine_the_previous_day() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_all_day(&pool, "s1", "p1", "2026-05-26").await;
    insert_reminder(&pool, "p1", DAY_BEFORE_MINUTES).await;

    let due = due_day_before_reminders(&pool, &window()).await.unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1#-2");
    assert_eq!(due[0].page_id, "p1");
    assert_eq!(due[0].scheduled_start, "2026-05-26");
    assert_eq!(due[0].minutes_before, DAY_BEFORE_MINUTES);
}

#[tokio::test]
async fn day_before_reminder_is_silent_outside_its_tick() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    // Two days out: its anchor is 2026-05-26 09:00, a day after this tick.
    insert_all_day(&pool, "s1", "p1", "2026-05-27").await;
    insert_reminder(&pool, "p1", DAY_BEFORE_MINUTES).await;

    assert!(due_day_before_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn day_before_reminder_ignores_timed_rows_and_other_leads() {
    let pool = test_pool().await;
    // A timed event on the 26th with the same sentinel: the anchor arm is for
    // all-day rows only — a timed page's reminder is a lead time.
    insert_page(&pool, "timed", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "st", "timed", "2026-05-26T09:00:00", "not_started").await;
    insert_reminder(&pool, "timed", DAY_BEFORE_MINUTES).await;
    // An all-day event on the 26th with an ordinary lead: no timed arm takes it
    // (they all require a 'T'), and this arm only answers to the sentinel.
    insert_page(&pool, "allday", "not_started", "2026-05-01T00:00:00").await;
    insert_all_day(&pool, "sa", "allday", "2026-05-26").await;
    insert_reminder(&pool, "allday", 10).await;

    assert!(due_day_before_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn day_before_reminder_excludes_done_deleted_and_already_fired() {
    let pool = test_pool().await;
    for id in ["done", "deleted", "fired"] {
        insert_page(&pool, id, "not_started", "2026-05-01T00:00:00").await;
        insert_all_day(&pool, &format!("s_{id}"), id, "2026-05-26").await;
        insert_reminder(&pool, id, DAY_BEFORE_MINUTES).await;
    }
    sqlx::query("UPDATE pages SET status = 'done' WHERE id = 'done'")
        .execute(&pool)
        .await
        .unwrap();
    soft_delete_page(&pool, "deleted").await;
    log_reminder_fired(&pool, "fired", "s_fired#-2", NOW_TS)
        .await
        .unwrap();

    assert!(due_day_before_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn day_before_reminder_holds_its_anchor_across_a_dst_shift() {
    // 2026-03-08 is a US spring-forward day (02:00 → 03:00 EST→EDT). The anchor
    // is a wall-clock 09:00 on the day before the event, so the shift must not
    // move it: it is a date-derived anchor, not an instant offset.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-03-01T00:00:00").await;
    insert_all_day(&pool, "s1", "p1", "2026-03-09").await;
    insert_reminder(&pool, "p1", DAY_BEFORE_MINUTES).await;

    let due = due_day_before_reminders(&pool, &window_at("2026-03-08T09:00:00"))
        .await
        .unwrap();
    assert_eq!(due.len(), 1, "the anchor stays at 09:00 wall-clock on D-1");

    // The same tick a day later finds nothing, so the assertion above is about the anchor and not a wide window.
    assert!(
        due_day_before_reminders(&pool, &window_at("2026-03-09T09:00:00"))
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn day_before_reminder_covers_a_synced_all_day_event() {
    // Every absolute arm excludes all-day rows outright, so if this arm excluded
    // synced rows too a synced all-day event would have no arm at all.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(&pool, "s1", "p1", "2026-05-26", "America/New_York").await;
    crate::pool::insert_test_page_sync(&pool, "p1", "active")
        .await
        .unwrap();
    insert_reminder(&pool, "p1", DAY_BEFORE_MINUTES).await;

    let due = due_day_before_reminders(&pool, &window()).await.unwrap();
    assert_eq!(due.len(), 1);
    assert_eq!(due[0].schedule_id, "s1#-2");
}

#[tokio::test]
async fn the_day_before_sentinel_never_reads_as_a_lead_time() {
    // Every lead-time arm filters `minutes_before >= 0`, which must cover this sentinel as it does -1.
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-25T09:02:00", "not_started").await;
    insert_reminder(&pool, "p1", DAY_BEFORE_MINUTES).await;

    assert!(due_explicit_reminders(&pool, &window())
        .await
        .unwrap()
        .is_empty());
    assert!(
        due_default_reminders(&pool, 10, &window())
            .await
            .unwrap()
            .is_empty(),
        "a page with any reminder row is off the default path"
    );
}

#[tokio::test]
async fn a_reminder_not_shown_is_logged_without_pinning_the_dedup() {
    for (reason, log_type) in [
        (NotShown::QuietHours, "suppressed"),
        (NotShown::NotificationsOff, "refused"),
    ] {
        let pool = test_pool().await;
        insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
        insert_schedule(&pool, "s1", "p1", "2026-05-25T09:10:00", "not_started").await;
        insert_reminder(&pool, "p1", 10).await;

        log_reminder_not_shown(&pool, "p1", "s1#10", NOW_TS, reason)
            .await
            .unwrap();

        assert_eq!(log_count(&pool, log_type).await, 1);
        assert_eq!(log_count(&pool, "reminder").await, 0);
        assert_eq!(
            due_explicit_reminders(&pool, &window())
                .await
                .unwrap()
                .len(),
            1,
            "{reason:?} must not act as a dedup anchor"
        );
    }
}

// qa: NOTIF-08:4
#[tokio::test]
async fn history_lists_every_kind_newest_first_with_the_page_title() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    sqlx::query("UPDATE pages SET title = 'Standup' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();

    log_reminder_fired(&pool, "p1", "s1#10", "2026-05-25 08:50:00")
        .await
        .unwrap();
    log_reminder_not_shown(
        &pool,
        "p1",
        "s2#10",
        "2026-05-25 09:10:00",
        NotShown::QuietHours,
    )
    .await
    .unwrap();
    log_daily_summary(&pool, "2026-05-25 07:00:00")
        .await
        .unwrap();

    let history = list_notification_history(&pool, 50).await.unwrap();
    assert_eq!(
        history.iter().map(|h| h.kind.as_str()).collect::<Vec<_>>(),
        ["suppressed", "reminder", "overdue"],
        "newest first, across every type"
    );
    assert_eq!(history[0].page_title.as_deref(), Some("Standup"));
    assert_eq!(history[0].schedule_id.as_deref(), Some("s2#10"));
    assert_eq!(history[2].page_id, None);
    assert_eq!(history[2].page_title, None);
}

#[tokio::test]
async fn history_honours_its_limit_and_survives_a_missing_page() {
    let pool = test_pool().await;
    // A reminder logged just after its page was purged names a page that's gone.
    log_reminder_fired(&pool, "gone", "s1#10", "2026-05-25 08:50:00")
        .await
        .unwrap();
    log_reminder_fired(&pool, "gone", "s2#10", "2026-05-25 08:51:00")
        .await
        .unwrap();

    let history = list_notification_history(&pool, 1).await.unwrap();
    assert_eq!(history.len(), 1, "the limit is applied");
    assert_eq!(history[0].schedule_id.as_deref(), Some("s2#10"));
    assert_eq!(
        history[0].page_title, None,
        "the outer join yields no title"
    );
}

async fn log_rows_naming(pool: &sqlx::SqlitePool, page_id: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM notification_log WHERE page_id = ?")
        .bind(page_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn seed_page_with_history(pool: &sqlx::SqlitePool, page_id: &str) {
    insert_page(pool, page_id, "not_started", "2026-05-01T00:00:00").await;
    let schedule_id = format!("{page_id}-s");
    insert_schedule(
        pool,
        &schedule_id,
        page_id,
        "2026-05-25T09:00:00",
        "not_started",
    )
    .await;
    insert_reminder(pool, page_id, 10).await;
    log_reminder_fired(
        pool,
        page_id,
        &format!("{schedule_id}#10"),
        "2026-05-25 08:50:00",
    )
    .await
    .unwrap();
    log_reminder_not_shown(
        pool,
        page_id,
        &format!("{schedule_id}#10"),
        "2026-05-25 08:51:00",
        NotShown::QuietHours,
    )
    .await
    .unwrap();
}

// qa: TRASH-10
#[tokio::test]
async fn deleting_a_page_for_good_removes_it_from_recent_notifications() {
    let pool = test_pool().await;
    seed_page_with_history(&pool, "gone").await;
    seed_page_with_history(&pool, "trashed").await;

    crate::pages::hard_delete_page_impl(&pool, "gone")
        .await
        .unwrap();
    soft_delete_page(&pool, "trashed").await;

    let history = list_notification_history(&pool, 50).await.unwrap();
    assert_eq!(
        history
            .iter()
            .map(|h| h.page_id.as_deref())
            .collect::<Vec<_>>(),
        [Some("trashed"), Some("trashed")]
    );
}

#[tokio::test]
async fn a_raw_delete_removes_notifications_too() {
    let pool = test_pool().await;
    seed_page_with_history(&pool, "mirror").await;

    sqlx::query("DELETE FROM pages WHERE id = 'mirror'")
        .execute(&pool)
        .await
        .unwrap();

    assert_eq!(log_rows_naming(&pool, "mirror").await, 0);
}

async fn action_of(pool: &sqlx::SqlitePool, id: &str) -> Option<String> {
    sqlx::query_scalar::<_, Option<String>>("SELECT action FROM notification_log WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn clicking_a_reminder_records_opened_and_names_its_page() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    let id = log_reminder_fired(&pool, "p1", "s1#10", NOW_TS)
        .await
        .unwrap();

    assert_eq!(
        mark_notification_opened(&pool, &id)
            .await
            .unwrap()
            .as_deref(),
        Some("p1")
    );
    assert_eq!(action_of(&pool, &id).await.as_deref(), Some("opened"));
}

#[tokio::test]
async fn clicking_the_daily_summary_records_opened_but_names_no_page() {
    let pool = test_pool().await;
    let id = log_daily_summary(&pool, NOW_TS).await.unwrap();

    assert_eq!(mark_notification_opened(&pool, &id).await.unwrap(), None);
    assert_eq!(action_of(&pool, &id).await.as_deref(), Some("opened"));
}

#[tokio::test]
async fn a_second_click_neither_errors_nor_rewrites_the_action() {
    let pool = test_pool().await;
    insert_page(&pool, "p1", "not_started", "2026-05-01T00:00:00").await;
    let id = log_reminder_fired(&pool, "p1", "s1#10", NOW_TS)
        .await
        .unwrap();
    sqlx::query("UPDATE notification_log SET action = 'done' WHERE id = ?")
        .bind(&id)
        .execute(&pool)
        .await
        .unwrap();

    // The page still routes, but a recorded outcome is not overwritten by a click.
    assert_eq!(
        mark_notification_opened(&pool, &id)
            .await
            .unwrap()
            .as_deref(),
        Some("p1")
    );
    assert_eq!(action_of(&pool, &id).await.as_deref(), Some("done"));
}

#[tokio::test]
async fn clicking_a_pruned_notification_is_a_no_op() {
    // A banner can outlive its log row (the 30-day prune, or a re-import). The
    // click must not fail — it just has nothing to open.
    let pool = test_pool().await;
    assert_eq!(
        mark_notification_opened(&pool, "not-a-row").await.unwrap(),
        None
    );
}

/// A synced event happens at one instant, and the summary counts it on the day that
/// instant falls on for the person reading it, as Today lists it. The device zone is UTC
/// under `cfg(test)`.
// qa: SYNC-27:3
#[tokio::test]
async fn today_count_reads_a_zoned_synced_start_on_the_viewers_day() {
    // 06:00 in Tokyo is 21:00 the day before in UTC.
    let tokyo = test_pool().await;
    insert_page(&tokyo, "tokyo", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(
        &tokyo,
        "s_tokyo",
        "tokyo",
        "2026-08-08T06:00:00",
        "Asia/Tokyo",
    )
    .await;
    assert_eq!(
        today_scheduled_count(&tokyo, "2026-08-07").await.unwrap(),
        1
    );
    assert_eq!(
        today_scheduled_count(&tokyo, "2026-08-08").await.unwrap(),
        0
    );

    // 20:00 in Los Angeles is 03:00 the next day in UTC.
    let la = test_pool().await;
    insert_page(&la, "la", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(
        &la,
        "s_la",
        "la",
        "2026-08-07T20:00:00",
        "America/Los_Angeles",
    )
    .await;
    assert_eq!(today_scheduled_count(&la, "2026-08-07").await.unwrap(), 0);
    assert_eq!(today_scheduled_count(&la, "2026-08-08").await.unwrap(), 1);
}

/// Overdue is judged by when a synced event happens, not by its source zone's clock.
// qa: SYNC-27:3
#[tokio::test]
async fn overdue_count_judges_a_zoned_synced_start_by_its_instant() {
    // 17:30 in Tokyo is 08:30 UTC: over by the 09:00 UTC tick, though its clock reads later.
    let over = test_pool().await;
    insert_page(&over, "tokyo", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(
        &over,
        "s_tokyo",
        "tokyo",
        "2026-05-25T17:30:00",
        "Asia/Tokyo",
    )
    .await;
    assert_eq!(
        overdue_count(&over, NOW_TS, STALE_CUTOFF, now_utc())
            .await
            .unwrap(),
        1
    );

    // 08:00 in Los Angeles is 15:00 UTC: still ahead, though its clock reads earlier.
    let ahead = test_pool().await;
    insert_page(&ahead, "la", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule_tz(
        &ahead,
        "s_la",
        "la",
        "2026-05-25T08:00:00",
        "America/Los_Angeles",
    )
    .await;
    assert_eq!(
        overdue_count(&ahead, NOW_TS, STALE_CUTOFF, now_utc())
            .await
            .unwrap(),
        0
    );
}

async fn fired_for(pool: &sqlx::SqlitePool, page_id: &str, schedule_id: &str) -> String {
    log_reminder_fired(pool, page_id, schedule_id, NOW_TS)
        .await
        .unwrap()
}

async fn withdrawn(pool: &sqlx::SqlitePool, delivered: &[&String]) -> Vec<String> {
    let delivered: Vec<String> = delivered.iter().map(|id| id.to_string()).collect();
    let mut ids = withdrawn_notification_ids(pool, &delivered).await.unwrap();
    ids.sort();
    ids
}

#[tokio::test]
async fn a_reminder_for_an_open_page_and_the_daily_summary_stay_delivered() {
    let pool = test_pool().await;
    insert_page(&pool, "open", "not_started", "2026-05-01T00:00:00").await;
    let reminder = fired_for(&pool, "open", "s1#10").await;
    let summary = log_daily_summary(&pool, NOW_TS).await.unwrap();

    assert!(withdrawn(&pool, &[&reminder, &summary]).await.is_empty());
}

#[tokio::test]
async fn reminders_for_a_done_trashed_or_deleted_page_are_withdrawn() {
    let pool = test_pool().await;
    insert_page(&pool, "done", "done", "2026-05-01T00:00:00").await;
    insert_page(&pool, "trashed", "not_started", "2026-05-01T00:00:00").await;
    insert_page(&pool, "gone", "not_started", "2026-05-01T00:00:00").await;
    let done = fired_for(&pool, "done", "s1").await;
    let trashed = fired_for(&pool, "trashed", "s2").await;
    let gone = fired_for(&pool, "gone", "s3").await;
    soft_delete_page(&pool, "trashed").await;
    crate::pages::hard_delete_page_impl(&pool, "gone")
        .await
        .unwrap();

    let mut expected = vec![done.clone(), trashed.clone(), gone.clone()];
    expected.sort();
    assert_eq!(withdrawn(&pool, &[&done, &trashed, &gone]).await, expected);
}

#[tokio::test]
async fn a_reminder_for_a_rescheduled_page_is_withdrawn() {
    let pool = test_pool().await;
    insert_page(&pool, "moved", "not_started", "2026-05-01T00:00:00").await;
    insert_schedule(&pool, "s1", "moved", "2026-05-25T09:00:00", "not_started").await;
    let reminder = fired_for(&pool, "moved", "s1#10").await;

    let mut conn = pool.acquire().await.unwrap();
    clear_reminder_log_tx(&mut conn, "s1").await.unwrap();
    drop(conn);

    assert_eq!(withdrawn(&pool, &[&reminder]).await, [reminder]);
}

#[tokio::test]
async fn only_the_ticked_or_skipped_occurrences_reminder_is_withdrawn() {
    let pool = test_pool().await;
    insert_page(&pool, "series", "not_started", "2026-05-01T00:00:00").await;
    let ticked = fired_for(&pool, "series", "series@2026-05-25T09:00:00#10").await;
    let skipped = fired_for(&pool, "series", "series@2026-05-26T09:00:00#10").await;
    let next = fired_for(&pool, "series", "series@2026-05-27T09:00:00#10").await;
    set_completed(&pool, "series", "2026-05-25").await;
    set_skipped(&pool, "series", "2026-05-26").await;

    let mut expected = vec![ticked.clone(), skipped.clone()];
    expected.sort();
    assert_eq!(
        withdrawn(&pool, &[&ticked, &skipped, &next]).await,
        expected
    );
}
