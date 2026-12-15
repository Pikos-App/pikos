// Migration snapshot and replay tests: the only ones that run the migration tree itself rather
// than assuming a migrated DB, so they catch schema drift and data loss before users, who have
// no easy rollback, get a release.

use std::path::{Path, PathBuf};
use std::str::FromStr;

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;

use super::*;

const MIGRATIONS: &[(&str, &str)] = &[
    ("001", include_str!("../migrations/001_initial.sql")),
    (
        "002",
        include_str!("../migrations/002_drop_duration_mins.sql"),
    ),
    ("003", include_str!("../migrations/003_tags_normalize.sql")),
    ("004", include_str!("../migrations/004_soft_delete.sql")),
    (
        "005",
        include_str!("../migrations/005_folder_soft_delete.sql"),
    ),
    ("006", include_str!("../migrations/006_notifications.sql")),
    (
        "007",
        include_str!("../migrations/007_reminder_none_sentinel.sql"),
    ),
    ("008", include_str!("../migrations/008_tags_nocase.sql")),
    ("009", include_str!("../migrations/009_tags_lowercase.sql")),
    ("010", include_str!("../migrations/010_calendar_sync.sql")),
    (
        "011",
        include_str!("../migrations/011_mirror_search_text.sql"),
    ),
    (
        "012",
        include_str!("../migrations/012_notification_reach.sql"),
    ),
    (
        "013",
        include_str!("../migrations/013_pages_live_sort_index.sql"),
    ),
    ("014", include_str!("../migrations/014_order_inputs.sql")),
    ("015", include_str!("../migrations/015_change_counter.sql")),
    ("016", include_str!("../migrations/016_title_key.sql")),
    ("017", include_str!("../migrations/017_view_indexes.sql")),
    (
        "018",
        include_str!("../migrations/018_counts_and_ranges.sql"),
    ),
    ("019", include_str!("../migrations/019_startup_indexes.sql")),
    (
        "020",
        include_str!("../migrations/020_statistics_table.sql"),
    ),
    ("021", include_str!("../migrations/021_detached_by.sql")),
    (
        "022",
        include_str!("../migrations/022_drop_unmoved_overrides.sql"),
    ),
    (
        "023",
        include_str!("../migrations/023_content_schema_version.sql"),
    ),
    (
        "024",
        include_str!("../migrations/024_notification_log_follows_page_delete.sql"),
    ),
    (
        "025",
        include_str!("../migrations/025_search_index_definition.sql"),
    ),
    (
        "026",
        include_str!("../migrations/026_page_status_known_set.sql"),
    ),
    ("027", include_str!("../migrations/027_replica.sql")),
    ("028", include_str!("../migrations/028_replica_capture.sql")),
    ("029", include_str!("../migrations/029_replica_images.sql")),
    (
        "030",
        include_str!("../migrations/030_replica_capture_in_scope.sql"),
    ),
    (
        "031",
        include_str!("../migrations/031_pages_row_seq_index.sql"),
    ),
    (
        "032",
        include_str!("../migrations/032_pages_links_index.sql"),
    ),
    (
        "033",
        include_str!("../migrations/033_notification_refused.sql"),
    ),
    ("034", include_str!("../migrations/034_page_chunks.sql")),
    ("035", include_str!("../migrations/035_page_body_rev.sql")),
    (
        "036",
        include_str!("../migrations/036_replica_capture_body_chunks.sql"),
    ),
    (
        "037",
        include_str!("../migrations/037_page_body_only_in_chunks.sql"),
    ),
    ("038", include_str!("../migrations/038_replica_tomb_at.sql")),
    (
        "039",
        include_str!("../migrations/039_replica_tomb_at_triggers.sql"),
    ),
    (
        "040",
        include_str!("../migrations/040_replica_held_for.sql"),
    ),
    (
        "041",
        include_str!("../migrations/041_replica_pen_failed.sql"),
    ),
    (
        "042",
        include_str!("../migrations/042_all_day_after_timed.sql"),
    ),
    (
        "043",
        include_str!("../migrations/043_replica_last_sent_received.sql"),
    ),
    (
        "044",
        include_str!("../migrations/044_search_index_per_chunk.sql"),
    ),
    (
        "045",
        include_str!("../migrations/045_replica_account_user.sql"),
    ),
];

/// `include_str!` needs a literal path, so the list above is hand-written while the migrator
/// reads the directory: a migration added to the directory alone would be applied to every
/// user's database with no test replaying it, and the stepwise tests would pass one version short.
#[test]
fn the_replay_list_holds_every_migration_on_disk() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
        .expect("migrations directory")
        .map(|e| e.expect("dir entry").file_name().to_string_lossy().into())
        .filter(|name: &String| name.ends_with(".sql"))
        .collect();
    on_disk.sort();

    let listed: Vec<String> = MIGRATIONS.iter().map(|(v, _)| (*v).to_string()).collect();
    let versions: Vec<String> = on_disk
        .iter()
        .map(|name| name.split('_').next().unwrap_or_default().to_string())
        .collect();

    assert_eq!(
        listed,
        versions,
        "MIGRATIONS is out of step with {}: add the new file to the list so the \
         stepwise and populated-workspace replays actually reach it",
        dir.display()
    );
}

async fn single_conn_memory_pool() -> SqlitePool {
    let opts = SqliteConnectOptions::from_str(":memory:")
        .expect("parse :memory: opts")
        .foreign_keys(true);
    with_functions(SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(opts)
        .await
        .expect("connect in-memory sqlite")
}

async fn table_names(pool: &SqlitePool) -> Vec<String> {
    sqlx::query_scalar::<_, String>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn column_names(pool: &SqlitePool, table: &str) -> Vec<String> {
    // sql-ok: table name is a test-local literal, never user input.
    sqlx::query_scalar::<_, String>(sqlx::AssertSqlSafe(format!(
        "SELECT name FROM pragma_table_info('{table}')"
    )))
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn empty_to_current_snapshot() {
    let pool = test_pool().await;

    let tables = table_names(&pool).await;
    for expected in [
        "folders",
        "pages",
        "page_recurrence_rules",
        "page_schedules",
        "focus_sessions",
        "tags",
        "page_tags",
        "notification_log",
        "pages_fts",
    ] {
        assert!(
            tables.iter().any(|t| t == expected),
            "missing table {expected}; have {tables:?}"
        );
    }

    let page_cols = column_names(&pool, "pages").await;
    assert!(
        page_cols.iter().any(|c| c == "deleted_at"),
        "004 not applied"
    );
    assert!(
        !page_cols.iter().any(|c| c == "duration_mins"),
        "002 should have dropped duration_mins"
    );
    assert!(column_names(&pool, "folders")
        .await
        .iter()
        .any(|c| c == "deleted_at"));

    sqlx::query("INSERT INTO pages_fts(pages_fts) VALUES('integrity-check')")
        .execute(&pool)
        .await
        .expect("pages_fts failed integrity-check");
}

#[tokio::test]
async fn stepwise_preserves_seeded_data() {
    let pool = single_conn_memory_pool().await;

    // Apply 001 only, then seed legacy-shaped rows: a duration_mins value, case and whitespace
    // tag variants, a multi-byte title and NULL columns.
    sqlx::raw_sql(MIGRATIONS[0].1).execute(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO pages
         (id, folder_id, title, subtitle, content, content_text, status, priority, tags,
          sort_order, duration_mins, created_at, updated_at)
         VALUES ('p1', NULL, '日本語タスク', NULL, '{}', '', 'not_started', 0,
                 '[\"Work\",\"work\",\"  work  \"]', 0, 90, '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();

    for (name, sql) in &MIGRATIONS[1..] {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));

        let title: String = sqlx::query_scalar("SELECT title FROM pages WHERE id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap_or_else(|e| panic!("page lost after migration {name}: {e}"));
        assert_eq!(
            title, "日本語タスク",
            "multi-byte title corrupted at {name}"
        );
    }

    assert!(
        !column_names(&pool, "pages")
            .await
            .iter()
            .any(|c| c == "duration_mins"),
        "duration_mins should be gone after 002"
    );

    // 003 backfilled three case/whitespace tag variants; 008 deduped them to one.
    let tag_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        tag_count, 1,
        "008 should dedupe Work/work/'  work  ' to one tag"
    );

    // 009 lowercased the survivor (008 kept first-seen casing; 009 forces lower).
    let name: String = sqlx::query_scalar("SELECT name FROM tags")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(name, "work");

    // The page keeps exactly one association, pointing at the surviving tag.
    let assoc: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_tags WHERE page_id = 'p1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        assoc, 1,
        "page_tags association lost or duplicated during dedupe"
    );

    // 009 collapsed the three variants in the pages.tags JSON denorm to the one
    // canonical tag (its exact casing depends on the 008 id tiebreak).
    let denorm_len: i64 =
        sqlx::query_scalar("SELECT json_array_length(tags) FROM pages WHERE id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(denorm_len, 1, "009 should collapse the pages.tags denorm");
    let denorm_tag: String =
        sqlx::query_scalar("SELECT json_extract(tags, '$[0]') FROM pages WHERE id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(denorm_tag, "work", "denorm tag must be lowercased");
}

/// The upgrade an existing install performs on reaching the sync migration (010), the first
/// after a real launch, so its failure mode is other people's data.
///
/// The stepwise test proves rows survive each migration; this proves the workspace still works:
/// pre-existing pages keep their schedules, rules and reminders, the new tables are usable, and
/// a page that predates sync reads as unsynced.
///
/// 010 is not idempotent (`ALTER TABLE ADD COLUMN` has no `IF NOT EXISTS`), and needn't be: sqlx
/// records each version and runs each migration in a transaction, so a failure rolls back whole.
/// Don't make the ALTER conditional; the guarantee lives in the migrator.
#[tokio::test]
async fn the_calendar_sync_migration_lands_on_a_populated_workspace() {
    let pool = single_conn_memory_pool().await;
    for (name, sql) in &MIGRATIONS[..9] {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));
    }

    // The shapes 010 must carry across: a foldered page, a schedule, a rule and a reminder
    // (the stepwise seed leaves the reminders table empty, so this is also the first time
    // 007's recreate has to preserve a row).
    sqlx::query("INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES ('f1', 'Work', 0, '2026-01-01', '2026-01-01')")
        .execute(&pool).await.unwrap();
    sqlx::query(
        "INSERT INTO pages
         (id, folder_id, title, content, content_text, status, priority, tags,
          sort_order, created_at, updated_at)
         VALUES ('p1', 'f1', 'Weekly review', '{}', '', 'not_started', 0, '[\"work\"]',
                 0, '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO page_schedules (id, page_id, scheduled_start, scheduled_end, timezone, status, created_at) VALUES ('s1', 'p1', '2026-06-01T09:00:00', '2026-06-01T09:30:00', 'America/New_York', 'not_started', '2026-01-01')")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO page_recurrence_rules (id, page_id, rrule, rrule_exdates, scheduled_start, timezone, created_at) VALUES ('r1', 'p1', 'FREQ=WEEKLY', '[]', '2026-06-01T09:00:00', 'America/New_York', '2026-01-01')")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO page_reminders (id, page_id, minutes_before, created_at) VALUES ('rem1', 'p1', 30, '2026-01-01')")
        .execute(&pool).await.unwrap();

    sqlx::raw_sql(MIGRATIONS[9].1).execute(&pool).await.unwrap();

    for (table, id) in [
        ("pages", "p1"),
        ("folders", "f1"),
        ("page_schedules", "s1"),
        ("page_recurrence_rules", "r1"),
        ("page_reminders", "rem1"),
    ] {
        let found: i64 =
            // sql-ok: table and id come from this test's own literal list
            sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT COUNT(*) FROM {table} WHERE id = '{id}'")))
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(found, 1, "{table} lost its row across 010");
    }

    // The flag defaults off: a default of 1 would lock every existing folder.
    let external: i64 =
        sqlx::query_scalar("SELECT is_external_calendar FROM folders WHERE id = 'f1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(external, 0);

    // A page from before sync existed has no link, so it reads as native.
    let linked: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_sync WHERE page_id = 'p1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(linked, 0);

    // A broken FK or missed table would otherwise surface only on the first sync or completion.
    sqlx::query("INSERT INTO completed_set (page_id, occurrence_date, clone_id) VALUES ('p1', '2026-06-01', 'clone-1')")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO skip_set (page_id, occurrence_date) VALUES ('p1', '2026-06-08')")
        .execute(&pool)
        .await
        .unwrap();
}

/// The reconciler rewrites an event only when its etag moves, so a mirror synced before 011
/// would stay out of the index without the migration's backfill. That backfill is a frozen SQL
/// copy of `mirror_search_text`'s projection; this catches the two drifting apart.
#[tokio::test]
async fn the_search_migration_backfills_mirrors_synced_before_it() {
    let pool = single_conn_memory_pool().await;
    for (name, sql) in &MIGRATIONS[..10] {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));
    }

    sqlx::query(
        "INSERT INTO pages
         (id, title, content, content_text, status, priority, tags, sort_order, created_at, updated_at)
         VALUES ('p1', 'Standup', '{}', '', 'not_started', 0, '[]', 0, '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sync_account
         (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('a1', 'caldav', 'you@example.com', 'basic', '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO page_sync
         (id, page_id, account_id, provider, calendar_id, external_id, ical_uid,
          mirror_location, mirror_attendees, created_at)
         VALUES ('ps1', 'p1', 'a1', 'caldav', 'cal', '/ev.ics', 'uid-1',
                 'Weyland Room', '[\"priya@example.com\"]', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::raw_sql(MIGRATIONS[10].1)
        .execute(&pool)
        .await
        .unwrap();

    let projected: Option<String> =
        sqlx::query_scalar("SELECT mirror_search_text FROM pages WHERE id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        projected,
        crate::reconciler::mirror_search_text(
            Some("Weyland Room"),
            Some(r#"["priya@example.com"]"#)
        ),
        "the migration's SQL projection drifted from the writer's"
    );

    for term in ["weyland", "priya"] {
        let hits: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH ?")
                .bind(term)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(hits, 1, "the rebuilt index missed \"{term}\"");
    }
}

/// 044 moves the search index to a row per chunk. A workspace written before it has a page-wide
/// index and chunks the old index never saw, so its backfill has to build every chunk's row itself.
#[tokio::test]
async fn the_chunk_index_migration_indexes_every_chunk_written_before_it() {
    let pool = single_conn_memory_pool().await;
    let (before_044, from_044) = MIGRATIONS.split_at(43);
    assert_eq!(from_044[0].0, "044");
    for (name, sql) in before_044 {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));
    }
    insert_test_page(
        &pool,
        TestPage {
            content_text: "a short body",
            tags_json: r#"["errands"]"#,
            ..TestPage::new("short", "Groceries")
        },
    )
    .await
    .unwrap();
    insert_test_page(&pool, TestPage::new("long", "Field notes"))
        .await
        .unwrap();
    let filler = "lorem ".repeat(3_000);
    let blocks: Vec<serde_json::Value> = ["alpha", "middle", "omega"]
        .iter()
        .map(|word| {
            serde_json::json!({
                "type": "paragraph",
                "content": [{ "type": "text", "text": format!("{word} {filler}") }]
            })
        })
        .collect();
    let body = serde_json::json!({ "type": "doc", "content": blocks }).to_string();
    crate::page_chunks::write_body(&pool, "long", &body)
        .await
        .unwrap();

    sqlx::raw_sql(from_044[0].1).execute(&pool).await.unwrap();

    let rows: Vec<(String, i64)> = sqlx::query_as(
        "SELECT s.page_id, s.row & 1048575 FROM search_rows AS s
         LEFT JOIN page_chunks AS c ON c.page_id = s.page_id AND c.chunk_id = s.chunk_id
         ORDER BY s.page_id, c.ord",
    )
    .fetch_all(&pool)
    .await
    .unwrap();
    let rows: Vec<(&str, i64)> = rows.iter().map(|(id, slot)| (id.as_str(), *slot)).collect();
    assert_eq!(
        rows,
        [
            ("long", 0),
            ("long", 1),
            ("long", 2),
            ("long", 3),
            ("short", 0),
            ("short", 1)
        ]
    );
    for (query, expected) in [
        ("alpha omega", vec!["long"]),
        ("field middle", vec!["long"]),
        ("errands short", vec!["short"]),
        ("groceries", vec!["short"]),
    ] {
        let found = crate::search::search_pages_impl(&pool, query.into(), None)
            .await
            .unwrap();
        let ids: Vec<&str> = found.results.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, expected, "{query}");
    }
    let definition: Option<String> =
        sqlx::query_scalar("SELECT definition FROM search_index_definition")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        definition, None,
        "the next open records the new definition rather than building the index twice"
    );
}

/// 012 recreates both notification tables to widen their CHECK constraints, a shape that loses
/// data when a column list drifts. Dropping either row would re-fire every delivered reminder
/// and forget every per-page lead.
#[tokio::test]
async fn the_reach_migration_keeps_reminders_and_the_fired_log() {
    let pool = single_conn_memory_pool().await;
    for (name, sql) in &MIGRATIONS[..11] {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));
    }

    sqlx::query(
        "INSERT INTO pages
         (id, title, content, content_text, status, priority, tags, sort_order, created_at, updated_at)
         VALUES ('p1', 'Standup', '{}', '', 'not_started', 0, '[]', 0, '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES ('r1', 'p1', 15, '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at, action)
         VALUES ('n1', 'p1', 's1#15', 'reminder', '2026-01-02 08:45:00', 'opened')",
    )
    .execute(&pool)
    .await
    .unwrap();

    sqlx::raw_sql(MIGRATIONS[11].1)
        .execute(&pool)
        .await
        .unwrap();

    let lead: i64 = sqlx::query_scalar("SELECT minutes_before FROM page_reminders WHERE id = 'r1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(lead, 15, "the per-page lead did not survive the recreate");
    let logged: (String, String) =
        sqlx::query_as("SELECT schedule_id, action FROM notification_log WHERE id = 'n1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        logged,
        ("s1#15".to_string(), "opened".to_string()),
        "the dedup anchor did not survive the recreate"
    );

    // A CHECK typo would only surface on the first real write.
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES ('r2', 'p1', -2, '2026-01-01')",
    )
    .execute(&pool)
    .await
    .expect("the day-before sentinel must be storable");
    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at)
         VALUES ('n2', 'p1', 's2#10', 'suppressed', '2026-01-02 22:10:00')",
    )
    .execute(&pool)
    .await
    .expect("a quiet-hours suppression must be storable");
}

#[tokio::test]
async fn the_status_migration_brings_every_page_back_on_screen() {
    let pool = single_conn_memory_pool().await;
    for (name, sql) in &MIGRATIONS[..25] {
        sqlx::raw_sql(*sql)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("migration {name} failed: {e}"));
    }

    let saved = [
        ("cased_done", "Done", None),
        ("cased_open", "NOT_STARTED", None),
        (
            "finished_elsewhere",
            "completed",
            Some("2026-01-02T10:00:00"),
        ),
        ("unknown", "in_progress", None),
        ("fine", "done", Some("2026-01-02T10:00:00")),
    ];
    for (id, status, completed_at) in saved {
        sqlx::query(
            "INSERT INTO pages (id, title, content, content_text, status, priority, tags,
             sort_order, completed_at, created_at, updated_at)
             VALUES (?, ?, '{}', '', ?, 0, '[]', 0, ?, '2026-01-01', '2026-01-01')",
        )
        .bind(id)
        .bind(id)
        .bind(status)
        .bind(completed_at)
        .execute(&pool)
        .await
        .unwrap();
    }

    sqlx::raw_sql(MIGRATIONS[25].1)
        .execute(&pool)
        .await
        .unwrap();

    let statuses: Vec<(String, String)> =
        sqlx::query_as("SELECT id, status FROM pages ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    let expected = [
        ("cased_done", "done"),
        ("cased_open", "not_started"),
        ("fine", "done"),
        ("finished_elsewhere", "done"),
        ("unknown", "not_started"),
    ]
    .map(|(id, status)| (id.to_string(), status.to_string()));
    assert_eq!(statuses, expected);
}

#[tokio::test]
async fn fts_rebuilds_on_schema_version_mismatch() {
    // A real file: reopening a :memory: DB would start empty.
    let path = std::env::temp_dir().join(format!("pkos_fts_{}.db", uuid::Uuid::new_v4()));
    let path_str = path.to_str().unwrap().to_string();

    {
        let pool = open_pool(&path_str).await.unwrap();
        insert_test_page(
            &pool,
            TestPage {
                content_text: "needle in the haystack",
                ..TestPage::new("p1", "Findable")
            },
        )
        .await
        .unwrap();

        // A stale index, as after an FTS-touching migration.
        sqlx::query("DELETE FROM pages_fts")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("PRAGMA user_version = 0")
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
    }

    let pool = open_pool(&path_str).await.unwrap();
    let hits: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH 'needle'")
            .fetch_one(&pool)
            .await
            .unwrap();
    pool.close().await;

    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{path_str}{suffix}"));
    }

    assert_eq!(
        hits, 1,
        "FTS index was not rebuilt on schema-version mismatch"
    );
}

/// Opens a workspace file, finds "needle" on a fresh page, then empties the search index so only a
/// rebuild can find it again; `change` runs before closing. Returns the hits after reopening.
async fn needle_hits_after_reopening(change: &str) -> i64 {
    let path = std::env::temp_dir().join(format!("pkos_fts_def_{}.db", uuid::Uuid::new_v4()));
    let path_str = path.to_str().unwrap().to_string();

    {
        let pool = open_pool(&path_str).await.unwrap();
        insert_test_page(
            &pool,
            TestPage {
                content_text: "needle in the haystack",
                ..TestPage::new("p1", "Findable")
            },
        )
        .await
        .unwrap();
        sqlx::query("DELETE FROM pages_fts")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(sqlx::AssertSqlSafe(change))
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
    }

    let pool = open_pool(&path_str).await.unwrap();
    let hits: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH 'needle'")
            .fetch_one(&pool)
            .await
            .unwrap();
    pool.close().await;

    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{path_str}{suffix}"));
    }

    hits
}

#[tokio::test]
async fn a_migration_changing_what_search_indexes_rebuilds_it_without_a_version_bump() {
    let redefine_update_trigger = "
        DROP TRIGGER pages_fts_update;
        CREATE TRIGGER pages_fts_update
        AFTER UPDATE OF title, subtitle, content_text, tags, mirror_search_text ON pages BEGIN
          INSERT INTO pages_fts(pages_fts, rowid, title, subtitle, content_text, tags, mirror_search_text)
          VALUES ('delete', OLD.rowid, OLD.title, OLD.subtitle, OLD.content_text, OLD.tags, OLD.mirror_search_text);
          INSERT INTO pages_fts(rowid, title, subtitle, content_text, tags, mirror_search_text)
          VALUES (NEW.rowid, NEW.title, NEW.subtitle, NEW.content_text, NEW.tags, NEW.mirror_search_text);
        END;";

    assert_eq!(
        needle_hits_after_reopening(redefine_update_trigger).await,
        1
    );
}

#[tokio::test]
async fn an_unchanged_search_definition_is_not_rebuilt_on_open() {
    assert_eq!(needle_hits_after_reopening("SELECT 1").await, 0);
}

#[tokio::test]
async fn a_page_saved_before_line_breaks_counted_is_found_by_the_word_after_one() {
    let path = std::env::temp_dir().join(format!("pkos_breaks_{}.db", uuid::Uuid::new_v4()));
    let path_str = path.to_str().unwrap().to_string();
    let body = r#"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"one"},{"type":"hardBreak"},{"type":"text","text":"ask"}]}]}"#;
    let stamped = "2026-01-01T00:00:00Z";

    async fn state(pool: &SqlitePool) -> (String, String, i64, i64) {
        let (text, updated): (String, String) =
            sqlx::query_as("SELECT content_text, updated_at FROM pages WHERE id = 'p1'")
                .fetch_one(pool)
                .await
                .unwrap();
        let hits: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH 'ask'")
                .fetch_one(pool)
                .await
                .unwrap();
        let owned: i64 =
            sqlx::query_scalar("SELECT user_modified FROM page_sync WHERE page_id = 'p1'")
                .fetch_one(pool)
                .await
                .unwrap();
        (text, updated, hits, owned)
    }

    {
        let pool = open_pool(&path_str).await.unwrap();
        insert_test_page(
            &pool,
            TestPage {
                content_text: "oneask",
                ..TestPage::new("p1", "Notes")
            },
        )
        .await
        .unwrap();
        insert_test_page_sync_connected_at(&pool, "p1", "active", stamped)
            .await
            .unwrap();
        sqlx::query("UPDATE pages SET updated_at = ? WHERE id = 'p1'")
            .bind(stamped)
            .execute(&pool)
            .await
            .unwrap();
        crate::page_chunks::write_body(&pool, "p1", body)
            .await
            .unwrap();
        sqlx::query("PRAGMA user_version = 1")
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
    }

    let pool = open_pool(&path_str).await.unwrap();
    let after_upgrade = state(&pool).await;
    sqlx::query("UPDATE pages SET content_text = 'oneask' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    let pool = open_pool(&path_str).await.unwrap();
    let after_second_open = state(&pool).await.0;
    pool.close().await;
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{path_str}{suffix}"));
    }

    assert_eq!(
        after_upgrade,
        ("one\nask".to_string(), stamped.to_string(), 1, 0)
    );
    assert_eq!(after_second_open, "oneask", "the pass runs once");
}

// These drive `maybe_backup_before_migrations` directly: making `open_pool` see a pending
// migration means deleting the top `_sqlx_migrations` row, which forces a re-run that only
// survives an idempotent migration. The call site before `MIGRATOR.run` is not asserted.

/// An isolated temp dir, since tests run in parallel and share `std::env::temp_dir()`.
fn unique_tmp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("pkos_db14_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn migration_backup_count(backup_dir: &Path) -> usize {
    std::fs::read_dir(backup_dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| {
                    e.file_name()
                        .to_str()
                        .is_some_and(|n| n.starts_with("pre-migration-") && n.ends_with(".sqlite"))
                })
                .count()
        })
        .unwrap_or(0)
}

/// Drops the top `_sqlx_migrations` row so the workspace looks one migration behind.
async fn simulate_pending_migration(pool: &SqlitePool) {
    sqlx::query(
        "DELETE FROM _sqlx_migrations WHERE version = (SELECT MAX(version) FROM _sqlx_migrations)",
    )
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn snapshots_before_pending_migration_when_data_present() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    let path_str = path.to_str().unwrap().to_string();

    let pool = open_pool(&path_str).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Keep me"))
        .await
        .unwrap();
    simulate_pending_migration(&pool).await;

    maybe_backup_before_migrations(&pool, &path_str)
        .await
        .unwrap();
    pool.close().await;

    assert_eq!(
        migration_backup_count(&dir.join("backups")),
        1,
        "a pending migration on a workspace with data must produce a snapshot"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn snapshot_is_a_valid_restorable_copy() {
    // Recovery is the point, so the file must open as a real DB holding the data and a working FTS index.
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    let path_str = path.to_str().unwrap().to_string();

    let pool = open_pool(&path_str).await.unwrap();
    insert_test_page(
        &pool,
        TestPage {
            content_text: "needle in the haystack",
            ..TestPage::new("p1", "Keep me")
        },
    )
    .await
    .unwrap();
    simulate_pending_migration(&pool).await;
    maybe_backup_before_migrations(&pool, &path_str)
        .await
        .unwrap();
    pool.close().await;

    let snapshot = std::fs::read_dir(dir.join("backups"))
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .find(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("pre-migration-") && n.ends_with(".sqlite"))
        })
        .expect("a snapshot file");

    // No migrations, so only the copy's validity and contents are exercised.
    let restored = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(SqliteConnectOptions::new().filename(&snapshot))
        .await
        .expect("snapshot should open as a valid sqlite DB");

    let title: String = sqlx::query_scalar("SELECT title FROM pages WHERE id = 'p1'")
        .fetch_one(&restored)
        .await
        .expect("seeded page should survive in the snapshot");
    assert_eq!(title, "Keep me");

    let hits: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH 'needle'")
            .fetch_one(&restored)
            .await
            .unwrap();
    assert_eq!(
        hits, 1,
        "snapshot's FTS index should be intact and searchable"
    );

    restored.close().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn no_snapshot_when_up_to_date() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    let path_str = path.to_str().unwrap().to_string();

    let pool = open_pool(&path_str).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Data"))
        .await
        .unwrap();

    maybe_backup_before_migrations(&pool, &path_str)
        .await
        .unwrap();
    pool.close().await;

    assert_eq!(
        migration_backup_count(&dir.join("backups")),
        0,
        "no pending migration => no snapshot"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn no_snapshot_for_empty_workspace() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    let path_str = path.to_str().unwrap().to_string();

    let pool = open_pool(&path_str).await.unwrap();
    simulate_pending_migration(&pool).await;

    maybe_backup_before_migrations(&pool, &path_str)
        .await
        .unwrap();
    pool.close().await;

    assert_eq!(
        migration_backup_count(&dir.join("backups")),
        0,
        "empty workspace must not be snapshotted even with a pending migration"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_workspace_a_newer_build_migrated_names_both_versions() {
    let dir = unique_tmp_dir();
    let path_str = dir.join("workspace.sqlite").to_str().unwrap().to_string();

    let pool = open_pool(&path_str).await.unwrap();
    sqlx::query(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) \
         VALUES (9999, 'from a newer build', 1, x'00', 0)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pool.close().await;

    let opened = open_pool(&path_str).await;

    let supported = embedded_migration_max();
    assert!(
        matches!(opened, Err(AppError::TooNew { applied: 9999, supported: s }) if s == supported),
        "{opened:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_widget_open_refuses_a_workspace_one_migration_behind_and_leaves_the_file_unchanged() {
    let dir = unique_tmp_dir();
    let path_str = dir.join("workspace.sqlite").to_str().unwrap().to_string();
    let pool = open_pool(&path_str).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Keep me"))
        .await
        .unwrap();
    simulate_pending_migration(&pool).await;
    close_pool(&pool).await;
    let before = std::fs::read(&path_str).unwrap();

    let opened = open_pool_current(&path_str).await;

    assert!(matches!(opened, Err(AppError::Conflict(_))), "{opened:?}");
    assert_eq!(std::fs::read(&path_str).unwrap(), before);
    assert!(!dir.join("backups").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_widget_open_never_creates_a_missing_workspace() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");

    let opened = open_pool_current(path.to_str().unwrap()).await;

    assert!(opened.is_err());
    assert!(!path.exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_pool_open_before_a_newer_build_migrates_refuses_to_write_naming_both_versions() {
    let dir = unique_tmp_dir();
    let path_str = dir.join("workspace.sqlite").to_str().unwrap().to_string();
    let running = open_pool(&path_str).await.unwrap();
    insert_test_page(&running, TestPage::new("before", "Written before"))
        .await
        .unwrap();

    let newer = open_pool(&path_str).await.unwrap();
    sqlx::query(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) \
         VALUES (9999, 'from a newer build', 1, x'00', 0)",
    )
    .execute(&newer)
    .await
    .unwrap();
    newer.close().await;

    let written = insert_test_page(&running, TestPage::new("after", "Written after")).await;

    let supported = embedded_migration_max();
    assert!(
        matches!(written, Err(AppError::TooNew { applied: 9999, supported: s }) if s == supported),
        "{written:?}"
    );
    let pages: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pages")
        .fetch_one(&running)
        .await
        .unwrap();
    assert_eq!(pages, 1);

    running.close().await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn prune_keeps_newest_n_and_ignores_other_files() {
    let dir = unique_tmp_dir();

    for ts in [
        "20260101T000000000Z",
        "20260102T000000000Z",
        "20260103T000000000Z",
        "20260104T000000000Z",
    ] {
        std::fs::write(
            dir.join(format!("pre-migration-{ts}-v8-to-v9.sqlite")),
            b"x",
        )
        .unwrap();
    }
    std::fs::write(dir.join("pre-import-20260101T000000Z.sqlite"), b"x").unwrap();
    std::fs::write(dir.join("notes.txt"), b"x").unwrap();

    prune_migration_backups(&dir, 3);

    assert_eq!(
        migration_backup_count(&dir),
        3,
        "prune should keep exactly the newest 3 migration snapshots"
    );
    assert!(!dir
        .join("pre-migration-20260101T000000000Z-v8-to-v9.sqlite")
        .exists());
    assert!(dir
        .join("pre-migration-20260104T000000000Z-v8-to-v9.sqlite")
        .exists());
    assert!(dir.join("pre-import-20260101T000000Z.sqlite").exists());
    assert!(dir.join("notes.txt").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

// Everything above builds its schema from empty, missing the one run that can lose data: a
// database written by a released build meeting a newer migrator. `tests/fixtures/workspaces/`
// holds one real file per shipped version and the test below walks them all, so covering a new
// release means adding a file.

fn workspace_fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join("workspaces")
}

fn shipped_workspace_fixtures() -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(workspace_fixture_dir())
        .expect("workspace fixture directory")
        .map(|e| e.expect("dir entry").path())
        .filter(|p| p.extension().is_some_and(|e| e == "sqlite"))
        .collect();
    found.sort();
    found
}

/// An empty fixtures directory must fail, or the loop below would pass having checked nothing.
#[test]
fn every_shipped_version_has_a_workspace_fixture() {
    let found = shipped_workspace_fixtures();
    assert!(
        !found.is_empty(),
        "no .sqlite fixtures in {} — regenerate with `cargo test -p pikos-db \
         regenerate_shipped_workspace_fixture -- --ignored`",
        workspace_fixture_dir().display()
    );
}

#[tokio::test]
async fn a_shipped_workspace_migrates_forward_without_losing_anything() {
    for fixture in shipped_workspace_fixtures() {
        let name = fixture.file_name().unwrap().to_string_lossy().to_string();
        let dir = std::env::temp_dir().join(format!("pkos_upgrade_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("workspace.sqlite");
        std::fs::copy(&fixture, &path).expect("copy fixture");

        let pool = open_pool(path.to_str().unwrap())
            .await
            .unwrap_or_else(|e| panic!("{name} failed to open and migrate: {e:?}"));

        let count = |table: &'static str| {
            let pool = pool.clone();
            async move {
                // sql-ok: table name is a test-local literal, never user input.
                sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(format!(
                    "SELECT COUNT(*) FROM {table}"
                )))
                .fetch_one(&pool)
                .await
                .unwrap()
            }
        };

        // A migration that recreates a table is the shape that drops rows, and 011 recreates the FTS index.
        assert_eq!(count("folders").await, 2, "{name}: folders lost");
        assert_eq!(count("pages").await, 5, "{name}: pages lost");
        assert_eq!(count("page_schedules").await, 3, "{name}: schedules lost");
        assert_eq!(
            count("page_recurrence_rules").await,
            1,
            "{name}: recurrence rules lost"
        );
        assert_eq!(count("tags").await, 2, "{name}: tags lost");
        assert_eq!(count("page_tags").await, 2, "{name}: page_tags lost");
        assert_eq!(count("page_reminders").await, 1, "{name}: reminders lost");
        assert_eq!(
            count("focus_sessions").await,
            1,
            "{name}: focus sessions lost"
        );
        assert_eq!(
            count("notification_log").await,
            1,
            "{name}: notification log lost"
        );

        // Field-level survival on a page carrying every column a migration touches.
        let (title, status, completed, deleted): (String, String, Option<String>, Option<String>) =
            sqlx::query_as("SELECT title, status, completed_at, deleted_at FROM pages WHERE id = ?")
                .bind("page-done")
                .fetch_one(&pool)
                .await
                .unwrap_or_else(|e| panic!("{name}: the completed page is gone: {e:?}"));
        assert_eq!(title, "Ship the release");
        assert_eq!(status, "done");
        assert!(completed.is_some(), "{name}: completed_at cleared");
        assert!(deleted.is_none(), "{name}: a live page was soft-deleted");

        let trashed: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM pages WHERE deleted_at IS NOT NULL")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(trashed, 1, "{name}: the trashed page did not survive");

        let tables = table_names(&pool).await;
        for expected in [
            "sync_account",
            "sync_calendar",
            "page_sync",
            "completed_set",
            "skip_set",
        ] {
            assert!(
                tables.iter().any(|t| t == expected),
                "{name}: {expected} missing after upgrade; have {tables:?}"
            );
        }

        // A backfill skipping existing rows would leave every older page unfindable with every other check green.
        sqlx::query("INSERT INTO pages_fts(pages_fts) VALUES('integrity-check')")
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("{name}: pages_fts failed integrity-check: {e:?}"));
        let hits: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM pages_fts WHERE pages_fts MATCH 'tarragon'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            hits, 1,
            "{name}: a page written before the upgrade is not in the search index"
        );

        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Writes `tests/fixtures/workspaces/0.3.1.sqlite` by running the migrations that
/// version actually shipped, then seeding it. Ignored because it writes into the
/// source tree; run it once per release, with the new version's list:
///
///   cargo test -p pikos-db regenerate_shipped_workspace_fixture -- --ignored
///
/// It goes through sqlx so `_sqlx_migrations` carries a real install's bookkeeping and
/// checksums; a hand-built table there makes the next migrator refuse the file.
#[tokio::test]
#[ignore]
async fn regenerate_shipped_workspace_fixture() {
    const SHIPPED_IN_0_3_1: &[&str] = &[
        "001_initial.sql",
        "002_drop_duration_mins.sql",
        "003_tags_normalize.sql",
        "004_soft_delete.sql",
        "005_folder_soft_delete.sql",
        "006_notifications.sql",
        "007_reminder_none_sentinel.sql",
        "008_tags_nocase.sql",
        "009_tags_lowercase.sql",
    ];

    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let staged = std::env::temp_dir().join(format!("pkos_mig_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staged).unwrap();
    for name in SHIPPED_IN_0_3_1 {
        std::fs::copy(source.join(name), staged.join(name))
            .unwrap_or_else(|e| panic!("{name} is not in {}: {e}", source.display()));
    }

    let work = std::env::temp_dir().join(format!("pkos_fix_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&work).unwrap();
    let path = work.join("0.3.1.sqlite");

    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .foreign_keys(true);
    let pool = with_functions(SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(opts)
        .await
        .unwrap();

    Migrator::new(staged.as_path())
        .await
        .expect("read the staged migrations")
        .run(&pool)
        .await
        .expect("apply the 0.3.1 migrations");

    seed_shipped_workspace(&pool).await;
    // Committed, so worth reclaiming the pages SQLite leaves allocated: ~205KB down to tens of KB.
    sqlx::query("VACUUM").execute(&pool).await.unwrap();
    pool.close().await;

    let target = workspace_fixture_dir();
    std::fs::create_dir_all(&target).unwrap();
    std::fs::copy(&path, target.join("0.3.1.sqlite")).expect("write the fixture");

    let _ = std::fs::remove_dir_all(&staged);
    let _ = std::fs::remove_dir_all(&work);

    assert!(
        target.join("0.3.1.sqlite").exists(),
        "the fixture was not written"
    );
}

/// A workspace with one row of every shape a migration touches, written in the
/// 0.3.1 schema. "tarragon" appears in one page's body and nowhere else: it is
/// what proves the search index was backfilled rather than merely rebuilt empty.
async fn seed_shipped_workspace(pool: &SqlitePool) {
    let t = "2026-07-01T09:00:00";

    for (id, name, deleted) in [
        ("folder-work", "Work", None::<&str>),
        ("folder-old", "Archived", Some("2026-07-02T09:00:00")),
    ] {
        sqlx::query(
            "INSERT INTO folders (id, name, parent_id, sort_order, color, icon, created_at, updated_at, deleted_at)
             VALUES (?, ?, NULL, 0, NULL, NULL, ?, ?, ?)",
        )
        .bind(id).bind(name).bind(t).bind(t).bind(deleted)
        .execute(pool).await.unwrap();
    }

    /// One seeded page, named because a seven-wide tuple is unreadable at the call sites.
    struct SeedPage {
        id: &'static str,
        title: &'static str,
        text: &'static str,
        status: &'static str,
        completed_at: Option<&'static str>,
        deleted_at: Option<&'static str>,
        folder_id: Option<&'static str>,
    }

    let pages = [
        SeedPage {
            completed_at: None,
            deleted_at: None,
            folder_id: Some("folder-work"),
            id: "page-plain",
            status: "not_started",
            text: "A note about tarragon and butter.",
            title: "Weeknight pasta",
        },
        SeedPage {
            completed_at: Some("2026-07-03T18:00:00"),
            deleted_at: None,
            folder_id: Some("folder-work"),
            id: "page-done",
            status: "done",
            text: "Cut the tag.",
            title: "Ship the release",
        },
        SeedPage {
            completed_at: None,
            deleted_at: None,
            folder_id: None,
            id: "page-sched",
            status: "not_started",
            text: "",
            title: "Dentist",
        },
        SeedPage {
            completed_at: None,
            deleted_at: None,
            folder_id: Some("folder-work"),
            id: "page-recurring",
            status: "not_started",
            text: "",
            title: "Standup",
        },
        SeedPage {
            completed_at: None,
            deleted_at: Some("2026-07-04T10:00:00"),
            folder_id: None,
            id: "page-trashed",
            status: "not_started",
            text: "",
            title: "Abandoned draft",
        },
    ];
    for page in &pages {
        let text = page.text;
        let content = format!(
            r#"{{"type":"doc","content":[{{"type":"paragraph","content":[{{"type":"text","text":"{text}"}}]}}]}}"#
        );
        sqlx::query(
            "INSERT INTO pages (id, folder_id, title, subtitle, content, content_text, status,
                                priority, tags, sort_order, scheduled_start, scheduled_end,
                                completed_at, links, parent_id, last_opened_at, created_at,
                                updated_at, deleted_at)
             VALUES (?, ?, ?, NULL, ?, ?, ?, 0, '[]', 0, NULL, NULL, ?, NULL, NULL, NULL, ?, ?, ?)",
        )
        .bind(page.id)
        .bind(page.folder_id)
        .bind(page.title)
        .bind(&content)
        .bind(page.text)
        .bind(page.status)
        .bind(page.completed_at)
        .bind(t)
        .bind(t)
        .bind(page.deleted_at)
        .execute(pool)
        .await
        .unwrap();
    }

    for (id, page, start) in [
        ("sched-1", "page-sched", "2026-07-10T09:00:00"),
        ("sched-2", "page-recurring", "2026-07-11T09:00:00"),
        ("sched-3", "page-recurring", "2026-07-12T09:00:00"),
    ] {
        sqlx::query(
            "INSERT INTO page_schedules (id, page_id, scheduled_start, scheduled_end, timezone,
                                         rule_id, original_date, status, created_at)
             VALUES (?, ?, ?, NULL, NULL, NULL, NULL, 'scheduled', ?)",
        )
        .bind(id)
        .bind(page)
        .bind(start)
        .bind(t)
        .execute(pool)
        .await
        .unwrap();
    }

    sqlx::query(
        "INSERT INTO page_recurrence_rules (id, page_id, rrule, rrule_exdates, scheduled_start,
                                            scheduled_end, timezone, created_at)
         VALUES ('rule-1', 'page-recurring', 'FREQ=WEEKLY;BYDAY=MO', '[]', '2026-07-11T09:00:00',
                 NULL, 'Europe/London', ?)",
    )
    .bind(t)
    .execute(pool)
    .await
    .unwrap();

    for (id, name) in [("tag-work", "work"), ("tag-food", "food")] {
        sqlx::query("INSERT INTO tags (id, name, created_at) VALUES (?, ?, ?)")
            .bind(id)
            .bind(name)
            .bind(t)
            .execute(pool)
            .await
            .unwrap();
    }
    for (page, tag) in [("page-plain", "tag-food"), ("page-done", "tag-work")] {
        sqlx::query("INSERT INTO page_tags (page_id, tag_id) VALUES (?, ?)")
            .bind(page)
            .bind(tag)
            .execute(pool)
            .await
            .unwrap();
    }

    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES ('rem-1', 'page-sched', 15, ?)",
    )
    .bind(t)
    .execute(pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO focus_sessions (id, page_id, started_at, ended_at, duration_s)
         VALUES ('focus-1', 'page-plain', ?, '2026-07-01T09:25:00', 1500)",
    )
    .bind(t)
    .execute(pool)
    .await
    .unwrap();

    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at, action)
         VALUES ('notif-1', 'page-sched', 'sched-1', 'reminder', ?, NULL)",
    )
    .bind(t)
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn only_a_background_checkpointing_pool_turns_inline_checkpoints_off() {
    let dir = std::env::temp_dir().join(format!("pkos_ckpt_{}", uuid::Uuid::new_v4()));
    let setting = |pool: SqlitePool| async move {
        sqlx::query_scalar::<_, i64>("PRAGMA wal_autocheckpoint")
            .fetch_one(&pool)
            .await
            .unwrap()
    };

    let inline =
        open_pool_checkpointing(dir.join("inline.db").to_str().unwrap(), Checkpoints::Inline)
            .await
            .unwrap();
    assert_eq!(setting(inline).await, 1000);

    let background = open_pool_checkpointing(
        dir.join("background.db").to_str().unwrap(),
        Checkpoints::Background(CheckpointHooks::NONE),
    )
    .await
    .unwrap();
    assert_eq!(setting(background).await, 0);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn upgrading_drops_overrides_that_leave_their_occurrence_in_place() {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let staged = std::env::temp_dir().join(format!("pkos_mig_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staged).unwrap();
    for entry in std::fs::read_dir(&source).unwrap() {
        let name = entry.unwrap().file_name();
        if name.to_string_lossy().as_ref() < "022" {
            std::fs::copy(source.join(&name), staged.join(&name)).unwrap();
        }
    }
    let pool = with_functions(SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::from_str(":memory:")
                .unwrap()
                .foreign_keys(true),
        )
        .await
        .unwrap();
    Migrator::new(staged.as_path())
        .await
        .unwrap()
        .run(&pool)
        .await
        .unwrap();

    insert_test_page(&pool, TestPage::new("p1", "Weekly"))
        .await
        .unwrap();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, rrule_exdates, scheduled_start, scheduled_end, timezone, created_at)
         VALUES ('r1', 'p1', 'FREQ=WEEKLY', '[]', '2026-10-14T12:30:00', '2026-10-14T13:30:00',
                 'America/Los_Angeles', ?)",
    )
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();
    for (id, original, start, end) in [
        (
            "copy",
            "2026-10-21T12:30:00",
            "2026-10-21T12:30:00",
            "2026-10-21T13:30:00",
        ),
        (
            "later",
            "2026-10-28T12:30:00",
            "2026-10-28T15:00:00",
            "2026-10-28T16:00:00",
        ),
        (
            "longer",
            "2026-11-04T12:30:00",
            "2026-11-04T12:30:00",
            "2026-11-04T14:00:00",
        ),
    ] {
        sqlx::query(
            "INSERT INTO page_schedules
             (id, page_id, scheduled_start, scheduled_end, timezone, rule_id, original_date, status, created_at)
             VALUES (?, 'p1', ?, ?, 'America/Los_Angeles', 'r1', ?, 'not_started', ?)",
        )
        .bind(id)
        .bind(start)
        .bind(end)
        .bind(original)
        .bind(&now)
        .execute(&pool)
        .await
        .unwrap();
    }

    sqlx::migrate!("./migrations").run(&pool).await.unwrap();

    let left: Vec<String> =
        sqlx::query_scalar("SELECT id FROM page_schedules WHERE rule_id = 'r1' ORDER BY id")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(left, ["later", "longer"]);
    let _ = std::fs::remove_dir_all(&staged);
}

#[tokio::test]
async fn upgrading_fills_in_the_sort_inputs_of_events_already_synced() {
    use crate::sync_delta::{
        EventCore, EventSchedule, EventUpsert, ExclusiveEnd, SyncDelta, UpsertItem,
    };

    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let staged = std::env::temp_dir().join(format!("pkos_mig_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staged).unwrap();
    for entry in std::fs::read_dir(&source).unwrap() {
        let name = entry.unwrap().file_name();
        if name.to_string_lossy().as_ref() < "014" {
            std::fs::copy(source.join(&name), staged.join(&name)).unwrap();
        }
    }
    let pool = with_functions(SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::from_str(":memory:")
                .unwrap()
                .foreign_keys(true),
        )
        .await
        .unwrap();
    Migrator::new(staged.as_path())
        .await
        .unwrap()
        .run(&pool)
        .await
        .unwrap();

    crate::insert_test_folder(&pool, "f1", "Cal").await.unwrap();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('a1', 'caldav', 'Fastmail', 'basic', ?, ?)",
    )
    .bind(&now)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();
    crate::reconciler::reconcile(
        &pool,
        &crate::reconciler::ReconcileContext {
            account_id: "a1".into(),
            calendar_id: "cal".into(),
            provider: "caldav".into(),
            folder_id: "f1".into(),
            window_start: chrono::NaiveDate::MIN,
        },
        &SyncDelta {
            upserts: vec![UpsertItem::Event(EventUpsert {
                core: EventCore {
                    external_id: "/ev.ics".into(),
                    ical_uid: "uid-1".into(),
                    etag: Some("v1".into()),
                    title: "Meeting".into(),
                    description: None,
                    location: None,
                    attendees: vec![],
                },
                schedule: EventSchedule {
                    start: "2026-06-15T09:00:00".into(),
                    end: ExclusiveEnd::new(None),
                    timezone: Some("America/New_York".into()),
                },
                recurrence: None,
            })],
            ..Default::default()
        },
    )
    .await
    .unwrap();

    MIGRATOR.run(&pool).await.unwrap();

    let inputs: (bool, Option<String>) =
        sqlx::query_as("SELECT is_absolute, abs_start_utc FROM pages WHERE title = 'Meeting'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(inputs, (true, Some("2026-06-15T13:00:00Z".into())));
    let _ = std::fs::remove_dir_all(&staged);
}

#[tokio::test]
async fn gathering_statistics_never_changes_the_schema_of_an_open_workspace() {
    // A schema change under writes on other connections fails them with "no such table": the
    // statistics table has to exist before the background pass first fills it.
    let path = std::env::temp_dir().join(format!("pkos_stats_{}.db", uuid::Uuid::new_v4()));
    let path_str = path.to_str().unwrap().to_string();
    let pool = open_pool(&path_str).await.unwrap();
    let version = || async {
        sqlx::query_scalar::<_, i64>("PRAGMA schema_version")
            .fetch_one(&pool)
            .await
            .unwrap()
    };
    let before = version().await;
    gather_statistics(&pool).await.unwrap();
    let after = version().await;
    pool.close().await;
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{path_str}{suffix}"));
    }
    assert_eq!(before, after);
}

#[tokio::test]
async fn upgrading_chunks_every_page_body_once() {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    let staged = std::env::temp_dir().join(format!("pkos_mig_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staged).unwrap();
    for entry in std::fs::read_dir(&source).unwrap() {
        let name = entry.unwrap().file_name();
        if name.to_string_lossy().as_ref() < "034" {
            std::fs::copy(source.join(&name), staged.join(&name)).unwrap();
        }
    }
    let pool = single_conn_memory_pool().await;
    Migrator::new(staged.as_path())
        .await
        .unwrap()
        .run(&pool)
        .await
        .unwrap();

    let blocks: Vec<String> = (0..100)
        .map(|i| {
            format!(
                r#"{{"type":"paragraph","content":[{{"type":"text","text":"{i} {}"}}]}}"#,
                "word ".repeat(200)
            )
        })
        .collect();
    let long = format!(r#"{{"type":"doc","content":[{}]}}"#, blocks.join(","));
    insert_test_page(&pool, TestPage::new("long", "Long"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("empty", "Empty"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content = ? WHERE id = 'long'")
        .bind(&long)
        .execute(&pool)
        .await
        .unwrap();

    MIGRATOR.run(&pool).await.unwrap();

    let bodies: Vec<String> =
        sqlx::query_scalar("SELECT body FROM page_chunks WHERE page_id = 'long' ORDER BY ord")
            .fetch_all(&pool)
            .await
            .unwrap();
    let empty: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_chunks WHERE page_id = 'empty'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(bodies.len() > 1);
    assert_eq!(
        pikos_core::chunks::join_chunks(bodies.iter().map(String::as_str)),
        long
    );
    assert_eq!(empty, 0);
    let columns = column_names(&pool, "pages").await;
    assert!(!columns.iter().any(|c| c == "content"));
    let _ = std::fs::remove_dir_all(&staged);
}

// A failed open says which of its steps stopped it, since the log and the message are all there is.

#[tokio::test]
async fn a_workspace_folder_that_cannot_be_made_names_the_step_and_the_folder() {
    let dir = unique_tmp_dir();
    let blocker = dir.join("not-a-folder");
    std::fs::write(&blocker, b"a file where the folder should be").unwrap();
    let path = blocker.join("workspace.sqlite");

    let err = open_pool(path.to_str().unwrap()).await.unwrap_err();

    assert_eq!(err.kind(), "Io", "{err}");
    let message = err.to_string();
    assert!(
        message.contains("creating the workspace folder"),
        "{message}"
    );
    assert!(message.contains("not-a-folder"), "{message}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_damaged_workspace_keeps_the_error_its_open_failed_with() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    std::fs::write(&path, vec![0x5A; 8192]).unwrap();

    let err = open_pool(path.to_str().unwrap()).await.unwrap_err();

    assert_eq!(err.kind(), "Corrupt", "{err}");
    assert!(
        err.to_string().contains("opening the workspace file"),
        "the probe's finding replaced the open's own error: {err}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_pre_migration_backup_that_fails_says_the_open_stopped_there() {
    let dir = unique_tmp_dir();
    let path = dir.join("workspace.sqlite");
    let path_str = path.to_str().unwrap().to_string();
    let pool = open_pool(&path_str).await.unwrap();
    insert_test_page(&pool, TestPage::new("p1", "Keep me"))
        .await
        .unwrap();
    simulate_pending_migration(&pool).await;
    std::fs::write(dir.join("backups"), b"a file where the folder should be").unwrap();

    let err = maybe_backup_before_migrations(&pool, &path_str)
        .await
        .unwrap_err();
    pool.close().await;

    assert_eq!(err.kind(), "Io", "{err}");
    let message = err.to_string();
    assert!(
        message.contains("backing up the workspace before migrating it"),
        "{message}"
    );
    assert!(message.contains("creating the backups folder"), "{message}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_step_name_keeps_a_database_errors_kind_and_code() {
    let pool = test_pool().await;
    let failed = sqlx::query("INSERT INTO folders (id) VALUES (NULL)")
        .execute(&pool)
        .await
        .unwrap_err();
    let bare = AppError::from(failed);
    let summary = bare.log_summary();

    let named = at_step(bare, "moving the furniture");

    assert_eq!(named.kind(), "Db");
    assert_eq!(named.log_summary(), summary);
    assert!(
        named.to_string().contains("moving the furniture: "),
        "{named}"
    );
}
