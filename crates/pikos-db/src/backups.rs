//! Reading the backups directory, and putting one back.
//!
//! `open_pool` and an import snapshot before they run, so a good copy usually exists. Restoring
//! snapshots what is there first, so a mistaken restore is undoable, and the app relaunches rather
//! than carrying on over a workspace whose every row changed under it.
//!
//! The restored workspace is built whole in a folder of its own, device sync carried over included,
//! and replaces the live one in a single transaction. Pikos killed at any moment of a restore opens
//! to the old workspace or the new one, never a mix.
//!
//! A damaged workspace can't be read to snapshot it or written through SQLite, so its files are kept
//! as they are, beside the backups but not offered as one, and the restored file takes its place.

use std::ffi::CStr;
use std::path::{Path, PathBuf};

use libsqlite3_sys as ffi;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::pool::{at_step, embedded_migration_max};

/// Why a snapshot exists, read back from the filename prefix rather than stored.
#[derive(Debug, Serialize, PartialEq, Eq, Clone, Copy, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum BackupKind {
    /// Written by `open_pool` before applying pending migrations.
    PreMigration,
    /// Written before a batch import.
    PreImport,
    /// Written by a restore, holding what the restore displaced.
    PreRestore,
}

#[derive(Debug, Serialize, PartialEq, Eq, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct BackupEntry {
    /// Filename only. Restoring takes this, never a caller-supplied path.
    pub file_name: String,
    pub kind: BackupKind,
    #[ts(type = "number")]
    pub bytes: i64,
    /// Filesystem modification time, ISO-8601. Filenames carry a timestamp in two formats, so
    /// this is the one the OS agrees with.
    pub created_at: String,
}

pub fn backups_dir(workspace_path: &str) -> PathBuf {
    Path::new(workspace_path)
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backups")
}

fn kind_of(file_name: &str) -> Option<BackupKind> {
    if file_name.starts_with("pre-migration-") {
        Some(BackupKind::PreMigration)
    } else if file_name.starts_with("pre-import-") {
        Some(BackupKind::PreImport)
    } else if file_name.starts_with("pre-restore-") {
        Some(BackupKind::PreRestore)
    } else {
        None
    }
}

/// Every snapshot beside the workspace, newest first. A missing directory is an empty list.
pub fn list_backups(workspace_path: &str) -> AppResult<Vec<BackupEntry>> {
    let dir = backups_dir(workspace_path);
    if !dir.exists() {
        return Ok(Vec::new());
    }

    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".sqlite") {
            continue;
        }
        let Some(kind) = kind_of(&name) else { continue };
        let meta = entry.metadata()?;
        let created_at = meta
            .modified()
            .ok()
            .map(chrono::DateTime::<chrono::Utc>::from)
            .map(|t| t.to_rfc3339())
            .unwrap_or_default();
        out.push(BackupEntry {
            bytes: meta.len() as i64,
            created_at,
            file_name: name,
            kind,
        });
    }

    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

/// Refuses anything that is not a plain filename in the backups directory. The value comes
/// from the frontend, and an escaping path would let a restore overwrite the workspace with
/// an arbitrary file.
fn resolve(workspace_path: &str, file_name: &str) -> AppResult<PathBuf> {
    if file_name.contains('/') || file_name.contains('\\') || file_name.contains("..") {
        return Err(AppError::Invalid(format!(
            "not a backup file name: {file_name}"
        )));
    }
    if kind_of(file_name).is_none() || !file_name.ends_with(".sqlite") {
        return Err(AppError::Invalid(format!(
            "not a Pikos backup: {file_name}"
        )));
    }
    let path = backups_dir(workspace_path).join(file_name);
    if !path.is_file() {
        return Err(AppError::NotFound(format!("no backup named {file_name}")));
    }
    Ok(path)
}

/// A candidate must open, pass `quick_check` and carry a schema this build knows. Migrations
/// only run forward, so a backup from a newer build would be migrated by nothing and the app
/// would open a workspace whose columns it cannot see.
async fn verify(path: &Path) -> AppResult<()> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false)
                .read_only(true),
        )
        .await
        .map_err(|e| AppError::Corrupt(format!("the backup could not be opened: {e}")))?;

    let check = sqlx::query_scalar::<_, String>("PRAGMA quick_check")
        .fetch_one(&pool)
        .await;
    let applied = sqlx::query_scalar::<_, Option<i64>>("SELECT MAX(version) FROM _sqlx_migrations")
        .fetch_one(&pool)
        .await;
    pool.close().await;

    match check {
        Ok(row) if row == "ok" => {}
        Ok(row) => return Err(AppError::Corrupt(format!("the backup is damaged: {row}"))),
        Err(e) => return Err(AppError::Corrupt(format!("the backup is damaged: {e}"))),
    }

    let applied = applied
        .map_err(|e| AppError::Corrupt(format!("the backup has no migration history: {e}")))?
        .unwrap_or(0);
    if applied > embedded_migration_max() {
        return Err(AppError::Invalid(
            "this backup was written by a newer version of Pikos. Update, then restore it."
                .to_string(),
        ));
    }
    Ok(())
}

/// Whether restoring would work, touching nothing, so a caller can check before closing its
/// pool: once it is gone every other command fails.
pub async fn verify_restorable(workspace_path: &str, file_name: &str) -> AppResult<()> {
    let source = resolve(workspace_path, file_name)?;
    verify(&source).await
}

/// Copies the workspace to `dest` through SQLite. A plain `fs::copy` loses the most recent
/// writes, which may still be in the write-ahead log, as closing the pool checkpoints only
/// when SQLite gets to it. `VACUUM INTO` reads through the WAL into one consistent file.
pub(crate) async fn snapshot_workspace(workspace_path: &str, dest: &Path) -> AppResult<()> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(workspace_path)
                .create_if_missing(false),
        )
        .await?;

    let sql = format!(
        "VACUUM INTO '{}'",
        dest.to_string_lossy().replace('\'', "''")
    );
    let result = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .execute(&pool)
        .await; // sql-ok: VACUUM INTO takes no bind parameter
    pool.close().await;
    result?;
    Ok(())
}

/// The restored file's counter is the backup's, behind the one anything watching has seen, so it
/// gets a new epoch. A backup from before the counter existed gets one when it migrates.
async fn renew_epoch(workspace_path: &str) -> AppResult<()> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(workspace_path)
                .create_if_missing(false),
        )
        .await?;
    let counted: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'change_counter')",
    )
    .fetch_one(&pool)
    .await?;
    if counted {
        crate::changes::new_epoch(&pool).await?;
    }
    pool.close().await;
    Ok(())
}

/// Device sync's state on the workspace a restore is about to replace, read before the file goes.
async fn sync_before_restore(workspace_path: &str) -> AppResult<Option<crate::replica::Displaced>> {
    let pool = crate::pool::with_functions(sqlx::sqlite::SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(workspace_path)
                .create_if_missing(false),
        )
        .await?;
    let carried = crate::replica::before_restore(&pool).await;
    pool.close().await;
    carried
}

/// Makes the workspace hold exactly what the database at `source` does, in one transaction through
/// SQLite's backup API. Copying or renaming a file over it isn't whole: the old write-ahead log can
/// outlive the swap and be replayed into the new file, and another process with the workspace open,
/// the MCP server say, would go on writing to a file that is gone.
async fn replace_contents(workspace_path: &str, source: &Path) -> AppResult<()> {
    let open = |options: sqlx::sqlite::SqliteConnectOptions| {
        sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options.busy_timeout(std::time::Duration::from_secs(5)))
    };
    let from = open(
        sqlx::sqlite::SqliteConnectOptions::new()
            .filename(source)
            .create_if_missing(false),
    )
    .await?;
    let into = open(
        sqlx::sqlite::SqliteConnectOptions::new()
            .filename(workspace_path)
            .create_if_missing(true)
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
            .synchronous(sqlx::sqlite::SqliteSynchronous::Full),
    )
    .await?;

    let copied = copy_database(&from, &into).await;
    from.close().await;
    into.close().await;
    copied
}

async fn copy_database(from: &sqlx::SqlitePool, into: &sqlx::SqlitePool) -> AppResult<()> {
    let mut from = from.acquire().await?;
    let mut into = into.acquire().await?;
    let mut from = from.lock_handle().await?;
    let mut into = into.lock_handle().await?;
    let source = from.as_raw_handle().as_ptr();
    let target = into.as_raw_handle().as_ptr();

    // SAFETY: both are open connections, held locked for the whole block, and "main" is a static C
    // string. `backup` is used only when it isn't null and never after `finish`, which frees it. The
    // message belongs to `target` and is copied out before anything else runs on it.
    let failure = unsafe {
        let backup = ffi::sqlite3_backup_init(target, c"main".as_ptr(), source, c"main".as_ptr());
        let finished = if backup.is_null() {
            ffi::sqlite3_errcode(target)
        } else {
            const EVERY_PAGE: std::ffi::c_int = -1;
            let stepped = ffi::sqlite3_backup_step(backup, EVERY_PAGE);
            let ended = ffi::sqlite3_backup_finish(backup);
            // A step that was only busy or locked isn't reported by `finish`.
            match stepped {
                ffi::SQLITE_DONE => ended,
                stepped => stepped,
            }
        };
        (finished != ffi::SQLITE_OK).then(|| {
            let why = CStr::from_ptr(ffi::sqlite3_errstr(finished)).to_string_lossy();
            format!("(code: {finished}) {why}")
        })
    };

    match failure {
        None => Ok(()),
        Some(why) => Err(AppError::Internal(why)),
    }
}

/// Puts `file_name` back as the workspace, after snapshotting what is there. Returns that
/// snapshot so the UI can name it.
///
/// The caller must have closed its pool: everything it has read is about to be replaced.
pub async fn restore_backup(workspace_path: &str, file_name: &str) -> AppResult<String> {
    restore_backup_reporting(workspace_path, file_name)
        .await
        .map_err(|failed| failed.error)
}

/// A restore that stopped. The workspace is exactly as the caller closed it, so it can be opened
/// again.
#[derive(Debug)]
pub struct RestoreFailed {
    /// What the restore was doing, a fixed phrase that is safe to log.
    pub step: &'static str,
    /// The cause, its message naming the step.
    pub error: AppError,
}

impl RestoreFailed {
    /// The error for a caller left with no workspace open, which only a relaunch fixes.
    pub fn needing_relaunch(self) -> AppError {
        at_step(
            self.error,
            "the restore stopped with no workspace open, so relaunch Pikos",
        )
    }

    fn at(step: &'static str) -> impl FnOnce(AppError) -> Self {
        move |error| RestoreFailed {
            step,
            error: at_step(error, step),
        }
    }

    fn io_at<'p>(step: &'static str, path: &'p Path) -> impl FnOnce(std::io::Error) -> Self + 'p {
        move |e| RestoreFailed {
            step,
            error: AppError::io_at(step, path, e),
        }
    }
}

/// [`restore_backup`], saying on failure which step stopped it, for a caller that closed its pool
/// and has to open the workspace again.
pub async fn restore_backup_reporting(
    workspace_path: &str,
    file_name: &str,
) -> Result<String, RestoreFailed> {
    let source =
        resolve(workspace_path, file_name).map_err(RestoreFailed::at(CHECKING_THE_BACKUP))?;

    restore_file_reporting(workspace_path, &source).await
}

const CHECKING_THE_BACKUP: &str = "checking the backup";

/// Where a restore builds its files, inside the backups folder so that deleting all data takes a
/// killed restore's leftovers too. Listing backups passes over it.
const BUILD_FOLDER: &str = "restoring";

/// [`restore_backup_reporting`] for a backup the app wrote somewhere of its own, as the phone keeps
/// its backups as folders in Files rather than beside the workspace. The path comes from the app,
/// never from the person, so it isn't confined to the backups directory.
pub async fn restore_file_reporting(
    workspace_path: &str,
    source: &Path,
) -> Result<String, RestoreFailed> {
    verify(source)
        .await
        .map_err(RestoreFailed::at(CHECKING_THE_BACKUP))?;

    let build_dir = backups_dir(workspace_path).join(BUILD_FOLDER);
    let making_the_folder = "creating the folder a restore is built in";
    if build_dir.exists() {
        std::fs::remove_dir_all(&build_dir)
            .map_err(RestoreFailed::io_at(making_the_folder, &build_dir))?;
    }
    std::fs::create_dir_all(&build_dir)
        .map_err(RestoreFailed::io_at(making_the_folder, &build_dir))?;

    let restored = build_and_replace(workspace_path, source, &build_dir).await;

    if let Err(e) = std::fs::remove_dir_all(&build_dir) {
        log::warn!("restore: removing the folder it was built in failed: {e}");
    }
    restored
}

async fn build_and_replace(
    workspace_path: &str,
    source: &Path,
    build_dir: &Path,
) -> Result<String, RestoreFailed> {
    let displaced = if Path::new(workspace_path).exists() {
        keep_displaced(workspace_path, build_dir).await?
    } else {
        Kept {
            file: backup_named(workspace_path, "pre-restore"),
            sync: None,
            is_damaged: false,
        }
    };

    let built = build_dir.join("workspace.sqlite");
    let built_path = built.to_string_lossy();
    std::fs::copy(source, &built).map_err(RestoreFailed::io_at("copying the backup", &built))?;
    renew_epoch(&built_path)
        .await
        .map_err(RestoreFailed::at("renewing the change counter"))?;
    if let Some(carried) = displaced.sync {
        let carrying = "carrying device sync over to the restored workspace";
        let pool = crate::pool::open_pool_for_maintenance(&built_path)
            .await
            .map_err(RestoreFailed::at(carrying))?;
        let result = crate::replica::after_restore(&pool, carried).await;
        crate::pool::close_pool(&pool).await;
        result.map_err(RestoreFailed::at(carrying))?;
    }

    let replaced = if displaced.is_damaged {
        replace_damaged_file(workspace_path, &built, build_dir).await
    } else {
        replace_contents(workspace_path, &built).await
    };
    replaced.map_err(RestoreFailed::at("replacing the workspace"))?;

    Ok(displaced.file.to_string_lossy().to_string())
}

/// What a restore keeps of the workspace it replaces.
struct Kept {
    file: PathBuf,
    /// None from a damaged workspace, even where it could still be read: whether it can is down to
    /// where the damage fell, and carried over it deletes from every device what the backup lacks.
    /// The backup's own sync state stands instead, so this device catches up from iCloud as one that
    /// was away, and the other devices keep what they have.
    sync: Option<crate::replica::Displaced>,
    is_damaged: bool,
}

fn backup_named(workspace_path: &str, prefix: &str) -> PathBuf {
    let ts = chrono::Utc::now().format("%Y%m%dT%H%M%S%3fZ");
    backups_dir(workspace_path).join(format!("{prefix}-{ts}.sqlite"))
}

async fn keep_displaced(workspace_path: &str, build_dir: &Path) -> Result<Kept, RestoreFailed> {
    let keeping = "keeping a copy of the current workspace";
    let is_damaged = is_damaged(workspace_path)
        .await
        .map_err(RestoreFailed::at("checking the current workspace"))?;
    if is_damaged {
        return Ok(Kept {
            file: keep_damaged_files(workspace_path).map_err(RestoreFailed::at(keeping))?,
            sync: None,
            is_damaged,
        });
    }

    // Named as a backup only once whole, or a kill would leave half of one on offer.
    let partial = build_dir.join("displaced.sqlite");
    let file = backup_named(workspace_path, "pre-restore");
    snapshot_workspace(workspace_path, &partial)
        .await
        .map_err(RestoreFailed::at(keeping))?;
    std::fs::rename(&partial, &file).map_err(RestoreFailed::io_at(keeping, &file))?;
    let sync = sync_before_restore(workspace_path)
        .await
        .map_err(RestoreFailed::at("reading device sync's state"))?;

    Ok(Kept {
        file,
        sync,
        is_damaged,
    })
}

/// Checked whole rather than taken from whichever read fails first, since some damage lets a
/// snapshot through. A file that is only busy isn't damaged, and is an error.
async fn is_damaged(workspace_path: &str) -> AppResult<bool> {
    let checked = quick_check(workspace_path).await;

    match checked {
        Ok(result) => Ok(result != "ok"),
        Err(AppError::Corrupt(_)) => Ok(true),
        Err(e) => Err(e),
    }
}

async fn quick_check(path: &str) -> AppResult<String> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false),
        )
        .await?;
    let result = sqlx::query_scalar::<_, String>("PRAGMA quick_check(1)")
        .fetch_one(&pool)
        .await;
    pool.close().await;

    Ok(result?)
}

/// The file and its write-ahead log, which can hold the newest writes, byte for byte.
fn keep_damaged_files(workspace_path: &str) -> AppResult<PathBuf> {
    let kept = backup_named(workspace_path, "damaged");
    for suffix in ["", "-wal"] {
        let from = PathBuf::from(format!("{workspace_path}{suffix}"));
        if from.exists() {
            std::fs::copy(&from, format!("{}{suffix}", kept.to_string_lossy()))
                .map_err(|e| AppError::io_at("copying the damaged workspace", &from, e))?;
        }
    }

    Ok(kept)
}

/// [`replace_contents`] for a workspace SQLite can't write to. The old log goes first, since SQLite
/// would replay it into the new file; killed before the rename, the workspace is still the damaged
/// one, whose files are already kept.
async fn replace_damaged_file(
    workspace_path: &str,
    built: &Path,
    build_dir: &Path,
) -> AppResult<()> {
    // One file with no log of its own, so the rename moves all of it.
    let whole = build_dir.join("whole.sqlite");
    snapshot_workspace(&built.to_string_lossy(), &whole).await?;
    std::fs::File::open(&whole)
        .and_then(|file| file.sync_all())
        .map_err(|e| AppError::io_at("writing the restored workspace to disk", &whole, e))?;

    for suffix in ["-wal", "-shm"] {
        let stale = PathBuf::from(format!("{workspace_path}{suffix}"));
        if stale.exists() {
            std::fs::remove_file(&stale)
                .map_err(|e| AppError::io_at("removing the damaged workspace's log", &stale, e))?;
        }
    }
    std::fs::rename(&whole, workspace_path).map_err(|e| {
        AppError::io_at(
            "moving the restored workspace into place",
            Path::new(workspace_path),
            e,
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A workspace directory with a real migrated database in it.
    async fn workspace() -> (PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("pkos_bk_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("workspace.sqlite");
        let path_str = path.to_string_lossy().to_string();
        let pool = crate::pool::open_pool(&path_str).await.unwrap();
        crate::insert_test_folder(&pool, "f1", "Work")
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        (dir, path_str)
    }

    /// Writes a snapshot as the app does: a plain `fs::copy` can miss the latest insert, as
    /// closing a pool doesn't synchronously fold the write-ahead log back.
    async fn snapshot(workspace_path: &str, name: &str) -> PathBuf {
        let dir = backups_dir(workspace_path);
        std::fs::create_dir_all(&dir).unwrap();
        let dest = dir.join(name);
        snapshot_workspace(workspace_path, &dest).await.unwrap();
        dest
    }

    async fn folder_count(path: &str) -> i64 {
        let pool = crate::pool::open_pool(path).await.unwrap();
        let n = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM folders")
            .fetch_one(&pool)
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        n
    }

    #[tokio::test]
    async fn an_absent_backups_directory_is_an_empty_list() {
        let (dir, path) = workspace().await;
        assert!(list_backups(&path).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn listing_reads_the_kind_out_of_the_name_and_ignores_strangers() {
        let (dir, path) = workspace().await;
        snapshot(&path, "pre-migration-20260101T000000000Z-v8-to-v9.sqlite").await;
        snapshot(&path, "pre-import-2026-01-02T00-00-00.sqlite").await;
        snapshot(&path, "pre-restore-20260103T000000000Z.sqlite").await;
        // Not ours, so a restore must never offer them.
        snapshot(&path, "holiday-photos.sqlite").await;
        std::fs::write(backups_dir(&path).join("notes.txt"), "hi").unwrap();

        let found = list_backups(&path).unwrap();
        assert_eq!(found.len(), 3, "{found:?}");
        let kinds: Vec<BackupKind> = found.iter().map(|b| b.kind).collect();
        assert!(kinds.contains(&BackupKind::PreMigration));
        assert!(kinds.contains(&BackupKind::PreImport));
        assert!(kinds.contains(&BackupKind::PreRestore));
        assert!(found.iter().all(|b| b.bytes > 0));

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The file name crosses the IPC boundary; each of these would otherwise read a file outside
    /// the backups directory and overwrite the workspace.
    #[tokio::test]
    async fn a_name_that_is_a_path_is_refused() {
        let (dir, path) = workspace().await;
        for name in [
            "../../../etc/passwd",
            "pre-migration-../escape.sqlite",
            "/etc/hosts",
            "subdir/pre-migration-x.sqlite",
        ] {
            let err = restore_backup(&path, name).await.unwrap_err();
            assert_eq!(err.kind(), "Invalid", "{name} was not refused: {err}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_file_that_is_not_a_pikos_backup_is_refused() {
        let (dir, path) = workspace().await;
        snapshot(&path, "holiday-photos.sqlite").await;
        let err = restore_backup(&path, "holiday-photos.sqlite")
            .await
            .unwrap_err();
        assert_eq!(err.kind(), "Invalid");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_damaged_backup_is_refused_before_it_displaces_anything() {
        let (dir, path) = workspace().await;
        let bad = backups_dir(&path).join("pre-migration-20260101T000000000Z-v8-to-v9.sqlite");
        std::fs::create_dir_all(backups_dir(&path)).unwrap();
        std::fs::write(&bad, b"this is not a database").unwrap();

        let before = folder_count(&path).await;
        let err = restore_backup(&path, bad.file_name().unwrap().to_str().unwrap())
            .await
            .unwrap_err();

        assert_eq!(err.kind(), "Corrupt", "{err}");
        assert_eq!(
            folder_count(&path).await,
            before,
            "the workspace was changed by a restore that should have refused"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    // qa: EXP-09:3
    #[tokio::test]
    async fn restoring_puts_the_backup_back_and_keeps_what_it_displaced() {
        let (dir, path) = workspace().await;

        let backup_name = "pre-migration-20260101T000000000Z-v8-to-v9.sqlite";
        snapshot(&path, backup_name).await;
        let pool = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_folder(&pool, "f2", "Later")
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;

        let displaced = restore_backup(&path, backup_name).await.unwrap();

        let pool = crate::pool::open_pool(&path).await.unwrap();
        let folders: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM folders")
            .fetch_one(&pool)
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        assert_eq!(folders, 1, "the restored workspace is not the backup");

        let pool = crate::pool::open_pool(&displaced).await.unwrap();
        let folders: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM folders")
            .fetch_one(&pool)
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        assert_eq!(folders, 2, "the displaced workspace was not kept");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_restore_leaves_no_wal_from_the_old_database() {
        let (dir, path) = workspace().await;
        let backup_name = "pre-import-2026-01-02T00-00-00.sqlite";
        snapshot(&path, backup_name).await;

        let pool = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_folder(&pool, "f2", "Later")
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        // Written after the close: under an open pool, whether a checkpoint gets to it first is a race.
        std::fs::write(format!("{path}-wal"), b"stale").unwrap();

        restore_backup(&path, backup_name).await.unwrap();

        assert!(
            !std::path::Path::new(&format!("{path}-wal")).exists(),
            "a WAL belonging to the replaced database survived the restore"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn overwrite(path: &str, from: usize, len: usize) {
        let mut bytes = std::fs::read(path).unwrap();
        let end = (from + len).min(bytes.len());
        bytes[from..end].fill(0xA5);
        std::fs::write(path, bytes).unwrap();
    }

    #[tokio::test]
    async fn a_damaged_workspace_is_replaced_by_the_backup_and_kept_as_it_was() {
        const PAGE: usize = 4096;
        for (damage, from, len) in [
            ("no header", 0, usize::MAX / 2),
            ("four pages lost", 4 * PAGE, 4 * PAGE),
        ] {
            let (dir, path) = workspace().await;
            let backup_name = "pre-migration-20260101T000000000Z-v8-to-v9.sqlite";
            snapshot(&path, backup_name).await;
            overwrite(&path, from, len);
            let damaged = std::fs::read(&path).unwrap();
            std::fs::write(format!("{path}-wal"), b"stale").unwrap();

            let kept = restore_backup(&path, backup_name)
                .await
                .unwrap_or_else(|e| panic!("{damage}: {e}"));

            assert_eq!(folder_count(&path).await, 1, "{damage}");
            assert_eq!(std::fs::read(&kept).unwrap(), damaged, "{damage}");
            assert_eq!(
                list_backups(&path).unwrap().len(),
                1,
                "{damage}: the damaged file isn't offered as a backup"
            );
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[tokio::test]
    async fn a_restore_with_nowhere_to_build_leaves_the_workspace_alone() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, path) = workspace().await;
        let backup_name = "pre-import-2026-01-02T00-00-00.sqlite";
        snapshot(&path, backup_name).await;
        let before = folder_count(&path).await;
        let backups = backups_dir(&path);
        std::fs::set_permissions(&backups, std::fs::Permissions::from_mode(0o555)).unwrap();

        let failed = restore_backup_reporting(&path, backup_name)
            .await
            .unwrap_err();
        std::fs::set_permissions(&backups, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(failed.step, "creating the folder a restore is built in");
        assert!(
            failed.error.to_string().contains(failed.step),
            "{}",
            failed.error
        );
        assert_eq!(folder_count(&path).await, before);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_restore_that_cannot_replace_the_workspace_leaves_it_whole() {
        let (dir, path) = workspace().await;
        let backup_name = "pre-import-2026-01-02T00-00-00.sqlite";
        snapshot(&path, backup_name).await;
        let pool = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_folder(&pool, "f2", "Later")
            .await
            .unwrap();
        // Another process partway through a write of its own.
        let mut writing = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
        sqlx::query("UPDATE folders SET name = 'Renamed' WHERE id = 'f2'")
            .execute(&mut *writing)
            .await
            .unwrap();

        let failed = restore_backup_reporting(&path, backup_name)
            .await
            .unwrap_err();
        writing.commit().await.unwrap();
        crate::pool::close_pool(&pool).await;

        assert_eq!(failed.step, "replacing the workspace");
        assert_eq!(folder_count(&path).await, 2);
        assert!(!backups_dir(&path).join(BUILD_FOLDER).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The MCP server keeps the workspace open while the app restores over it.
    #[tokio::test]
    async fn a_connection_open_elsewhere_carries_on_in_the_restored_workspace() {
        let (dir, path) = workspace().await;
        let backup_name = "pre-import-2026-01-02T00-00-00.sqlite";
        snapshot(&path, backup_name).await;
        let elsewhere = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_folder(&elsewhere, "f2", "Later")
            .await
            .unwrap();

        restore_backup(&path, backup_name).await.unwrap();

        let seen: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM folders")
            .fetch_one(&elsewhere)
            .await
            .unwrap();
        assert_eq!(seen, 1);
        crate::insert_test_folder(&elsewhere, "f3", "Written after")
            .await
            .unwrap();
        crate::pool::close_pool(&elsewhere).await;
        assert_eq!(folder_count(&path).await, 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    async fn pending(path: &str) -> Vec<(String, String, bool)> {
        let pool = crate::pool::open_pool(path).await.unwrap();
        let ops = sqlx::query_as(
            "SELECT entity, key, deleted FROM replica_ops WHERE entity = 'page' ORDER BY key",
        )
        .fetch_all(&pool)
        .await
        .unwrap();
        crate::pool::close_pool(&pool).await;
        ops
    }

    #[tokio::test]
    async fn a_restore_with_sync_on_replaces_the_workspace_on_every_device() {
        let (dir, path) = workspace().await;
        let pool = crate::pool::open_pool(&path).await.unwrap();
        let device = crate::replica::start(&pool).await.unwrap().device_id;
        crate::insert_test_page(&pool, crate::TestPage::new("kept", "Groceries"))
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        snapshot(&path, "pre-import-2026-10-17T00-00-00.sqlite").await;

        let pool = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_page(
            &pool,
            crate::TestPage::new("after", "Made after the backup"),
        )
        .await
        .unwrap();
        sqlx::query("UPDATE pages SET title = 'Edited after the backup' WHERE id = 'kept'")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM replica_ops")
            .execute(&pool)
            .await
            .unwrap();
        crate::replica::set_account_user(&pool, "_alex")
            .await
            .unwrap();
        crate::replica::hold(&pool, "accountChanged").await.unwrap();
        let before = crate::replica::meta(&pool).await.unwrap();
        crate::pool::close_pool(&pool).await;

        restore_backup(&path, "pre-import-2026-10-17T00-00-00.sqlite")
            .await
            .unwrap();

        let pool = crate::pool::open_pool(&path).await.unwrap();
        let after = crate::replica::meta(&pool).await.unwrap();
        let held_for = crate::replica::held_for(&pool).await.unwrap();
        let account_user = crate::replica::account_user(&pool).await.unwrap();
        let title: String = sqlx::query_scalar("SELECT title FROM pages WHERE id = 'kept'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let built = crate::replica::build::build(
            &pool,
            &[pikos_replica::RecordName::live(
                pikos_replica::Entity::Page,
                "kept",
            )],
        )
        .await
        .unwrap();
        crate::pool::close_pool(&pool).await;
        assert_eq!(title, "Groceries");
        assert!(after.started);
        assert_eq!(after.device_id, device, "this device carries on as itself");
        assert_eq!(
            held_for.as_deref(),
            Some("accountChanged"),
            "a restore doesn't settle what iCloud waits on the person for"
        );
        assert_eq!(
            account_user.as_deref(),
            Some("_alex"),
            "nor which account it joined as"
        );
        assert!(after.hlc > before.hlc);
        assert_eq!(
            pending(&path).await,
            vec![
                ("page".to_owned(), "after".to_owned(), true),
                ("page".to_owned(), "kept".to_owned(), false),
            ],
            "the restored page goes out as a fresh write, and the page the backup lacks as removed"
        );
        let title_clock: pikos_replica::Hlc = match built[0].fields.get("title_at") {
            Some(pikos_replica::merge::Value::Text(c)) => c.parse().unwrap(),
            other => panic!("no title clock: {other:?}"),
        };
        assert!(
            title_clock > before.hlc,
            "it beats the edit made after the backup"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn restoring_over_a_damaged_workspace_deletes_nothing_from_other_devices() {
        let (dir, path) = workspace().await;
        let backup_name = "pre-import-2026-10-17T00-00-00.sqlite";
        let pool = crate::pool::open_pool(&path).await.unwrap();
        let device = crate::replica::start(&pool).await.unwrap().device_id;
        sqlx::query("DELETE FROM replica_ops")
            .execute(&pool)
            .await
            .unwrap();
        crate::pool::close_pool(&pool).await;
        snapshot(&path, backup_name).await;
        let pool = crate::pool::open_pool(&path).await.unwrap();
        crate::insert_test_page(
            &pool,
            crate::TestPage::new("after", "Made after the backup"),
        )
        .await
        .unwrap();
        crate::pool::close_pool(&pool).await;
        const FREE_PAGE_COUNT: usize = 36;
        overwrite(&path, FREE_PAGE_COUNT, 4);
        snapshot_workspace(&path, &dir.join("still-readable.sqlite"))
            .await
            .expect("damage a snapshot reads past");

        restore_backup(&path, backup_name).await.unwrap();

        let pool = crate::pool::open_pool(&path).await.unwrap();
        let after = crate::replica::meta(&pool).await.unwrap();
        crate::pool::close_pool(&pool).await;
        assert!(after.started, "sync carries on from the backup");
        assert_eq!(after.device_id, device);
        assert!(pending(&path).await.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_restore_with_sync_never_started_sends_nothing() {
        let (dir, path) = workspace().await;
        snapshot(&path, "pre-import-2026-10-17T00-00-00.sqlite").await;

        restore_backup(&path, "pre-import-2026-10-17T00-00-00.sqlite")
            .await
            .unwrap();

        assert!(pending(&path).await.is_empty());
        let pool = crate::pool::open_pool(&path).await.unwrap();
        assert!(!crate::replica::meta(&pool).await.unwrap().started);
        crate::pool::close_pool(&pool).await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
