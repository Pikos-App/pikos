use super::export::*;
use super::maintenance::*;
use super::seed::*;
use super::stats::*;
use crate::db::DbState;
use pikos_db::{
    create_focus_session, create_folder_impl, create_page_impl, insert_test_folder,
    insert_test_page, list_folders_impl, list_pages_impl, now_iso, now_local_iso, test_pool,
    today_local, NewFolder, NewPage, TestPage,
};
use sqlx::SqlitePool;
use std::collections::HashMap;

// `insert_test_page` always writes content='{}', priority=0, no completed_at /
// parent_id. These helpers reach the columns the dev queries actually read.

async fn insert_rich_page(
    pool: &SqlitePool,
    id: &str,
    title: &str,
    content: &str,
    content_text: &str,
    priority: i64,
    tags_json: &str,
) {
    let now = now_iso();
    sqlx::query(
        "INSERT INTO pages
         (id, title, content_text, status, priority, tags, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, 'not_started', ?, ?, 0, ?, ?)",
    )
    .bind(id)
    .bind(title)
    .bind(content_text)
    .bind(priority)
    .bind(tags_json)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await
    .unwrap();
    pikos_db::page_chunks::write_body(pool, id, content)
        .await
        .unwrap();
}

fn bare_page(title: &str) -> NewPage {
    NewPage {
        id: None,
        folder_id: None,
        title: title.to_string(),
        subtitle: None,
        content: "{}".to_string(),
        status: "not_started".to_string(),
        priority: 0,
        tags: vec![],
        scheduled_start: None,
        scheduled_end: None,
        completed_at: None,
        parent_id: None,
        last_opened_at: None,
        created_at: None,
        updated_at: None,
        import_path: None,
    }
}

async fn set_status(pool: &SqlitePool, id: &str, status: &str) {
    sqlx::query("UPDATE pages SET status = ? WHERE id = ?")
        .bind(status)
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_completed(pool: &SqlitePool, id: &str, completed_at: &str) {
    sqlx::query("UPDATE pages SET status = 'done', completed_at = ? WHERE id = ?")
        .bind(completed_at)
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
}

async fn soft_delete(pool: &SqlitePool, id: &str) {
    sqlx::query("UPDATE pages SET deleted_at = ? WHERE id = ?")
        .bind(now_iso())
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
}

async fn set_parent(pool: &SqlitePool, child: &str, parent: &str) {
    sqlx::query("UPDATE pages SET parent_id = ? WHERE id = ?")
        .bind(parent)
        .bind(child)
        .execute(pool)
        .await
        .unwrap();
}

/// Writes the denorm alongside the row, as `refresh_schedule_denorm` does. A schedule row
/// whose page carries no `scheduled_start` is a state no writer produces, and reading the
/// stats against one measured the fixture rather than the app.
async fn insert_schedule(pool: &SqlitePool, id: &str, page_id: &str, start: &str) {
    sqlx::query(
        "INSERT INTO page_schedules (id, page_id, scheduled_start, created_at) VALUES (?, ?, ?, ?)",
    )
    .bind(id)
    .bind(page_id)
    .bind(start)
    .bind(now_iso())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("UPDATE pages SET scheduled_start = ? WHERE id = ?")
        .bind(start)
        .bind(page_id)
        .execute(pool)
        .await
        .unwrap();
}

async fn insert_rule(pool: &SqlitePool, id: &str, page_id: &str) {
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, scheduled_start, timezone, created_at)
         VALUES (?, ?, 'FREQ=DAILY', '2026-05-22T09:00:00', 'America/New_York', ?)",
    )
    .bind(id)
    .bind(page_id)
    .bind(now_iso())
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_focus_session(pool: &SqlitePool, id: &str, page_id: &str, duration_s: i64) {
    sqlx::query(
        "INSERT INTO focus_sessions (id, page_id, started_at, ended_at, duration_s)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(page_id)
    .bind(now_local_iso())
    .bind(now_local_iso())
    .bind(duration_s)
    .execute(pool)
    .await
    .unwrap();
}

const SUNDAY: i64 = 0;
const MONDAY: i64 = 1;

/// Every other stats test inserts rows by hand, which measures the query and not the path a
/// session takes; the "Focus time" card once read zero because the writer never reached it.
#[tokio::test]
async fn usage_stats_count_sessions_written_by_the_focus_writer() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Deep work"))
        .await
        .unwrap();

    create_focus_session(
        &pool,
        "p1",
        "2026-06-01T09:00:00",
        "2026-06-01T09:25:00",
        1500,
    )
    .await
    .unwrap();
    create_focus_session(
        &pool,
        "p1",
        "2026-06-01T14:00:00",
        "2026-06-01T14:15:00",
        900,
    )
    .await
    .unwrap();

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();
    assert_eq!(s.total_focus_sessions, 2);
    assert_eq!(s.total_focus_minutes, 40); // (1500 + 900) / 60
    assert!(s.has_focus_sessions);
}

/// A status that won't read fails the panel rather than showing as a nameless bar.
#[tokio::test]
async fn usage_stats_fail_on_a_status_that_will_not_read() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Groceries"))
        .await
        .unwrap();
    // As a file written past the status guard would hold it.
    sqlx::query("DROP TRIGGER page_status_known_on_update")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET status = X'00FF' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();

    let err = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .err()
        .expect("the stats read a status that doesn't decode");

    assert_eq!(err.kind(), "Db", "{err}");
}

#[tokio::test]
async fn usage_stats_empty_db_is_all_zeros() {
    let pool = test_pool().await;
    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();

    assert_eq!(s.total_pages, 0);
    assert_eq!(s.total_folders, 0);
    assert_eq!(s.total_schedules, 0);
    assert_eq!(s.total_focus_sessions, 0);
    assert_eq!(s.total_focus_minutes, 0);
    assert_eq!(s.total_completed, 0);
    assert_eq!(s.total_words, 0);
    assert!(s.pages_by_status.is_empty());
    assert!(!s.has_folders);
    assert!(!s.has_schedules);
    assert!(!s.has_recurring);
    assert!(!s.has_focus_sessions);
    assert!(!s.has_subtasks);
    assert!(!s.has_tags);
    assert!(!s.has_priorities);
    assert!(!s.has_reminders);
    assert!(!s.has_calendar_sync);
    assert!(s.first_page_date.is_none());
    assert_eq!(s.weekly_activity.len(), 12);
}

#[tokio::test]
async fn usage_stats_counts_totals_and_adoption() {
    let pool = test_pool().await;
    insert_test_folder(&pool, "f1", "Work").await.unwrap();

    insert_rich_page(
        &pool,
        "p1",
        "Parent",
        "{}",
        "hello world",
        1,
        "[\"urgent\"]",
    )
    .await;
    insert_rich_page(&pool, "p2", "Child", "{}", "one two three", 0, "[]").await;
    set_parent(&pool, "p2", "p1").await;
    set_status(&pool, "p2", "done").await;
    insert_rich_page(&pool, "p3", "Empty", "{}", "", 0, "[]").await;

    insert_schedule(&pool, "s1", "p1", "2026-05-22T09:00:00").await;
    insert_rule(&pool, "r1", "p1").await;
    insert_focus_session(&pool, "fs1", "p1", 600).await;
    insert_focus_session(&pool, "fs2", "p1", 600).await;

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();

    assert_eq!(s.total_pages, 3);
    assert_eq!(s.total_folders, 1);
    assert_eq!(s.total_schedules, 1);
    assert_eq!(s.total_focus_sessions, 2);
    assert_eq!(s.total_focus_minutes, 20); // (600+600)/60
    assert_eq!(s.total_completed, 1);
    assert_eq!(s.total_words, 5); // 2 + 3 + 0 (empty skipped)

    assert!(s.has_folders);
    assert!(s.has_schedules);
    assert!(s.has_recurring);
    assert!(s.has_focus_sessions);
    assert!(s.has_subtasks);
    assert!(s.has_tags);
    assert!(s.has_priorities);
    assert!(s.first_page_date.is_some());

    let by: std::collections::HashMap<_, _> = s
        .pages_by_status
        .iter()
        .map(|c| (c.status.as_str(), c.count))
        .collect();
    assert_eq!(by.get("not_started"), Some(&2));
    assert_eq!(by.get("done"), Some(&1));

    let created: i64 = s.weekly_activity.iter().map(|w| w.created).sum();
    assert_eq!(created, 3);
}

/// SQLite's `weekday` modifier does nothing when the date already is that
/// weekday, so the obvious "next Monday, then back a week" reads a Monday as
/// belonging to the week before, so everything logged on a Monday lands in the
/// previous bucket.
#[tokio::test]
async fn usage_stats_count_monday_in_its_own_week() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Deep work", "{}", "", 0, "[]").await;

    let monday: String = sqlx::query_scalar("SELECT date(?, '-6 days', 'weekday 1')")
        .bind(today_local())
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO focus_sessions (id, page_id, started_at, ended_at, duration_s)
         VALUES ('fs1', 'p1', ?, ?, 600)",
    )
    .bind(format!("{monday}T09:00:00"))
    .bind(format!("{monday}T09:10:00"))
    .execute(&pool)
    .await
    .unwrap();

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();

    assert_eq!(
        s.weekly_activity.last().unwrap().focus_minutes,
        10,
        "a Monday session belongs to the week that Monday opens"
    );
}

/// The same day's work must fall in the same column as the calendar's. Sunday is the day that
/// moves: it opens its own week for a Sunday-start user and closes the previous one for a Monday-start user.
#[tokio::test]
async fn usage_stats_bucket_weeks_on_the_users_week_start() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Deep work", "{}", "", 0, "[]").await;

    let sunday: String = sqlx::query_scalar("SELECT date(?, '-6 days', 'weekday 0')")
        .bind(today_local())
        .fetch_one(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO focus_sessions (id, page_id, started_at, ended_at, duration_s)
         VALUES ('fs1', 'p1', ?, ?, 600)",
    )
    .bind(format!("{sunday}T09:00:00"))
    .bind(format!("{sunday}T09:10:00"))
    .execute(&pool)
    .await
    .unwrap();

    let sun = get_usage_stats_impl(&pool, SUNDAY, &today_local())
        .await
        .unwrap();
    let mon = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();

    let labels = |s: &UsageStats| -> Vec<String> {
        s.weekly_activity.iter().map(|w| w.week.clone()).collect()
    };
    let (sun_labels, mon_labels) = (labels(&sun), labels(&mon));
    assert!(
        sun_labels.iter().all(|l| !mon_labels.contains(l)),
        "every column moves; no week opens on both a Sunday and a Monday\n{sun_labels:?}\n{mon_labels:?}"
    );

    let total = |s: &UsageStats| -> i64 { s.weekly_activity.iter().map(|w| w.focus_minutes).sum() };
    assert_eq!(
        (total(&sun), total(&mon)),
        (10, 10),
        "the session is counted whichever day opens the week"
    );
    assert_eq!(
        sun.weekly_activity.last().unwrap().focus_minutes,
        10,
        "the most recent Sunday opens the current week for a Sunday-start user"
    );
}

/// A session is stamped in local time, so the weeks have to be counted from the local date. Counted
/// from UTC's, a Sunday evening west of UTC already sits in Monday's week, and the newest bar,
/// "This week", is empty while the day's work fills the one before it.
#[tokio::test]
async fn usage_stats_count_weeks_from_the_local_date() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Deep work"))
        .await
        .unwrap();
    let sunday = "2026-06-07";
    create_focus_session(
        &pool,
        "p1",
        &format!("{sunday}T21:00:00"),
        &format!("{sunday}T21:10:00"),
        600,
    )
    .await
    .unwrap();

    let s = get_usage_stats_impl(&pool, MONDAY, sunday).await.unwrap();
    let latest = s.weekly_activity.last().unwrap();

    assert_eq!((latest.week.as_str(), latest.focus_minutes), ("Jun 01", 10));
}

/// An unrecognised modifier makes SQLite's `date()` answer NULL, which would empty
/// every bar rather than fail, so the range is checked before the query runs.
#[tokio::test]
async fn usage_stats_reject_a_week_start_outside_the_week() {
    let pool = test_pool().await;
    assert!(get_usage_stats_impl(&pool, 7, &today_local())
        .await
        .is_err());
    assert!(get_usage_stats_impl(&pool, -1, &today_local())
        .await
        .is_err());
}

/// Truncates like the running total: 90s + 90s is 3 minutes, not two rounded-up ones.
#[tokio::test]
async fn usage_stats_bucket_focus_minutes_into_the_current_week() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Deep work", "{}", "", 0, "[]").await;
    insert_focus_session(&pool, "fs1", "p1", 90).await;
    insert_focus_session(&pool, "fs2", "p1", 90).await;

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();
    let latest = s.weekly_activity.last().unwrap();

    assert_eq!(latest.focus_minutes, 3);
    assert_eq!(
        s.weekly_activity
            .iter()
            .map(|w| w.focus_minutes)
            .sum::<i64>(),
        3,
        "no other week may carry the same sessions"
    );
}

/// A connected-but-empty calendar still counts as having used sync.
#[tokio::test]
async fn usage_stats_flags_reminders_and_a_connected_calendar() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Parent", "{}", "one two", 0, "[]").await;

    assert!(
        !get_usage_stats_impl(&pool, MONDAY, &today_local())
            .await
            .unwrap()
            .has_reminders
    );
    assert!(
        !get_usage_stats_impl(&pool, MONDAY, &today_local())
            .await
            .unwrap()
            .has_calendar_sync
    );

    pikos_db::create_page_reminder(&pool, "p1", 30)
        .await
        .unwrap();
    let now = pikos_db::now_iso();
    sqlx::query(
        "INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('acct', 'google', 'a@example.com', 'oauth', ?, ?)",
    )
    .bind(&now)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();
    assert!(s.has_reminders);
    assert!(s.has_calendar_sync);
}

#[tokio::test]
async fn usage_stats_excludes_soft_deleted_pages() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Live", "{}", "a b", 2, "[\"keep\"]").await;
    insert_rich_page(&pool, "p2", "Gone", "{}", "x y z", 3, "[\"drop\"]").await;
    soft_delete(&pool, "p2").await;

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();
    assert_eq!(s.total_pages, 1);
    assert_eq!(s.total_words, 2); // only the live page
                                  // adoption flags only reflect the surviving page
    assert!(s.has_tags);
    assert!(s.has_priorities);
}

#[tokio::test]
async fn reset_db_wipes_all_user_tables() {
    let pool = test_pool().await;
    insert_test_folder(&pool, "f1", "Work").await.unwrap();
    insert_rich_page(&pool, "p1", "Task", "{}", "x", 0, "[]").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-22T09:00:00").await;
    insert_rule(&pool, "r1", "p1").await;
    insert_focus_session(&pool, "fs1", "p1", 30).await;

    reset_db_impl(&pool).await.unwrap();

    for (table, expected) in [
        ("pages", 0),
        ("folders", 0),
        ("page_schedules", 0),
        ("page_recurrence_rules", 0),
        ("focus_sessions", 0),
    ] {
        let count: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}"))) // sql-ok: table is a constant from the hardcoded list above
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count, expected, "table {table} not empty after reset");
    }
}

/// Guards the stranded-account failure mode documented on `reset_db`.
#[tokio::test]
async fn reset_db_removes_connected_calendar_accounts() {
    let pool = test_pool().await;
    let now = pikos_db::now_iso();
    sqlx::query(
        "INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('acct', 'google', 'a@example.com', 'oauth', ?, ?)",
    )
    .bind(&now)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sync_calendar
         (id, account_id, calendar_id, display_name, enabled, sync_token, created_at, updated_at)
         VALUES ('cal', 'acct', 'primary', 'Personal', 1, 'tok-123', ?, ?)",
    )
    .bind(&now)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();

    reset_db_impl(&pool).await.unwrap();

    for table in ["sync_account", "sync_calendar"] {
        let count: i64 =
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}"))) // sql-ok: table is a constant from the hardcoded list above
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(count, 0, "{table} survived the reset");
    }
}

#[tokio::test]
async fn export_json_shapes_tables_and_parses_json_columns() {
    let pool = test_pool().await;
    insert_test_folder(&pool, "f1", "Work").await.unwrap();
    let content = r#"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hi"}]}]}"#;
    insert_rich_page(&pool, "p1", "Task", content, "hi", 1, "[\"a\",\"b\"]").await;

    let export = build_export_json_impl(&pool).await.unwrap();

    assert_eq!(export["version"], 1);
    assert!(export["exported_at"].is_string());
    assert_eq!(export["folders"].as_array().unwrap().len(), 1);

    let pages = export["pages"].as_array().unwrap();
    assert_eq!(pages.len(), 1);
    assert!(pages[0]["content"].is_object());
    assert_eq!(pages[0]["tags"], serde_json::json!(["a", "b"]));
    assert_eq!(pages[0]["priority"], 1);
}

#[tokio::test]
async fn export_json_excludes_soft_deleted_and_collects_assets() {
    let pool = test_pool().await;
    let content =
        r#"{"type":"doc","content":[{"type":"image","attrs":{"data-asset-path":"/abs/img.png"}}]}"#;
    insert_rich_page(&pool, "p1", "WithImage", content, "", 0, "[]").await;
    insert_rich_page(&pool, "p2", "Deleted", "{}", "", 0, "[]").await;
    soft_delete(&pool, "p2").await;

    let export = build_export_json_impl(&pool).await.unwrap();

    assert_eq!(export["pages"].as_array().unwrap().len(), 1);
    assert_eq!(export["assets"], serde_json::json!(["/abs/img.png"]));
}

// Production re-import is the TS `WorkspaceContext.importBatch()`, which fans out to the
// same `create_*` commands these tests drive directly, so this exercises the real export
// builder and page/folder writers end to end: content (incl. image asset references) and
// tags survive a round trip into a fresh workspace.

fn page_from_export(v: &serde_json::Value, folder_map: &HashMap<String, String>) -> NewPage {
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    let str_array = |k: &str| {
        v.get(k)
            .and_then(|t| t.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };
    NewPage {
        id: None,
        folder_id: v
            .get("folder_id")
            .and_then(|x| x.as_str())
            .and_then(|old| folder_map.get(old).cloned()),
        title: s("title").unwrap_or_default(),
        subtitle: s("subtitle"),
        // content is exported as parsed JSON — re-serialize to the string the writer wants.
        content: v
            .get("content")
            .map(|c| c.to_string())
            .unwrap_or_else(|| "{}".to_string()),
        status: s("status").unwrap_or_else(|| "not_started".to_string()),
        priority: v.get("priority").and_then(|p| p.as_i64()).unwrap_or(0),
        tags: str_array("tags"),
        scheduled_start: s("scheduled_start"),
        scheduled_end: s("scheduled_end"),
        completed_at: s("completed_at"),
        parent_id: None,
        last_opened_at: s("last_opened_at"),
        created_at: s("created_at"),
        updated_at: s("updated_at"),
        import_path: None,
    }
}

async fn reimport(pool: &SqlitePool, export: &serde_json::Value) {
    let mut folder_map: HashMap<String, String> = HashMap::new();
    for f in export["folders"].as_array().unwrap() {
        let created = create_folder_impl(
            pool,
            NewFolder {
                name: f["name"].as_str().unwrap().to_string(),
                parent_id: None,
                color: f.get("color").and_then(|c| c.as_str()).map(str::to_string),
                icon: f.get("icon").and_then(|c| c.as_str()).map(str::to_string),
            },
        )
        .await
        .unwrap();
        folder_map.insert(f["id"].as_str().unwrap().to_string(), created.id);
    }
    for p in export["pages"].as_array().unwrap() {
        create_page_impl(pool, page_from_export(p, &folder_map))
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn export_reimport_round_trip_preserves_content_tags_and_image_refs() {
    let src = test_pool().await;
    let folder = create_folder_impl(
        &src,
        NewFolder {
            name: "Work".to_string(),
            parent_id: None,
            color: None,
            icon: None,
        },
    )
    .await
    .unwrap();

    let image_path = "/abs/pikos/assets/abc123.png";
    let content = format!(
        r#"{{"type":"doc","content":[
            {{"type":"paragraph","content":[{{"type":"text","text":"hello world"}}]}},
            {{"type":"image","attrs":{{"data-asset-path":"{image_path}"}}}}
        ]}}"#
    );
    let mut page = NewPage {
        folder_id: Some(folder.id.clone()),
        content,
        tags: vec!["Work".to_string(), "urgent".to_string()],
        ..bare_page("Has image")
    };
    page.priority = 2;
    create_page_impl(&src, page).await.unwrap();
    create_page_impl(&src, bare_page("Plain note"))
        .await
        .unwrap();

    let export = build_export_json_impl(&src).await.unwrap();
    assert_eq!(
        export["assets"],
        serde_json::json!([image_path]),
        "export manifest should list the referenced image"
    );

    let dst = test_pool().await;
    reimport(&dst, &export).await;

    assert_eq!(list_folders_impl(&dst).await.unwrap().len(), 1);
    let pages = list_pages_impl(&dst, None).await.unwrap();
    assert_eq!(pages.len(), 2);

    // Re-export the destination and compare the meaningful shape against the
    // source — a round trip should be a fixed point for content/tags/assets.
    let re_export = build_export_json_impl(&dst).await.unwrap();
    assert_eq!(
        re_export["assets"], export["assets"],
        "image asset reference must survive the round trip"
    );

    let imported = re_export["pages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["title"] == "Has image")
        .expect("image page should be present after re-import");
    assert_eq!(imported["tags"], serde_json::json!(["work", "urgent"]));
    assert_eq!(imported["priority"], 2);
    assert_eq!(
        imported["content"]["content"][1]["attrs"]["data-asset-path"], image_path,
        "the image node's asset path must be preserved verbatim"
    );
}

const NEW_IMAGE: &str = "3f2b8c1e-5d4a-4b6f-9e2d-7a1c0b9f8e6d.png";
const OLD_IMAGE: &str = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jpg";
const IMPORTED_IMAGE: &str = "9c8b7a6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d.gif";

/// One image node per way a page has stored its file: the stored path the editor
/// writes, a full path saved on another machine, and an import's bare `src`.
fn page_with_images() -> String {
    serde_json::json!({
        "type": "doc",
        "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Day one" }] },
            { "type": "image", "attrs": {
                "src": format!("assets/{NEW_IMAGE}"),
                "data-asset-path": format!("assets/{NEW_IMAGE}"),
                "alt": "new" } },
            { "type": "image", "attrs": {
                "src": "asset://localhost/elsewhere",
                "data-asset-path": format!(
                    "/Volumes/Old Mac/Pikos/assets/{OLD_IMAGE}"
                ),
                "alt": "old" } },
            { "type": "image", "attrs": {
                "src": format!(
                    "/Volumes/Old Mac/Pikos/assets/{IMPORTED_IMAGE}"
                ),
                "alt": "imported" } }
        ]
    })
    .to_string()
}

// The export this test writes, committed; `roundtrip.dom.test.ts` imports it back.
const MARKDOWN_VAULT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../crates/pikos-db/tests/fixtures/markdown-vault"
);

// qa: EXP-03:2
// qa: EXP-05:5
// qa: PRIV-04:4
#[tokio::test]
async fn a_markdown_export_writes_the_tree_and_carries_every_image_from_a_moved_workspace() {
    let pool = test_pool().await;
    let root = std::env::temp_dir().join(format!("pkos_md_export_{}", uuid::Uuid::new_v4()));
    let assets_dir = root.join("workspace").join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        std::fs::write(assets_dir.join(name), name.as_bytes()).unwrap();
    }
    insert_test_folder(&pool, "f1", "Trips").await.unwrap();
    insert_rich_page(
        &pool,
        "p1",
        "Paris",
        &page_with_images(),
        "Day one",
        2,
        "[\"travel\"]",
    )
    .await;
    sqlx::query("UPDATE pages SET folder_id = 'f1' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();
    insert_rich_page(
        &pool,
        "p2",
        "Packing",
        &page_with_images(),
        "Day one",
        0,
        "[]",
    )
    .await;
    sqlx::query(
        "UPDATE pages SET created_at = '2026-05-20T08:00:00', updated_at = '2026-05-21T08:00:00'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let out = root.join("export");

    let export = write_markdown_export(&pool, &out, &assets_dir, false)
        .await
        .unwrap();

    assert_eq!((export.pages, export.images), (2, 3));
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        assert_eq!(
            std::fs::read(out.join("assets").join(name)).unwrap(),
            name.as_bytes()
        );
    }
    let in_folder = std::fs::read_to_string(out.join("Trips").join("Paris.md")).unwrap();
    assert!(in_folder.starts_with("---\n"), "{in_folder}");
    assert!(in_folder.contains("title: \"Paris\""), "{in_folder}");
    assert!(in_folder.contains("Day one"), "{in_folder}");
    let at_root = std::fs::read_to_string(out.join("Packing.md")).unwrap();
    assert!(!at_root.contains("scheduled_start"), "{at_root}");
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        assert!(
            in_folder.contains(&format!("](../assets/{name})")),
            "{in_folder}"
        );
        assert!(at_root.contains(&format!("](assets/{name})")), "{at_root}");
    }
    assert!(!in_folder.contains("/Volumes/Old Mac"), "{in_folder}");

    let vault = std::path::Path::new(MARKDOWN_VAULT);
    assert_eq!(
        in_folder,
        std::fs::read_to_string(vault.join("Trips").join("Paris.md")).unwrap()
    );
    assert_eq!(
        at_root,
        std::fs::read_to_string(vault.join("Packing.md")).unwrap()
    );
    let _ = std::fs::remove_dir_all(&root);
}

/// Each `open…close` target in `text`, as Obsidian reads an image's path or a page link.
fn targets<'a>(text: &'a str, open: &str, close: char) -> Vec<&'a str> {
    text.split(open)
        .skip(1)
        .map(|rest| rest.split(close).next().unwrap())
        .collect()
}

// qa: EXP-04
#[tokio::test]
async fn an_export_opens_as_a_vault_with_every_image_and_page_link_leading_to_a_file() {
    let pool = test_pool().await;
    let root = std::env::temp_dir().join(format!("pkos_vault_{}", uuid::Uuid::new_v4()));
    let assets_dir = root.join("workspace").join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        std::fs::write(assets_dir.join(name), name.as_bytes()).unwrap();
    }
    insert_test_folder(&pool, "f1", "Trips & plans")
        .await
        .unwrap();
    let mut doc: serde_json::Value = serde_json::from_str(&page_with_images()).unwrap();
    let link = |id: &str, label: Option<&str>| {
        serde_json::json!({ "type": "pageLink", "attrs": {
            "pageId": id, "title": "An old title", "label": label } })
    };
    doc["content"].as_array_mut().unwrap().push(
        serde_json::json!({ "type": "paragraph", "content": [
            link("p1", None), link("p2", Some("the list")), link("p3", None)
        ] }),
    );
    for (id, title) in [
        ("p1", "Paris"),
        ("p2", "Packing list"),
        ("p3", "Été 2026, day 1"),
    ] {
        insert_rich_page(&pool, id, title, &doc.to_string(), "", 0, "[\"travel\"]").await;
    }
    sqlx::query("UPDATE pages SET folder_id = 'f1' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();
    let out = root.join("export");

    write_markdown_export(&pool, &out, &assets_dir, false)
        .await
        .unwrap();

    let files = [
        out.join("Trips & plans").join("Paris.md"),
        out.join("Packing list.md"),
        out.join("Été 2026, day 1.md"),
    ];
    let names: Vec<_> = files
        .iter()
        .map(|file| file.file_stem().unwrap().to_str().unwrap())
        .collect();
    for file in &files {
        let text = std::fs::read_to_string(file).unwrap();
        let (properties, body) = text
            .strip_prefix("---\n")
            .and_then(|rest| rest.split_once("\n---\n"))
            .expect("properties come first, fenced");
        assert!(properties.starts_with("title: "), "{properties}");

        let images = targets(body, "](", ')');
        assert_eq!(images.len(), 3, "{body}");
        for image in images {
            assert!(
                file.parent().unwrap().join(image).is_file(),
                "{image} in {file:?}"
            );
        }
        let links = targets(body, "[[", ']');
        assert_eq!(links.len(), 3, "{body}");
        for link in links {
            let name = link.split('|').next().unwrap();
            assert!(names.contains(&name), "[[{link}]] in {file:?}");
        }
    }
    let _ = std::fs::remove_dir_all(&root);
}

// The export this test writes, committed; `roundtrip.dom.test.ts` imports it back.
const MARKDOWN_TITLES_VAULT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../../crates/pikos-db/tests/fixtures/markdown-vault-titles"
);

#[tokio::test]
async fn a_markdown_export_writes_titles_file_names_cant_hold_and_a_timed_block_with_its_end() {
    let pool = test_pool().await;
    let root = std::env::temp_dir().join(format!("pkos_md_titles_{}", uuid::Uuid::new_v4()));
    let assets_dir = root.join("assets");
    let doc = serde_json::json!({
        "type": "doc",
        "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Notes" }] }]
    })
    .to_string();
    insert_rich_page(&pool, "p1", "Budget: Q3?", &doc, "Notes", 0, "[]").await;
    insert_rich_page(&pool, "p2", "Budget: Q3?", &doc, "Notes", 0, "[]").await;
    insert_rich_page(
        &pool,
        "p3",
        r#"C:\Users\"notes""#,
        &doc,
        "Notes",
        0,
        r#"["back\\slash"]"#,
    )
    .await;
    sqlx::query(
        "UPDATE pages SET created_at = '2026-05-20T08:00:00', updated_at = '2026-05-21T08:00:00', \
         sort_order = CAST(substr(id, 2) AS INTEGER)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "UPDATE pages SET scheduled_start = '2026-06-02T15:00:00', \
         scheduled_end = '2026-06-02T16:30:00' WHERE id = 'p1'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let out = root.join("export");

    let export = write_markdown_export(&pool, &out, &assets_dir, false)
        .await
        .unwrap();

    assert_eq!(export.pages, 3);
    let vault = std::path::Path::new(MARKDOWN_TITLES_VAULT);
    for name in ["Budget_ Q3_.md", "Budget_ Q3_ 2.md", "C__Users__notes_.md"] {
        assert_eq!(
            std::fs::read_to_string(out.join(name)).unwrap(),
            std::fs::read_to_string(vault.join(name)).unwrap(),
            "{name}"
        );
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_page_without_images_exports_as_one_md_file_that_never_replaces_an_earlier_one() {
    let pool = test_pool().await;
    let root = std::env::temp_dir().join(format!("pkos_page_export_{}", uuid::Uuid::new_v4()));
    let downloads = root.join("Downloads");
    std::fs::create_dir_all(&downloads).unwrap();
    let doc = serde_json::json!({
        "type": "doc",
        "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Ship it" }] }]
    })
    .to_string();
    insert_test_folder(&pool, "f1", "Work").await.unwrap();
    insert_rich_page(&pool, "p1", "Plan: Q4", &doc, "Ship it", 0, "[]").await;
    sqlx::query(
        "UPDATE pages SET folder_id = 'f1', created_at = '2026-10-01T09:00:00', \
         updated_at = '2026-10-02T09:00:00'",
    )
    .execute(&pool)
    .await
    .unwrap();
    let assets_dir = root.join("assets");

    let (first, _) = write_page_markdown(&pool, "p1", &downloads, &assets_dir)
        .await
        .unwrap();
    let (second, _) = write_page_markdown(&pool, "p1", &downloads, &assets_dir)
        .await
        .unwrap();

    assert_eq!(first, downloads.join("Plan_ Q4.md"));
    assert_eq!(second, downloads.join("Plan_ Q4 2.md"));
    assert_eq!(
        std::fs::read_to_string(&first).unwrap(),
        "---\ntitle: \"Plan: Q4\"\ncreated: \"2026-10-01T09:00:00\"\n\
         updated: \"2026-10-02T09:00:00\"\n---\n\nShip it\n"
    );
    let _ = std::fs::remove_dir_all(&root);
}

// qa: EXP-12:2
#[tokio::test]
async fn a_page_with_images_exports_as_a_directory_holding_them_beside_its_md() {
    let pool = test_pool().await;
    let root = std::env::temp_dir().join(format!("pkos_page_export_{}", uuid::Uuid::new_v4()));
    let downloads = root.join("Downloads");
    let assets_dir = root.join("workspace").join("assets");
    std::fs::create_dir_all(&downloads).unwrap();
    std::fs::create_dir_all(&assets_dir).unwrap();
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        std::fs::write(assets_dir.join(name), name.as_bytes()).unwrap();
    }
    insert_rich_page(
        &pool,
        "p1",
        "Paris",
        &page_with_images(),
        "Day one",
        0,
        "[]",
    )
    .await;

    let (file, _) = write_page_markdown(&pool, "p1", &downloads, &assets_dir)
        .await
        .unwrap();

    assert_eq!(file, downloads.join("Paris").join("Paris.md"));
    let contents = std::fs::read_to_string(&file).unwrap();
    for name in [NEW_IMAGE, OLD_IMAGE, IMPORTED_IMAGE] {
        assert_eq!(
            std::fs::read(downloads.join("Paris").join("assets").join(name)).unwrap(),
            name.as_bytes()
        );
        assert!(
            contents.contains(&format!("](assets/{name})")),
            "{contents}"
        );
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn a_trashed_page_does_not_export() {
    let pool = test_pool().await;
    let dir = std::env::temp_dir().join(format!("pkos_page_export_{}", uuid::Uuid::new_v4()));
    insert_rich_page(&pool, "p1", "Gone", "{}", "", 0, "[]").await;
    sqlx::query("UPDATE pages SET deleted_at = '2026-10-01T09:00:00'")
        .execute(&pool)
        .await
        .unwrap();

    let result = write_page_markdown(&pool, "p1", &dir, &dir).await;

    assert!(
        matches!(result, Err(crate::error::AppError::NotFound(_))),
        "{result:?}"
    );
    assert!(
        !dir.exists(),
        "nothing is written for a page that isn't there"
    );
}

fn stamp_of(file: &std::path::Path, stem: &str, ext: &str) -> chrono::NaiveDateTime {
    let name = file.file_name().unwrap().to_string_lossy();
    let stamp = name
        .strip_prefix(&format!("{stem}-"))
        .and_then(|rest| rest.strip_suffix(&format!(".{ext}")))
        .unwrap_or_else(|| panic!("{name} is not {stem}-<stamp>.{ext}"));
    chrono::NaiveDateTime::parse_from_str(stamp, "%Y-%m-%dT%H-%M-%S")
        .unwrap_or_else(|e| panic!("{name}: {e}"))
}

fn export_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("pkos_export_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

// qa: EXP-02:3
#[tokio::test]
async fn a_csv_export_is_one_stamped_file_holding_completed_pages_too() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "Open", "{}", "", 0, "[]").await;
    insert_rich_page(&pool, "p2", "Finished", "{}", "", 0, "[]").await;
    set_completed(&pool, "p2", "2026-05-01T12:00:00Z").await;
    let dir = export_dir();

    let (file, rows) = write_csv_export(&pool, &dir, false).await.unwrap();

    assert_eq!(file.parent().unwrap(), dir);
    stamp_of(&file, "pikos-export", "csv");
    assert_eq!(rows, 2);
    let csv = std::fs::read_to_string(&file).unwrap();
    assert!(
        csv.contains("Finished") && csv.contains("2026-05-01T12:00:00Z"),
        "{csv}"
    );
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);

    let _ = std::fs::remove_dir_all(&dir);
}

// qa: EXP-01:2
#[tokio::test]
async fn a_sqlite_export_is_one_stamped_database_that_opens_whole() {
    let dir = export_dir();
    let source = file_pool(&dir.join("live.sqlite").to_string_lossy()).await;
    insert_rich_page(&source, "p1", "Kept", "{}", "", 0, "[]").await;
    let out = dir.join("out");
    std::fs::create_dir_all(&out).unwrap();

    let file = write_sqlite_export(&source, &out).await.unwrap();

    assert_eq!(file.parent().unwrap(), out);
    stamp_of(&file, "pikos-backup", "sqlite");
    let names: Vec<_> = std::fs::read_dir(&out)
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(names.len(), 1, "no -wal or -shm beside it: {names:?}");
    let copy = open_existing(&file.to_string_lossy()).await;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&copy)
        .await
        .unwrap();
    assert_eq!(integrity, "ok");
    assert_eq!(count(&copy, "pages").await, 1);

    let _ = std::fs::remove_dir_all(&dir);
}

/// `VACUUM INTO` is a no-op from a `:memory:` source under sqlx, so backup tests need a real file.
async fn file_pool(path: &str) -> SqlitePool {
    pikos_db::open_pool(path).await.unwrap()
}

async fn open_existing(path: &str) -> SqlitePool {
    use std::str::FromStr;
    sqlx::sqlite::SqlitePoolOptions::new()
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::from_str(path)
                .unwrap()
                .create_if_missing(false),
        )
        .await
        .unwrap()
}

async fn count(pool: &SqlitePool, table: &str) -> i64 {
    // table is a constant supplied by the test, never user input.
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table}"))) // sql-ok: constant table name
        .fetch_one(pool)
        .await
        .unwrap()
}

/// The VACUUM INTO copy is a complete snapshot that survives a full wipe of the source DB.
#[tokio::test]
async fn backup_preserves_all_data_after_source_wipe() {
    let src = std::env::temp_dir().join(format!("pikos-src-{}.sqlite", uuid::Uuid::new_v4()));
    let src_str = src.to_string_lossy().to_string();
    let pool = file_pool(&src_str).await;

    insert_test_folder(&pool, "f1", "Work").await.unwrap();
    insert_rich_page(
        &pool,
        "p1",
        "Task one",
        "{}",
        "",
        1,
        "[\"home\",\"urgent\"]",
    )
    .await;
    insert_rich_page(&pool, "p2", "Task two", "{}", "", 0, "[]").await;
    insert_schedule(&pool, "s1", "p1", "2026-05-22T09:00:00").await;
    insert_rule(&pool, "r1", "p2").await;

    let dest = std::env::temp_dir().join(format!("pikos-bak-{}.sqlite", uuid::Uuid::new_v4()));
    let dest_str = dest.to_string_lossy().to_string();
    vacuum_into(&pool, &dest_str).await.unwrap();
    assert!(dest.exists());

    reset_db_impl(&pool).await.unwrap();
    assert_eq!(count(&pool, "pages").await, 0);

    let copy = open_existing(&dest_str).await;
    assert_eq!(count(&copy, "pages").await, 2);
    assert_eq!(count(&copy, "folders").await, 1);
    assert_eq!(count(&copy, "page_schedules").await, 1);
    assert_eq!(count(&copy, "page_recurrence_rules").await, 1);
    let tags: String = sqlx::query_scalar("SELECT tags FROM pages WHERE id = 'p1'")
        .fetch_one(&copy)
        .await
        .unwrap();
    assert_eq!(tags, "[\"home\",\"urgent\"]");

    copy.close().await;
    pool.close().await;
    let _ = std::fs::remove_file(&dest);
    let _ = std::fs::remove_file(&src);
}

#[tokio::test]
async fn vacuum_into_escapes_single_quotes_in_path() {
    let src = std::env::temp_dir().join(format!("pikos-src-{}.sqlite", uuid::Uuid::new_v4()));
    let src_str = src.to_string_lossy().to_string();
    let pool = file_pool(&src_str).await;

    let dir = std::env::temp_dir().join(format!("pikos'test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let dest = dir.join("backup.sqlite");
    let dest_str = dest.to_string_lossy().to_string();

    // A literal single-quote in the path must not break the VACUUM INTO SQL.
    vacuum_into(&pool, &dest_str).await.unwrap();
    assert!(dest.exists());

    pool.close().await;
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_file(&src);
}

// `wipe_app_data` can't be called directly (it needs an AppHandle and would remove the real
// app-data dir). Its contract is the *ordering*: `take_pool()` first, so SQLite releases its
// file handles before removal, which otherwise fails on Windows. Tested on `DbState` directly.

#[tokio::test]
async fn wipe_drops_pool_so_handles_release_before_file_removal() {
    let src = std::env::temp_dir().join(format!("pikos-wipe-{}.sqlite", uuid::Uuid::new_v4()));
    let src_str = src.to_string_lossy().to_string();
    let pool = file_pool(&src_str).await;
    let state = DbState::with_pool(pool);

    assert!(state.get_pool().await.is_ok());

    let taken = state.take_pool().await;
    assert!(taken.is_some(), "take_pool must yield the live pool");

    // State hands out no pool, so a stray query fails fast instead of racing the
    // file removal.
    assert!(state.get_pool().await.is_err());

    taken.unwrap().close().await;
    std::fs::remove_file(&src).unwrap();
    assert!(!src.exists());
}

/// A connected workspace in a folder of its own, holding one folder row and one backup of itself.
async fn connected_with_a_backup() -> (std::path::PathBuf, DbState, &'static str) {
    let dir = std::env::temp_dir().join(format!("pikos-restore-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(dir.join("backups")).unwrap();
    let path = dir.join("workspace.sqlite");
    let pool = file_pool(&path.to_string_lossy()).await;
    insert_test_folder(&pool, "f1", "Work").await.unwrap();
    let backup = "pre-import-2026-01-02T00-00-00.sqlite";
    vacuum_into(&pool, &dir.join("backups").join(backup).to_string_lossy())
        .await
        .unwrap();
    let state = DbState {
        inner: tokio::sync::Mutex::new(crate::db::DbStateInner {
            pool: Some(pool),
            path: Some(path),
        }),
    };
    (dir, state, backup)
}

/// The backup still copies and opens, then refuses the new epoch the restore gives it.
async fn make_the_restore_stop(backup: &std::path::Path) {
    let copy = open_existing(&backup.to_string_lossy()).await;
    sqlx::query(
        "CREATE TRIGGER held BEFORE UPDATE ON change_counter BEGIN SELECT RAISE(ABORT, 'held'); END",
    )
    .execute(&copy)
    .await
    .unwrap();
    copy.close().await;
}

/// A restore that stops leaves the workspace open, so the app carries on rather than failing every
/// command until a relaunch.
#[tokio::test]
async fn a_restore_that_stops_reopens_the_workspace_it_left_alone() {
    let (dir, state, backup) = connected_with_a_backup().await;
    insert_test_folder(&state.get_pool().await.unwrap(), "f2", "Later")
        .await
        .unwrap();
    make_the_restore_stop(&dir.join("backups").join(backup)).await;

    let err = restore_backup_impl(&state, backup).await.unwrap_err();

    assert!(
        err.to_string().contains("renewing the change counter"),
        "{err}"
    );
    let pool = state
        .get_pool()
        .await
        .expect("the workspace the restore left alone is open again");
    assert_eq!(count(&pool, "folders").await, 2);
    assert_eq!(
        state.current_path().await.as_deref(),
        Some(dir.join("workspace.sqlite").as_path())
    );
    pikos_db::close_pool(&pool).await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// Nothing to open again means only a relaunch helps, and the error says so.
#[tokio::test]
async fn a_restore_that_stops_with_no_workspace_to_reopen_asks_for_a_relaunch() {
    let (dir, state, backup) = connected_with_a_backup().await;
    let path = dir.join("workspace.sqlite");
    make_the_restore_stop(&dir.join("backups").join(backup)).await;
    pikos_db::close_pool(&state.get_pool().await.unwrap()).await;
    std::fs::write(&path, b"this is not a database").unwrap();

    let err = restore_backup_impl(&state, backup).await.unwrap_err();

    assert!(err.to_string().contains("relaunch Pikos"), "{err}");
    assert!(
        state.get_pool().await.is_err(),
        "a damaged file was put back as the open workspace"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

async fn timestamps(pool: &SqlitePool, id: &str) -> (String, String, Option<String>) {
    sqlx::query_as("SELECT created_at, updated_at, completed_at FROM pages WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn backdate_overwrites_all_three_timestamps() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "T", "{}", "", 0, "[]").await;

    backdate_page_impl(
        &pool,
        BackdateParams {
            id: "p1".into(),
            created_at: Some("2025-01-01T00:00:00Z".into()),
            updated_at: Some("2025-01-02T00:00:00Z".into()),
            completed_at: Some("2025-01-03T00:00:00Z".into()),
        },
    )
    .await
    .unwrap();

    let (c, u, done) = timestamps(&pool, "p1").await;
    assert_eq!(c, "2025-01-01T00:00:00Z");
    assert_eq!(u, "2025-01-02T00:00:00Z");
    assert_eq!(done.as_deref(), Some("2025-01-03T00:00:00Z"));
}

#[tokio::test]
async fn backdate_partial_leaves_other_columns_untouched() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "T", "{}", "", 0, "[]").await;
    let (orig_created, _, _) = timestamps(&pool, "p1").await;

    backdate_page_impl(
        &pool,
        BackdateParams {
            id: "p1".into(),
            created_at: None,
            updated_at: Some("2025-06-01T00:00:00Z".into()),
            completed_at: None,
        },
    )
    .await
    .unwrap();

    let (c, u, done) = timestamps(&pool, "p1").await;
    assert_eq!(c, orig_created); // unchanged
    assert_eq!(u, "2025-06-01T00:00:00Z");
    assert!(done.is_none());
}

#[tokio::test]
async fn backdate_with_no_fields_is_a_noop() {
    let pool = test_pool().await;
    insert_rich_page(&pool, "p1", "T", "{}", "", 0, "[]").await;
    let before = timestamps(&pool, "p1").await;

    backdate_page_impl(
        &pool,
        BackdateParams {
            id: "p1".into(),
            created_at: None,
            updated_at: None,
            completed_at: None,
        },
    )
    .await
    .unwrap();

    let after = timestamps(&pool, "p1").await;
    assert_eq!(before, after);
}

/// Each series is the only way to reach some synced or detached behavior by hand, so dropping
/// one costs a QA check silently; its TS twin (`apps/desktop/seeds/syncedCalendar.ts`) mirrors it.
#[tokio::test]
async fn seed_synced_calendar_carries_every_recurring_shape_qa_needs() {
    let pool = test_pool().await;
    dev_seed_synced_calendar_impl(&pool).await.unwrap();

    let series: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT p.title, ps.sync_state, r.rrule_exdates, r.rrule
         FROM page_recurrence_rules r
         JOIN pages p ON p.id = r.page_id
         JOIN page_sync ps ON ps.page_id = r.page_id
         ORDER BY p.title",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let by_title = |title: &str| {
        series
            .iter()
            .find(|(t, _, _, _)| t == title)
            .unwrap_or_else(|| panic!("seed dropped the {title} series"))
            .clone()
    };
    let titles: Vec<&str> = series.iter().map(|(t, _, _, _)| t.as_str()).collect();
    assert_eq!(
        titles,
        vec![
            "Detached sprint",
            "Month-end close",
            "On-call rotation",
            "Recurring review",
            "Release countdown",
            "Swim class (term ends)",
            "Weekly 1:1 (London)",
        ]
    );

    // The edit lock is derived from a round-trip: a mid-day UNTIL locks the chip, BYMONTHDAY=-1 stays editable.
    assert!(by_title("Swim class (term ends)").3.contains("T113000"));
    assert_eq!(by_title("Month-end close").1, "detached");
    assert!(by_title("Month-end close").3.contains("BYMONTHDAY=-1"));
    // Finite, so the series can actually be driven to its terminal state.
    assert!(by_title("Release countdown").3.contains("COUNT="));

    // Timed: a date-only exdate matches whether or not the render layer day-keys.
    let exdates: Vec<String> = serde_json::from_str(&by_title("Recurring review").2).unwrap();
    assert_eq!(exdates.len(), 1);
    assert!(exdates[0].contains("T10:00:00"), "{}", exdates[0]);

    // Keyed in the rule's own basis: date-only for the all-day series.
    let moved: Vec<(String, String)> = sqlx::query_as(
        "SELECT p.title, s.original_date FROM page_schedules s
         JOIN pages p ON p.id = s.page_id
         WHERE s.original_date IS NOT NULL ORDER BY p.title",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(moved.len(), 3);
    assert_eq!(moved[0].0, "Detached sprint");
    assert!(moved[0].1.contains("T07:15:00"), "{}", moved[0].1);
    assert_eq!(moved[1].0, "On-call rotation");
    assert_eq!(moved[1].1.len(), 10, "{}", moved[1].1);
    assert_eq!(moved[2].0, "Recurring review");
    assert!(moved[2].1.contains("T10:00:00"), "{}", moved[2].1);
}

/// The head and render floors key on `page_sync.created_at`, so a series seeded with the run's
/// own timestamp can never read as overdue, and the gap dialog's synced arm is unreachable.
#[tokio::test]
async fn seed_synced_calendar_backdates_the_countdown_series_connect_day() {
    let pool = test_pool().await;
    dev_seed_synced_calendar_impl(&pool).await.unwrap();

    let connected: String = sqlx::query_scalar(
        "SELECT ps.created_at FROM page_sync ps
         JOIN pages p ON p.id = ps.page_id
         WHERE p.title = 'Release countdown'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();

    let floor = pikos_db::sync::local_day_of(&connected).expect("UTC-parseable connect day");
    let expected = (chrono::Local::now() - chrono::Duration::days(5))
        .format("%Y-%m-%d")
        .to_string();
    assert_eq!(floor, expected);

    let base: String = sqlx::query_scalar("SELECT scheduled_start FROM pages WHERE title = ?")
        .bind("Release countdown")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(base.starts_with(&expected), "{base}");
}

/// Detaching spends the source stamp, so schedule rows carry no zone and the rule the device's.
/// A row left on its source zone converts on every read: invisible in that zone, an hour out elsewhere.
#[tokio::test]
async fn seed_synced_calendar_detaches_rows_the_way_the_reconciler_does() {
    let pool = test_pool().await;
    dev_seed_synced_calendar_impl(&pool).await.unwrap();

    let stranded: Vec<(String, Option<String>)> = sqlx::query_as(
        "SELECT p.title, s.timezone FROM page_schedules s
         JOIN pages p ON p.id = s.page_id
         JOIN page_sync ps ON ps.page_id = p.id
         WHERE ps.sync_state = 'detached' AND s.timezone IS NOT NULL",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert!(stranded.is_empty(), "{stranded:?}");

    // All-day is the carve-out: detaching returns before it reaches the rule.
    let rules: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT p.title, r.timezone, r.scheduled_start FROM page_recurrence_rules r
         JOIN pages p ON p.id = r.page_id
         JOIN page_sync ps ON ps.page_id = p.id
         WHERE ps.sync_state = 'detached'",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    assert_eq!(rules.len(), 4);
    for (title, zone, start) in &rules {
        let expected = if start.len() == 10 {
            "UTC"
        } else {
            pikos_db::device_zone().name()
        };
        assert_eq!(zone, expected, "{title}");
    }
}

/// A multi-day all-day span (a double-decrement would shorten its inclusive end) and a zone-less
/// timed mirror (which floats, with reminders from a third query).
#[tokio::test]
async fn seed_synced_calendar_carries_the_all_day_span_and_a_zoneless_mirror() {
    let pool = test_pool().await;
    dev_seed_synced_calendar_impl(&pool).await.unwrap();

    let (start, end): (String, String) =
        sqlx::query_as("SELECT scheduled_start, scheduled_end FROM pages WHERE title = ?")
            .bind("Product summit")
            .fetch_one(&pool)
            .await
            .unwrap();
    let day = |offset: i64| {
        (chrono::Local::now().date_naive() + chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string()
    };
    assert_eq!(start, day(0));
    assert_eq!(end, day(2));

    let zone: Option<String> = sqlx::query_scalar(
        "SELECT s.timezone FROM page_schedules s
         JOIN pages p ON p.id = s.page_id
         WHERE p.title = 'Contractor call (no zone)'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(zone, None);
}

/// The dev workflow is "seed, poke at it, seed again", so a second run must not double up.
#[tokio::test]
async fn seed_synced_calendar_is_idempotent() {
    let pool = test_pool().await;
    dev_seed_synced_calendar_impl(&pool).await.unwrap();
    let after_first: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_sync")
        .fetch_one(&pool)
        .await
        .unwrap();

    dev_seed_synced_calendar_impl(&pool).await.unwrap();
    let after_second: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_sync")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(after_first, after_second);
}

/// The figure sits beside Pages, Folders and Completed, so it must be a page count: a trashed
/// page keeps its `page_schedules` rows and a recurring page has none.
#[tokio::test]
async fn usage_stats_count_scheduled_pages_not_schedule_rows() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-01T09:00:00"),
            ..TestPage::new("kept", "Scheduled")
        },
    )
    .await
    .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-02T09:00:00"),
            ..TestPage::new("trashed", "Scheduled then trashed")
        },
    )
    .await
    .unwrap();
    insert_test_page(&pool, TestPage::new("unscheduled", "No date"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET deleted_at = '2026-05-01T00:00:00Z' WHERE id = 'trashed'")
        .execute(&pool)
        .await
        .unwrap();

    let s = get_usage_stats_impl(&pool, MONDAY, &today_local())
        .await
        .unwrap();
    assert_eq!(s.total_schedules, 1);
}
