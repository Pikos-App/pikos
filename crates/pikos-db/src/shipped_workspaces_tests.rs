//! Opens the workspace each shipped build left behind, saved by `shipped_workspace_writer_tests`, and
//! checks this build finds everything in it.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use pikos_replica::codec::FieldMap;
use pikos_replica::merge::Value as Synced;
use pikos_replica::RecordName;
use sqlx::migrate::Migrator;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row as _, SqlitePool, TypeInfo as _, ValueRef as _};

use crate::replica::two_devices::{assert_converged, send, text};
use crate::replica::{apply, manifest};
use crate::shipped_workspace_writer_tests::{other_devices_dir, workspaces_dir};
use crate::*;

static MIGRATIONS: Migrator = sqlx::migrate!("./migrations");

fn saved_in(dir: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|e| e == "sqlite"))
        .collect();
    found.sort();
    assert!(!found.is_empty(), "no workspaces in {}", dir.display());
    found
}

fn name_of(path: &Path) -> String {
    path.file_stem().unwrap().to_string_lossy().into_owned()
}

/// A folder holding a copy of a saved workspace, removed when dropped.
struct Copy(PathBuf);

impl Copy {
    fn of(saved: &Path) -> Self {
        let dir = std::env::temp_dir().join(format!("pkos_shipped_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::copy(saved, dir.join("workspace.sqlite")).unwrap();
        Self(dir)
    }

    fn path(&self) -> String {
        self.0
            .join("workspace.sqlite")
            .to_string_lossy()
            .into_owned()
    }
}

impl Drop for Copy {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn open_as_it_is(path: &str) -> SqlitePool {
    with_functions(SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false),
        )
        .await
        .unwrap()
}

async fn strings(pool: &SqlitePool, sql: &str) -> Vec<String> {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
        .fetch_all(pool)
        .await
        .unwrap_or_else(|e| panic!("{sql}: {e}"))
}

async fn applied(pool: &SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
        .fetch_one(pool)
        .await
        .unwrap()
}

/// Every row an older build stored, by table, in the columns that build had. Bodies
/// are read whole, since where they're stored has moved, and what an update derives again is left out.
struct Stored {
    columns: BTreeMap<String, Vec<String>>,
    rows: BTreeMap<String, Vec<String>>,
}

impl Stored {
    async fn read(pool: &SqlitePool) -> Self {
        let tables = strings(
            pool,
            "SELECT name FROM sqlite_master WHERE type = 'table'
             AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'pages_fts%'
             AND name NOT IN ('_sqlx_migrations', 'page_chunks', 'change_counter', 'change_writers',
                              'search_index_definition', 'search_rows', 'title_key_version')",
        )
        .await;
        let mut columns = BTreeMap::new();
        for table in tables {
            let of_table = format!(
                "SELECT name FROM pragma_table_info('{table}') WHERE name NOT IN
                 ('content', 'content_text', 'title_key', 'row_seq',
                  'seeded_description_hash_version')"
            );
            columns.insert(table, strings(pool, &of_table).await);
        }

        Self {
            rows: rows(pool, &columns).await,
            columns,
        }
    }

    async fn assert_all_in(&self, pool: &SqlitePool, when: &str) {
        let now = rows(pool, &self.columns).await;
        for (table, before) in &self.rows {
            let lost: Vec<_> = before.iter().filter(|r| !now[table].contains(r)).collect();
            let gained: Vec<_> = now[table].iter().filter(|r| !before.contains(r)).collect();
            assert!(
                before == &now[table],
                "{when}: {table} went from {lost:#?} to {gained:#?}"
            );
        }
    }
}

async fn rows(
    pool: &SqlitePool,
    columns: &BTreeMap<String, Vec<String>>,
) -> BTreeMap<String, Vec<String>> {
    let mut found = BTreeMap::new();
    for (table, columns) in columns {
        let row = columns
            .iter()
            .map(|c| format!("'{c}=' || quote(\"{c}\")"))
            .collect::<Vec<_>>()
            .join(" || ' ' || ");
        let sql = format!("SELECT {row} FROM {table} ORDER BY 1");
        found.insert(table.clone(), strings(pool, &sql).await);
    }
    found.insert("page bodies".into(), bodies(pool).await);
    found
}

async fn bodies(pool: &SqlitePool) -> Vec<String> {
    let has_body_column = !strings(
        pool,
        "SELECT name FROM pragma_table_info('pages') WHERE name = 'content'",
    )
    .await
    .is_empty();
    let body = if has_body_column {
        "content".to_string()
    } else {
        page_chunks::body_sql("pages.id")
    };

    let sql = format!("SELECT id, {body} FROM pages ORDER BY id");
    let read: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str()))
        .fetch_all(pool)
        .await
        .unwrap();
    read.into_iter()
        .map(|(id, body)| {
            let doc: serde_json::Value = serde_json::from_str(&body).unwrap();
            // A page with nothing in it was `{}` and is now one empty paragraph.
            let mut blocks = doc["content"].as_array().cloned().unwrap_or_default();
            blocks.retain(|block| *block != serde_json::json!({ "type": "paragraph" }));
            format!("{id} {}", serde_json::Value::from(blocks))
        })
        .collect()
}

async fn assert_sound(pool: &SqlitePool, when: &str) {
    assert_eq!(
        strings(pool, "PRAGMA integrity_check").await,
        ["ok"],
        "{when}"
    );
    let orphans = sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(pool)
        .await
        .unwrap();
    assert!(orphans.is_empty(), "{when}: rows point at nothing");
    sqlx::query("INSERT INTO pages_fts(pages_fts) VALUES('integrity-check')")
        .execute(pool)
        .await
        .unwrap_or_else(|e| panic!("{when}: {e}"));

    for word in ["tarragon", "saffron", "rice", "日本語"] {
        let found = search_pages_impl(pool, word.into(), Some(true))
            .await
            .unwrap();
        assert_eq!(found.results.len(), 1, "{when}: searching {word}");
    }
}

#[tokio::test]
async fn every_shipped_workspace_opens_with_everything_in_it() {
    for saved in saved_in(&workspaces_dir()) {
        let name = name_of(&saved);
        let copy = Copy::of(&saved);
        let old = open_as_it_is(&copy.path()).await;
        let before = Stored::read(&old).await;
        let images = assets::asset_paths_in(&old).await.unwrap();
        assert_eq!(images.len(), 2, "{name} was saved without its images");
        old.close().await;

        let pool = open_pool(&copy.path())
            .await
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        before.assert_all_in(&pool, &name).await;
        assert_eq!(
            assets::asset_paths_in(&pool).await.unwrap(),
            images,
            "{name}"
        );
        assert_sound(&pool, &name).await;
        close_pool(&pool).await;
    }
}

/// Each migration commits on its own, so a stopped update leaves the first few applied. The last
/// round applies them all and stops before the passes that follow them.
#[tokio::test(flavor = "multi_thread")]
async fn an_update_stopped_after_any_migration_finishes_at_the_next_open() {
    let mut updates = tokio::task::JoinSet::new();
    for saved in saved_in(&workspaces_dir()) {
        updates.spawn(async move { stop_after_each_migration(&saved).await });
    }
    updates.join_all().await;
}

async fn stop_after_each_migration(saved: &Path) {
    let untouched = Copy::of(saved);
    let old = open_as_it_is(&untouched.path()).await;
    let (from, before) = (applied(&old).await, Stored::read(&old).await);
    old.close().await;

    for stopped_after in MIGRATIONS.iter().map(|m| m.version).filter(|v| *v > from) {
        let when = format!("{} stopped after {stopped_after}", name_of(saved));
        let copy = Copy::of(saved);
        let pool = open_as_it_is(&copy.path()).await;
        let reached: Vec<_> = MIGRATIONS
            .iter()
            .filter(|m| m.version <= stopped_after)
            .cloned()
            .collect();
        Migrator::with_migrations(reached).run(&pool).await.unwrap();
        pool.close().await;

        let pool = open_pool(&copy.path())
            .await
            .unwrap_or_else(|e| panic!("{when}: {e}"));
        before.assert_all_in(&pool, &when).await;
        assert_sound(&pool, &when).await;
        close_pool(&pool).await;
    }
}

/// What the other device had uploaded, exactly as its build wrote it.
async fn sent_records(other: &SqlitePool) -> Vec<(RecordName, FieldMap)> {
    let mut records: BTreeMap<String, FieldMap> = BTreeMap::new();
    let rows = sqlx::query("SELECT name, field, value FROM sent_records")
        .fetch_all(other)
        .await
        .unwrap();
    for row in rows {
        let kind = row
            .try_get_raw("value")
            .unwrap()
            .type_info()
            .name()
            .to_owned();
        let value = match kind.as_str() {
            "NULL" => Synced::Null,
            "INTEGER" => Synced::Integer(row.get("value")),
            "REAL" => Synced::Real(row.get("value")),
            _ => Synced::Text(row.get("value")),
        };
        records
            .entry(row.get("name"))
            .or_default()
            .insert(row.get("field"), value);
    }
    records
        .into_iter()
        .map(|(name, fields)| (name.parse().unwrap(), fields))
        .collect()
}

#[tokio::test]
async fn an_updated_device_syncs_with_one_that_has_not_updated() {
    for saved in saved_in(&other_devices_dir()) {
        let name = name_of(&saved);
        let mine = Copy::of(&workspaces_dir().join(saved.file_name().unwrap()));
        let theirs = Copy::of(&saved);
        let updated = open_pool(&mine.path()).await.unwrap();
        let not_updated = open_as_it_is(&theirs.path()).await;

        let sent = sent_records(&not_updated).await;
        let applied = apply::apply(&updated, &sent).await.unwrap();
        assert_eq!(
            applied.held, 0,
            "{name}: a record from the older build waits"
        );
        not_updated.close().await;

        for (record, fields) in &sent {
            let shape = apply::shape(manifest::entity(record.entity).unwrap());
            let sends = pikos_replica::codec::keys(&shape);
            let unsent: Vec<_> = fields.keys().filter(|k| !sends.contains(k)).collect();
            assert!(
                unsent.is_empty(),
                "{name}: the older build needs {unsent:?} on {record}, which this one never sends"
            );
            assert_eq!(
                fields["fmt"],
                Synced::Integer(pikos_replica::FORMAT_VERSION.into()),
                "{name}: the older build holds every record in this build's format"
            );
        }

        let other = open_pool(&theirs.path()).await.unwrap();
        send(&updated, &other).await;
        send(&other, &updated).await;
        assert_converged(&updated, &other).await;
        for device in [&updated, &other] {
            let subtitle = "SELECT subtitle FROM pages WHERE title = 'Weeknight risotto'";
            assert_eq!(
                text(device, subtitle).await.as_deref(),
                Some("For six"),
                "{name}"
            );
            for title in ["Written before the update", "Added on the other device"] {
                let live = format!(
                    "SELECT title FROM pages WHERE title = '{title}' AND deleted_at IS NULL"
                );
                assert!(
                    text(device, &live).await.is_some(),
                    "{name}: {title} is lost"
                );
            }
        }
        close_pool(&updated).await;
        close_pool(&other).await;
    }
}
