use pikos_replica::Entity;

use super::manifest::entity;
use super::{
    account_user, clear_lapsed_seed_dates, forget, held_for, hold, holds_only_seed, meta,
    record_seed, set_account_user, set_paused, start, Uncaptured,
};
use crate::{insert_test_folder, insert_test_page, insert_test_page_sync, test_pool, TestPage};

async fn seeded_workspace() -> sqlx::SqlitePool {
    let pool = test_pool().await;
    insert_test_folder(&pool, "start", "Start here")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("start"),
            ..TestPage::new("welcome", "Welcome to Pikos")
        },
    )
    .await
    .unwrap();
    record_seed(&pool).await.unwrap();
    pool
}

#[tokio::test]
async fn a_workspace_with_only_its_first_run_pages_holds_only_the_seed() {
    let pool = seeded_workspace().await;

    sqlx::query("UPDATE pages SET last_opened_at = 'now' WHERE id = 'welcome'")
        .execute(&pool)
        .await
        .unwrap();

    assert!(
        holds_only_seed(&pool).await.unwrap(),
        "opening a page isn't using it"
    );
}

#[tokio::test]
async fn editing_a_first_run_page_or_adding_one_is_work_to_keep() {
    let edited = seeded_workspace().await;
    let added = seeded_workspace().await;

    sqlx::query("UPDATE pages SET title = 'My page' WHERE id = 'welcome'")
        .execute(&edited)
        .await
        .unwrap();
    insert_test_page(&added, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();

    assert!(!holds_only_seed(&edited).await.unwrap());
    assert!(!holds_only_seed(&added).await.unwrap());
}

#[tokio::test]
async fn a_connected_calendar_is_not_work_to_keep() {
    let pool = seeded_workspace().await;

    insert_test_page(&pool, TestPage::new("event", "Dentist"))
        .await
        .unwrap();
    insert_test_page_sync(&pool, "event", "active")
        .await
        .unwrap();

    assert!(holds_only_seed(&pool).await.unwrap());
}

#[tokio::test]
async fn a_workspace_never_seeded_holds_only_the_seed_while_empty() {
    let pool = test_pool().await;

    assert!(holds_only_seed(&pool).await.unwrap());
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    assert!(!holds_only_seed(&pool).await.unwrap());
}

async fn pending(pool: &sqlx::SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM replica_ops")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_workspace_has_an_id_from_its_creation_and_no_device_until_sync_starts() {
    let pool = test_pool().await;

    let before = meta(&pool).await.unwrap();

    assert_eq!(before.workspace_id.len(), 36);
    assert_eq!(before.workspace_id.as_bytes()[14], b'4', "a version 4 UUID");
    assert_eq!(before.device_id, None);
    assert!(!before.started);
    assert_eq!(before.base_clock, None);
}

#[tokio::test]
async fn starting_mints_a_device_and_a_base_clock_once() {
    let pool = test_pool().await;

    let first = start(&pool).await.unwrap();
    let again = start(&pool).await.unwrap();

    assert!(first.started);
    assert!(first.device_id.is_some());
    assert_eq!(first.base_clock, Some(first.hlc));
    assert_eq!(again, first, "starting twice changes nothing");
}

#[tokio::test]
async fn nothing_is_captured_before_sync_first_starts() {
    let pool = test_pool().await;

    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();

    assert_eq!(pending(&pool).await, 0);
}

#[tokio::test]
async fn a_paused_device_keeps_capturing() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    set_paused(&pool, true).await.unwrap();

    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();

    assert!(meta(&pool).await.unwrap().paused);
    assert!(pending(&pool).await > 0);
}

#[tokio::test]
async fn a_hold_outlasts_turning_sync_off_and_on_until_sync_is_forgotten() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    hold(&pool, "zoneDeleted").await.unwrap();

    set_paused(&pool, true).await.unwrap();
    start(&pool).await.unwrap();
    set_paused(&pool, false).await.unwrap();
    let kept = held_for(&pool).await.unwrap();
    forget(&pool).await.unwrap();

    assert_eq!(kept.as_deref(), Some("zoneDeleted"));
    assert_eq!(held_for(&pool).await.unwrap(), None);
}

#[tokio::test]
async fn forgetting_drops_the_clocks_and_stops_capture_but_keeps_the_clock_moving_forward() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    set_account_user(&pool, "_alex").await.unwrap();
    let before = meta(&pool).await.unwrap();

    forget(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p2", "Laundry"))
        .await
        .unwrap();

    let after = meta(&pool).await.unwrap();
    let clocks: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM replica_clocks")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pending(&pool).await, 0);
    assert_eq!(clocks, 0);
    assert!(!after.started);
    assert_eq!(after.device_id, None);
    assert_eq!(
        account_user(&pool).await.unwrap(),
        None,
        "the next join may be any account"
    );
    assert_eq!(after.workspace_id, before.workspace_id);
    assert_eq!(after.hlc, before.hlc);

    let rejoined = start(&pool).await.unwrap();
    assert_ne!(
        rejoined.device_id, before.device_id,
        "it rejoins as a new device"
    );
    assert!(rejoined.hlc > before.hlc);
}

// qa: CLOUD-109
#[tokio::test]
async fn resetting_a_workspace_forgets_sync_rather_than_sending_its_deletes() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();

    crate::export::reset_workspace(&pool).await.unwrap();

    assert_eq!(pending(&pool).await, 0);
    assert!(!meta(&pool).await.unwrap().started);
}

#[tokio::test]
async fn resetting_a_workspace_empties_tag_names_and_held_records_no_cascade_reaches() {
    let pool = test_pool().await;
    sqlx::query("INSERT INTO tags (name) VALUES ('kilimanjaro-visa')")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO replica_pen (name, record, since, reason) VALUES ('page:held', '{}', '0', 'unknown_parent')",
    )
    .execute(&pool)
    .await
    .unwrap();

    crate::export::reset_workspace(&pool).await.unwrap();

    for table in ["tags", "replica_pen"] {
        let left: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}"))) // sql-ok: table is a literal from the list above
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(left, 0, "{table} kept rows after a reset");
    }
}

#[tokio::test]
async fn an_uncaptured_transaction_writes_without_capture_and_leaves_no_marker() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();

    let mut tx = Uncaptured::begin(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO pages (id, title, created_at, updated_at) VALUES ('p1', 'From afar', 'x', 'x')",
    )
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let markers: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM replica_applying")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pending(&pool).await, 0);
    assert_eq!(markers, 0);

    sqlx::query("UPDATE pages SET title = 'Edited here' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        pending(&pool).await,
        1,
        "the next local write is captured again"
    );
}

#[tokio::test]
async fn an_uncaptured_transaction_dropped_unfinished_takes_its_marker_with_it() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();

    {
        let mut tx = Uncaptured::begin(&pool).await.unwrap();
        sqlx::query(
            "INSERT INTO pages (id, title, created_at, updated_at) VALUES ('p1', 'x', 'x', 'x')",
        )
        .execute(tx.conn())
        .await
        .unwrap();
    }
    insert_test_page(&pool, TestPage::new("p2", "Laundry"))
        .await
        .unwrap();

    let pages: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pages WHERE id = 'p1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(pages, 0);
    assert!(pending(&pool).await > 0);
}

#[tokio::test]
async fn the_transport_state_round_trips_without_counting_as_a_fetch() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();

    super::set_engine_state(&pool, b"engine bytes")
        .await
        .unwrap();

    assert_eq!(
        super::engine_state(&pool).await.unwrap().as_deref(),
        Some(&b"engine bytes"[..])
    );
    let fetched: Option<String> =
        sqlx::query_scalar("SELECT last_fetch_at FROM replica_meta WHERE id = 1")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        fetched, None,
        "the state is saved after every edit, online or not"
    );
}

#[tokio::test]
async fn a_device_fetching_from_a_zone_quiet_past_the_window_does_not_read_as_away() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    super::set_engine_state(&pool, b"engine bytes")
        .await
        .unwrap();
    let state_saved_long_ago = (chrono::Utc::now()
        - chrono::Duration::days(super::RETENTION_DAYS + 10))
    .format("%Y-%m-%dT%H:%M:%S%.3fZ")
    .to_string();
    sqlx::query("UPDATE replica_meta SET last_fetch_at = ? WHERE id = 1")
        .bind(&state_saved_long_ago)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM replica_ops")
        .execute(&pool)
        .await
        .unwrap();

    super::fetch_finished(&pool).await.unwrap();
    let zone = pikos_replica::zone::zone_name(&meta(&pool).await.unwrap().workspace_id);
    super::join(&pool, &[zone]).await.unwrap();

    assert_eq!(pending(&pool).await, 0, "nothing is sent again");
    assert_eq!(
        super::engine_state(&pool).await.unwrap().as_deref(),
        Some(&b"engine bytes"[..])
    );
}

#[tokio::test]
async fn the_device_that_started_sync_keeps_its_id() {
    let pool = test_pool().await;
    let id = start(&pool).await.unwrap().device_id.unwrap();
    super::set_engine_state(&pool, b"state").await.unwrap();

    let claimed = super::claim_device(&pool, Some(&id)).await.unwrap();

    assert_eq!(claimed.as_deref(), Some(id.as_str()));
    assert!(super::engine_state(&pool).await.unwrap().is_some());
}

#[tokio::test]
async fn a_copied_workspace_runs_as_a_new_device_and_keeps_its_clocks() {
    let pool = test_pool().await;
    let id = start(&pool).await.unwrap().device_id.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    super::set_engine_state(&pool, b"state").await.unwrap();
    let before = meta(&pool).await.unwrap();

    let elsewhere = super::claim_device(&pool, Some("another-device"))
        .await
        .unwrap();
    let nothing_outside = super::claim_device(&pool, None).await.unwrap();

    assert_ne!(elsewhere.as_deref(), Some(id.as_str()));
    assert_ne!(
        nothing_outside, elsewhere,
        "nothing kept outside reads as a copy too"
    );
    assert_eq!(super::engine_state(&pool).await.unwrap(), None);
    let after = meta(&pool).await.unwrap();
    assert_eq!(after.hlc, before.hlc);
    assert!(
        pending(&pool).await > 0,
        "what was waiting to send still is"
    );
}

#[tokio::test]
async fn a_device_that_never_started_has_nothing_to_claim() {
    let pool = test_pool().await;

    assert_eq!(super::claim_device(&pool, None).await.unwrap(), None);
}

#[tokio::test]
async fn tombstones_and_holds_past_retention_are_forgotten_and_newer_ones_kept() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    let old = pikos_replica::Hlc::new(1_000, 0).to_string();
    let recent = meta(&pool).await.unwrap().hlc.to_string();
    for (key, tomb) in [("gone-long-ago", &old), ("gone-recently", &recent)] {
        sqlx::query(
            "INSERT INTO replica_clocks (entity, key, clocks, tomb) VALUES ('page', ?, ?, ?)",
        )
        .bind(key)
        .bind(tomb.repeat(11))
        .bind(tomb)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query("UPDATE replica_clocks SET tomb_at = 1000 WHERE key = 'gone-long-ago'")
        .execute(&pool)
        .await
        .unwrap();
    for (name, since) in [("remind:old", &old), ("remind:recent", &recent)] {
        sqlx::query(
            "INSERT INTO replica_pen (name, record, since, reason) VALUES (?, '{}', ?, 'deleted_parent')",
        )
        .bind(name)
        .bind(since)
        .execute(&pool)
        .await
        .unwrap();
    }

    let forgotten = super::expire(&pool).await.unwrap();

    let clocks: Vec<String> = sqlx::query_scalar("SELECT key FROM replica_clocks ORDER BY key")
        .fetch_all(&pool)
        .await
        .unwrap();
    let held: Vec<String> = sqlx::query_scalar("SELECT name FROM replica_pen ORDER BY name")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(clocks, vec!["gone-recently"]);
    assert_eq!(held, vec!["remind:recent"]);
    assert_eq!(
        forgotten,
        vec![pikos_replica::RecordName::live(
            pikos_replica::Entity::Page,
            "gone-long-ago"
        )],
        "the transport deletes the forgotten tombstone from its store too"
    );
}

#[tokio::test]
async fn a_page_trashed_long_ago_and_emptied_today_keeps_its_tombstone_for_the_whole_window() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Old notes"))
        .await
        .unwrap();
    crate::soft_delete_page_impl(&pool, "p1").await.unwrap();
    let trashed_long_ago = pikos_replica::Hlc::new(1_000, 0).to_string();
    sqlx::query("UPDATE replica_clocks SET clocks = ? WHERE entity = 'page' AND key = 'p1'")
        .bind(trashed_long_ago.repeat(entity(Entity::Page).unwrap().fields.len() + 1))
        .execute(&pool)
        .await
        .unwrap();

    crate::hard_delete_page_impl(&pool, "p1").await.unwrap();
    let forgotten = super::expire(&pool).await.unwrap();

    let tomb: Option<String> =
        sqlx::query_scalar("SELECT tomb FROM replica_clocks WHERE entity = 'page' AND key = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        tomb.as_deref(),
        Some(trashed_long_ago.as_str()),
        "the purge takes the trashing's clock, so a restore made since still wins"
    );
    assert!(
        forgotten.is_empty(),
        "an offline device has the whole window to hear of the purge"
    );
}

#[tokio::test]
async fn a_tombstone_from_another_device_is_kept_for_the_window_from_when_it_landed() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    let written_long_ago = pikos_replica::Hlc::new(1_000, 0).to_string();
    sqlx::query("INSERT INTO replica_applying (id) VALUES (1)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO replica_clocks (entity, key, clocks, tomb) VALUES ('page', 'p1', ?, ?)",
    )
    .bind(written_long_ago.repeat(entity(Entity::Page).unwrap().fields.len() + 1))
    .bind(&written_long_ago)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("DELETE FROM replica_applying")
        .execute(&pool)
        .await
        .unwrap();

    assert!(super::expire(&pool).await.unwrap().is_empty());
}

#[tokio::test]
async fn starting_queues_the_workspace_already_there_for_its_first_upload() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("event", "Dentist"))
        .await
        .unwrap();
    insert_test_page_sync(&pool, "event", "active")
        .await
        .unwrap();

    start(&pool).await.unwrap();

    let queued: Vec<String> =
        sqlx::query_scalar("SELECT entity || ':' || key FROM replica_ops ORDER BY entity, key")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(
        queued,
        vec!["body:p1", "page:p1"],
        "the calendar's page stays local"
    );
}

#[tokio::test]
async fn the_summary_counts_what_waits_to_send_and_what_waits_to_apply() {
    let pool = test_pool().await;
    start(&pool).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO replica_pen (name, record, since, reason) VALUES ('page:x', '{}', '0', 'newer_format')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let summary = super::summary(&pool).await.unwrap();

    assert!(summary.started);
    assert!(summary.pending > 0);
    assert_eq!(summary.held, 1);
    assert!(summary.needs_update);
}

#[tokio::test]
async fn starting_gives_a_page_timed_only_in_its_cache_a_schedule_row_to_sync() {
    let pool = test_pool().await;
    let page = crate::create_page_impl(
        &pool,
        crate::NewPage {
            scheduled_start: Some("2030-01-01T09:00:00".into()),
            scheduled_end: Some("2030-01-01T09:30:00".into()),
            ..crate::pages::pages_tests::new_page("Standup, done")
        },
    )
    .await
    .unwrap();

    start(&pool).await.unwrap();

    let rows: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT scheduled_start, scheduled_end FROM page_schedules WHERE page_id = ?",
    )
    .bind(&page.id)
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(
        rows,
        vec![(
            "2030-01-01T09:00:00".into(),
            Some("2030-01-01T09:30:00".into())
        )]
    );
}

/// The first-run page, planted `days` from today at 9am.
async fn seeded_with_a_date(days: i64) -> sqlx::SqlitePool {
    let pool = seeded_workspace().await;
    crate::create_page_schedule_impl(
        &pool,
        crate::NewPageSchedule {
            page_id: "welcome".into(),
            scheduled_start: format!("{}T09:00:00", day(days)),
            scheduled_end: Some(format!("{}T09:30:00", day(days))),
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    record_seed(&pool).await.unwrap();
    pool
}

fn day(from_today: i64) -> String {
    let (_, now) = crate::now_local_parts();
    (now.date() + chrono::Duration::days(from_today)).to_string()
}

async fn welcome_start(pool: &sqlx::SqlitePool) -> Option<String> {
    sqlx::query_scalar("SELECT scheduled_start FROM pages WHERE id = 'welcome'")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_first_run_page_left_alone_loses_its_date_once_its_day_has_passed() {
    let pool = seeded_with_a_date(-1).await;

    clear_lapsed_seed_dates(&pool).await.unwrap();

    assert_eq!(welcome_start(&pool).await, None);
    assert!(
        holds_only_seed(&pool).await.unwrap(),
        "clearing its date isn't the person using the workspace"
    );
}

#[tokio::test]
async fn a_first_run_page_keeps_its_date_through_its_own_day() {
    let pool = seeded_with_a_date(0).await;

    clear_lapsed_seed_dates(&pool).await.unwrap();

    assert_eq!(
        welcome_start(&pool).await,
        Some(format!("{}T09:00:00", day(0)))
    );
}

#[tokio::test]
async fn a_first_run_page_written_in_still_loses_its_planted_date() {
    let pool = seeded_with_a_date(-1).await;
    sqlx::query("UPDATE pages SET title = 'My page' WHERE id = 'welcome'")
        .execute(&pool)
        .await
        .unwrap();

    clear_lapsed_seed_dates(&pool).await.unwrap();

    assert_eq!(welcome_start(&pool).await, None);
    assert!(!holds_only_seed(&pool).await.unwrap());
}

#[tokio::test]
async fn a_first_run_page_the_person_moved_keeps_the_day_they_chose() {
    let pool = seeded_with_a_date(1).await;
    let planted = crate::list_page_schedules_impl(&pool, "welcome")
        .await
        .unwrap();
    crate::update_page_schedule_impl(
        &pool,
        planted[0].id.clone(),
        crate::PageScheduleUpdate {
            scheduled_start: Some(format!("{}T09:00:00", day(-1))),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    clear_lapsed_seed_dates(&pool).await.unwrap();

    assert_eq!(
        welcome_start(&pool).await,
        Some(format!("{}T09:00:00", day(-1)))
    );
}

#[tokio::test]
async fn a_ticked_first_run_page_keeps_the_day_it_was_on() {
    let pool = seeded_with_a_date(-1).await;
    sqlx::query("UPDATE pages SET status = 'done' WHERE id = 'welcome'")
        .execute(&pool)
        .await
        .unwrap();

    clear_lapsed_seed_dates(&pool).await.unwrap();

    assert!(welcome_start(&pool).await.is_some());
}
