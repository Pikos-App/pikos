//! What a workspace holds once the process writing it is killed partway through a big write. The
//! writer is this test binary run again as a child, so the kill is a real one.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::Duration;

use sqlx::SqlitePool;

use crate::backups::{backups_dir, restore_backup, snapshot_workspace};
use crate::pool::{close_pool, open_pool};
use crate::replica::two_devices::{assert_converged, new_page};
use crate::replica::{apply, build};

const FOLDER: &str = "PIKOS_KILLED_TEST_FOLDER";
const PAGES: i64 = 600;
const BATCH: i64 = 50;
const FIRST: &str = "pre-import-first.sqlite";
const SECOND: &str = "pre-import-second.sqlite";

/// The folder a child works in, or None in an ordinary run, where the child tests do nothing.
fn child_folder() -> Option<PathBuf> {
    std::env::var_os(FOLDER).map(PathBuf::from)
}

/// Runs `test` from this file as a child in `dir`, returning once it has begun its work.
fn spawn_child(test: &str, dir: &Path) -> Child {
    let begun = dir.join("begun");
    let _ = std::fs::remove_file(&begun);
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", &format!("killed_tests::{test}")])
        .env(FOLDER, dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();

    for _ in 0..2_000 {
        if begun.exists() {
            return child;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    child.kill().unwrap();
    child.wait().unwrap();
    panic!("{test} never began");
}

fn kill_after(mut child: Child, delay: Duration) {
    std::thread::sleep(delay);
    child.kill().unwrap();
    child.wait().unwrap();
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("pkos_killed_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn path_in(dir: &Path, name: &str) -> String {
    dir.join(name).to_string_lossy().into_owned()
}

async fn add_pages(pool: &SqlitePool, title: &str) {
    for n in 0..PAGES {
        let mut page = new_page(&format!("{title} {n}"));
        page.content = crate::build_tiptap_doc(&format!("{title} {n} ").repeat(100));
        crate::create_page_impl(pool, page).await.unwrap();
    }
}

async fn count(pool: &SqlitePool, sql: &'static str) -> i64 {
    sqlx::query_scalar(sql).fetch_one(pool).await.unwrap()
}

async fn assert_undamaged(pool: &SqlitePool, when: &str) {
    let check: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(check, "ok", "{when}");
}

#[tokio::test]
async fn child_restoring_two_backups_in_turn() {
    let Some(dir) = child_folder() else { return };
    let path = path_in(&dir, "workspace.sqlite");

    std::fs::write(dir.join("begun"), "").unwrap();
    loop {
        restore_backup(&path, SECOND).await.unwrap();
        restore_backup(&path, FIRST).await.unwrap();
    }
}

#[tokio::test]
async fn a_restore_killed_partway_leaves_one_workspace_or_the_other_whole() {
    let dir = temp_dir();
    let path = path_in(&dir, "workspace.sqlite");
    std::fs::create_dir_all(backups_dir(&path)).unwrap();
    let pool = open_pool(&path).await.unwrap();
    add_pages(&pool, "First").await;
    close_pool(&pool).await;
    snapshot_workspace(&path, &backups_dir(&path).join(FIRST))
        .await
        .unwrap();
    let pool = open_pool(&path).await.unwrap();
    let device = crate::replica::start(&pool).await.unwrap().device_id;
    sqlx::query("DELETE FROM pages")
        .execute(&pool)
        .await
        .unwrap();
    add_pages(&pool, "Second").await;
    sqlx::query("DELETE FROM replica_ops")
        .execute(&pool)
        .await
        .unwrap();
    close_pool(&pool).await;
    snapshot_workspace(&path, &backups_dir(&path).join(SECOND))
        .await
        .unwrap();
    restore_backup(&path, SECOND).await.unwrap();

    for round in 0..15u64 {
        let delay = Duration::from_millis(round * 23);
        let when = format!("killed {delay:?} in");
        kill_after(
            spawn_child("child_restoring_two_backups_in_turn", &dir),
            delay,
        );

        let pool = open_pool(&path)
            .await
            .unwrap_or_else(|e| panic!("{when}: {e}"));
        assert_undamaged(&pool, &when).await;
        let first = count(
            &pool,
            "SELECT COUNT(*) FROM pages WHERE title LIKE 'First %'",
        )
        .await;
        let second = count(
            &pool,
            "SELECT COUNT(*) FROM pages WHERE title LIKE 'Second %'",
        )
        .await;
        assert!(
            (first, second) == (PAGES, 0) || (first, second) == (0, PAGES),
            "{when}: {first} pages of one workspace and {second} of the other"
        );
        let sync = crate::replica::meta(&pool).await.unwrap();
        assert!(sync.started, "{when}: sync was turned off");
        assert_eq!(sync.device_id, device, "{when}");
        let unsent = count(
            &pool,
            "SELECT COUNT(*) FROM pages WHERE id NOT IN
             (SELECT key FROM replica_ops WHERE entity = 'page' AND deleted = 0)",
        )
        .await;
        assert_eq!(unsent, 0, "{when}: pages other devices would never be sent");
        close_pool(&pool).await;

        for backup in crate::list_backups(&path).unwrap() {
            crate::verify_restorable(&path, &backup.file_name)
                .await
                .unwrap_or_else(|e| panic!("{when}: {} is offered: {e}", backup.file_name));
            let made_by_the_restore = backup.kind == crate::BackupKind::PreRestore;
            if made_by_the_restore {
                std::fs::remove_file(backups_dir(&path).join(&backup.file_name)).unwrap();
            }
        }
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// Carries every pending record from one workspace to the other in batches, each step in the order
/// the transport takes it: apply, save its place, then mark the records sent.
async fn upload(from: &SqlitePool, to: &SqlitePool) {
    loop {
        let names = build::pending(from, BATCH).await.unwrap();
        if names.is_empty() {
            return;
        }
        let built = build::build(from, &names).await.unwrap();
        let records: Vec<_> = built
            .iter()
            .map(|b| (b.name.to_string(), b.fields.clone()))
            .collect();
        apply::apply_fetched(to, &records).await.unwrap();

        let place = count(to, "SELECT COUNT(*) FROM pages").await;
        crate::replica::set_engine_state(to, place.to_string().as_bytes())
            .await
            .unwrap();

        let sent: Vec<_> = built.iter().map(|b| (b.name.clone(), b.clock)).collect();
        build::sent(from, &sent).await.unwrap();
    }
}

#[tokio::test]
async fn child_uploading_a_workspace() {
    let Some(dir) = child_folder() else { return };
    let from = open_pool(&path_in(&dir, "from.sqlite")).await.unwrap();
    let to = open_pool(&path_in(&dir, "to.sqlite")).await.unwrap();

    std::fs::write(dir.join("begun"), "").unwrap();
    upload(&from, &to).await;
}

#[tokio::test]
async fn a_first_upload_killed_over_and_over_carries_on_and_arrives_whole() {
    let dir = temp_dir();
    let (from_path, to_path) = (path_in(&dir, "from.sqlite"), path_in(&dir, "to.sqlite"));
    for path in [&from_path, &to_path] {
        let pool = open_pool(path).await.unwrap();
        crate::replica::start(&pool).await.unwrap();
        close_pool(&pool).await;
    }
    let from = open_pool(&from_path).await.unwrap();
    add_pages(&from, "Trip").await;
    close_pool(&from).await;

    let mut killed_partway = 0;
    let mut round = 0u64;
    // A slow machine sends its first batch later than twelve rounds reach.
    while round < 12 || (killed_partway == 0 && round < 200) {
        let delay = Duration::from_millis(round * 5);
        let when = format!("round {round}, killed {delay:?} in");
        kill_after(spawn_child("child_uploading_a_workspace", &dir), delay);

        let from = open_pool(&from_path).await.unwrap();
        let to = open_pool(&to_path).await.unwrap();
        assert_undamaged(&from, &when).await;
        assert_undamaged(&to, &when).await;
        let arrived = count(&to, "SELECT COUNT(*) FROM pages").await;
        let waiting = count(
            &from,
            "SELECT COUNT(*) FROM replica_ops WHERE entity = 'page'",
        )
        .await;
        let place: i64 = crate::replica::engine_state(&to)
            .await
            .unwrap()
            .map_or(0, |s| String::from_utf8(s).unwrap().parse().unwrap());
        assert!(place <= arrived, "{when}: its place is past what arrived");
        assert!(
            arrived + waiting >= PAGES,
            "{when}: {arrived} arrived and {waiting} wait"
        );
        if arrived > 0 && waiting > 0 {
            killed_partway += 1;
        }
        close_pool(&from).await;
        close_pool(&to).await;
        round += 1;
    }
    assert!(killed_partway > 0, "no kill landed partway");

    let from = open_pool(&from_path).await.unwrap();
    let to = open_pool(&to_path).await.unwrap();
    upload(&from, &to).await;
    assert_eq!(count(&to, "SELECT COUNT(*) FROM pages").await, PAGES);
    assert_converged(&from, &to).await;
    close_pool(&from).await;
    close_pool(&to).await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn child_updating_an_old_workspace() {
    let Some(dir) = child_folder() else { return };
    std::fs::write(dir.join("begun"), "").unwrap();
    open_pool(&path_in(&dir, "workspace.sqlite")).await.unwrap();
}

#[tokio::test]
async fn an_update_killed_over_and_over_finishes_and_offers_only_whole_backups() {
    let dir = temp_dir();
    let path = path_in(&dir, "workspace.sqlite");
    let saved = crate::shipped_workspace_writer_tests::workspaces_dir().join("0.3.1.sqlite");
    std::fs::copy(saved, &path).unwrap();
    let old = SqlitePool::connect(&path).await.unwrap();
    sqlx::query(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO pages (id, title, content, created_at, updated_at)
         SELECT 'extra-' || i, 'Extra ' || i, (SELECT content FROM pages WHERE title LIKE '日本語%'),
                '2026-07-01', '2026-07-01' FROM n",
    )
    .bind(PAGES)
    .execute(&old)
    .await
    .unwrap();
    let pages = count(&old, "SELECT COUNT(*) FROM pages").await;
    old.close().await;

    for round in 0..12u64 {
        let delay = Duration::from_millis(round * 10);
        kill_after(spawn_child("child_updating_an_old_workspace", &dir), delay);

        for backup in crate::list_backups(&path).unwrap() {
            crate::verify_restorable(&path, &backup.file_name)
                .await
                .unwrap_or_else(|e| {
                    panic!("killed {delay:?} in: {} is offered: {e}", backup.file_name)
                });
        }
    }

    let updated = open_pool(&path).await.unwrap();
    assert_undamaged(&updated, "after the last kill").await;
    assert_eq!(count(&updated, "SELECT COUNT(*) FROM pages").await, pages);
    close_pool(&updated).await;
    let _ = std::fs::remove_dir_all(&dir);
}
