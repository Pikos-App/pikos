//! Tauri-free pool opener and workspace bootstrap. Opens with the pragmas the app uses so
//! concurrent access is safe, runs the sqlx migrations, backfills `content_text`, and rebuilds
//! the FTS index when its definition or the derived text changes.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use pikos_recurrence::WallClock;
use sqlx::migrate::Migrator;
use sqlx::{SqliteConnection, SqlitePool};

use crate::error::{AppError, AppResult};

/// Names the step of a longer operation an error came from, so "unable to open database file"
/// reads "opening the workspace file: unable to open database file". The kind survives, and with
/// it the class and SQLite code `log_summary` reports. A step that names a file uses
/// [`AppError::io_at`] instead.
pub(crate) trait AtStep<T> {
    fn at_step(self, step: &str) -> AppResult<T>;
}

impl<T, E: Into<AppError>> AtStep<T> for Result<T, E> {
    fn at_step(self, step: &str) -> AppResult<T> {
        self.map_err(|e| at_step(e.into(), step))
    }
}

pub(crate) fn at_step(err: AppError, step: &str) -> AppError {
    let named = |message: String| format!("{step}: {message}");
    match err {
        AppError::Db(e) => AppError::Db(sqlx_at_step(e, step)),
        AppError::Io(e) => AppError::Io(std::io::Error::new(e.kind(), named(e.to_string()))),
        AppError::Corrupt(m) => AppError::Corrupt(named(m)),
        AppError::NotFound(m) => AppError::NotFound(named(m)),
        AppError::Conflict(m) => AppError::Conflict(named(m)),
        AppError::Network(m) => AppError::Network(named(m)),
        AppError::Internal(m) => AppError::Internal(named(m)),
        // Invalid is written for the person and TooNew is whole. Serde's error takes no prefix
        // without losing the position `log_summary` reads.
        other @ (AppError::Invalid(_) | AppError::Serde(_) | AppError::TooNew { .. }) => other,
    }
}

/// [`at_step`] inside a sqlx error. The ones left as they are read whole already: a closed pool,
/// a missing row, or a migration error, which names its migration.
fn sqlx_at_step(err: sqlx::Error, step: &str) -> sqlx::Error {
    match err {
        sqlx::Error::Database(inner) => sqlx::Error::Database(Box::new(DbErrorAtStep {
            step: step.to_string(),
            inner,
        })),
        sqlx::Error::Io(e) => {
            sqlx::Error::Io(std::io::Error::new(e.kind(), format!("{step}: {e}")))
        }
        sqlx::Error::Protocol(m) => sqlx::Error::Protocol(format!("{step}: {m}")),
        other => other,
    }
}

/// SQLite's error with the step in front of its text. The code, kind and message pass through,
/// so sorting a damaged file or a newer build's workspace from it works as on the bare error.
#[derive(Debug)]
struct DbErrorAtStep {
    step: String,
    inner: Box<dyn sqlx::error::DatabaseError>,
}

impl std::fmt::Display for DbErrorAtStep {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.step, self.inner)
    }
}

impl std::error::Error for DbErrorAtStep {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        Some(self.inner.as_error())
    }
}

impl sqlx::error::DatabaseError for DbErrorAtStep {
    fn message(&self) -> &str {
        self.inner.message()
    }

    fn code(&self) -> Option<std::borrow::Cow<'_, str>> {
        self.inner.code()
    }

    fn as_error(&self) -> &(dyn std::error::Error + Send + Sync + 'static) {
        self
    }

    fn as_error_mut(&mut self) -> &mut (dyn std::error::Error + Send + Sync + 'static) {
        self
    }

    fn into_error(self: Box<Self>) -> Box<dyn std::error::Error + Send + Sync + 'static> {
        self
    }

    fn kind(&self) -> sqlx::error::ErrorKind {
        self.inner.kind()
    }
}

/// The embedded migration set, run by `open_pool` and read by the pre-migration backup check.
static MIGRATOR: Migrator = sqlx::migrate!("./migrations");

/// Bump when what the app derives from a page's text changes: how `content_text` is derived, or
/// how a seeded body is built. A workspace opened at an older version gets each pass it missed and
/// an index rebuild, once. A change to the indexed columns or tokenizer needs no bump; the index
/// rebuilds when its definition changes.
const DERIVED_TEXT_VERSION: i64 = 4;

/// Ends a pre-migration snapshot's name until it is whole. A Pikos killed while writing one leaves
/// it under this name, which the list of backups passes over.
const UNFINISHED_BACKUP: &str = ".unfinished";

/// How long an unfinished snapshot goes unwritten before it counts as abandoned, not as one another
/// process, a widget say, is writing now.
const ABANDONED_AFTER: Duration = Duration::from_secs(60);

/// How many pre-migration snapshots to retain; recovery only needs the most recent few.
const MAX_MIGRATION_BACKUPS: usize = 3;

/// UTC, millisecond precision, trailing Z: the format for `created_at` and `updated_at`.
pub fn now_iso() -> String {
    crate::fresh::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

/// Local wall-clock, no timezone suffix: the format for user-facing instants date-compared
/// against the local day (`scheduled_start`, `completed_at`). Mirrors the frontend's
/// `nowLocalISO()`. UTC here would fail that comparison whenever the UTC date differs from the
/// local one, which is much of every day off-UTC.
pub fn now_local_iso() -> String {
    WallClock::timed(local_now()).format()
}

/// Today's local date, `YYYY-MM-DD`, the key occurrence dates are compared against. Local for
/// the same reason as [`now_local_iso`].
pub fn today_local() -> String {
    WallClock::all_day(local_now().date()).format()
}

/// Today's local date and the local moment, from a single reading of the clock.
///
/// The date views need the partition ("has this slipped, as of now") and the sort ("where does
/// this sit relative to now") to agree. Two clock readings a microsecond apart across a second
/// boundary can sort a page as still ahead and file it as passed.
///
/// The date half is formatted as [`today_local`] formats it, so the membership query and the
/// grouping can't land on different days.
pub fn now_local_parts() -> (String, chrono::NaiveDateTime) {
    let now = local_now();
    (WallClock::all_day(now.date()).format(), now)
}

fn local_now() -> chrono::NaiveDateTime {
    crate::fresh::now()
        .with_timezone(&chrono::Local)
        .naive_local()
}

/// The device's IANA zone. An OS zone chrono-tz can't parse falls back to UTC, since an
/// unparseable stamp is unusable by every layer that reads it.
///
/// This crate's tests pin UTC. `cfg(test)` doesn't reach a dependent crate's tests, which see
/// the real zone and must derive expectations from this function.
pub fn device_zone() -> chrono_tz::Tz {
    #[cfg(test)]
    {
        chrono_tz::Tz::UTC
    }
    #[cfg(not(test))]
    {
        static ZONE: ZoneCache = ZoneCache::new();
        ZONE.get(std::time::Instant::now(), || {
            iana_time_zone::get_timezone()
                .ok()
                .and_then(|name| name.parse().ok())
                .unwrap_or(chrono_tz::Tz::UTC)
        })
    }
}

/// A zone looked up again once it's a second old. The app outlives a flight, so it can't be kept
/// for good, and the lookup reads OS config, so it can't be made for every row of a list.
struct ZoneCache(std::sync::Mutex<Option<(std::time::Instant, chrono_tz::Tz)>>);

impl ZoneCache {
    const FRESH_FOR: std::time::Duration = std::time::Duration::from_secs(1);

    const fn new() -> Self {
        Self(std::sync::Mutex::new(None))
    }

    fn get(
        &self,
        now: std::time::Instant,
        look_up: impl FnOnce() -> chrono_tz::Tz,
    ) -> chrono_tz::Tz {
        let mut held = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some((read_at, zone)) = *held {
            let is_fresh = now.saturating_duration_since(read_at) < Self::FRESH_FOR;
            if is_fresh {
                return zone;
            }
        }

        let zone = look_up();
        *held = Some((now, zone));
        zone
    }
}

/// Highest migration version this binary carries, down-migrations ignored.
pub(crate) fn embedded_migration_max() -> i64 {
    MIGRATOR
        .iter()
        .filter(|m| !m.migration_type.is_down_migration())
        .map(|m| m.version)
        .max()
        .unwrap_or(0)
}

/// `(embedded, applied)` — the highest migration version this binary carries, and
/// the highest applied to the workspace at `path` (`None` when the file has no
/// `_sqlx_migrations` table yet).
///
/// [`open_pool`] migrates on connect, so a binary that doesn't own the workspace (the CLI
/// shares one file with the desktop app) would upgrade the schema and leave the app unable to
/// open it. Such a caller compares these two first and refuses. Never writes.
pub async fn migration_versions(path: &str) -> AppResult<(i64, Option<i64>)> {
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false)
                .busy_timeout(Duration::from_secs(5)),
        )
        .await?;

    let has_table: bool = sqlx::query_scalar::<_, i64>(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(&pool)
    .await?
        != 0;
    let applied = if has_table {
        sqlx::query_scalar::<_, Option<i64>>("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await?
    } else {
        None
    };
    pool.close().await;

    Ok((embedded_migration_max(), applied))
}

/// Close `pool` and return only once no connection to its file is left open.
///
/// `SqlitePool::close` can return with one still open: a connection handed back while it runs,
/// as one of [`open_pool`]'s background tasks does, can join the idle queue after `close` last
/// emptied it and stay open while anything holds the pool. Code that replaces or deletes the
/// file next, a restore or a wipe, closes with this instead.
pub async fn close_pool(pool: &SqlitePool) {
    pool.close().await;
    while pool.size() > 0 {
        tokio::task::yield_now().await;
        pool.close().await;
    }
}

/// Opens or creates the SQLite workspace at `path`, applies migrations, and runs first-launch
/// housekeeping.
pub async fn open_pool(path: &str) -> AppResult<SqlitePool> {
    open_pool_checkpointing(path, Checkpoints::Inline).await
}

/// Opens the workspace at `path` for a home-screen widget's refresh or tick, with none of [`open_pool`]'s work: it never creates the file, snapshots it,
/// migrates it or rebuilds its search index.
///
/// An extension has little memory and a few seconds to run, so on a large workspace iOS can kill
/// it part way through any of that work. A file whose migrations are behind this build's is
/// refused with [`AppError::Conflict`], and the app migrates it at its next launch; one ahead is
/// [`AppError::TooNew`].
pub async fn open_pool_current(path: &str) -> AppResult<SqlitePool> {
    let pool = with_functions(sqlx::sqlite::SqlitePoolOptions::new())
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false)
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
                .synchronous(sqlx::sqlite::SqliteSynchronous::Normal)
                .busy_timeout(Duration::from_secs(5))
                .foreign_keys(true),
        )
        .await
        .at_step("opening the workspace file")?;

    let has_migrations: bool = sqlx::query_scalar::<_, i64>(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(&pool)
    .await
    .at_step("reading the workspace's migrations")?
        != 0;
    let applied: Option<i64> = if has_migrations {
        sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(&pool)
            .await
            .at_step("reading the workspace's migrations")?
    } else {
        None
    };
    let supported = embedded_migration_max();

    match applied {
        Some(applied) if applied == supported => Ok(pool),
        Some(applied) if applied > supported => {
            pool.close().await;
            Err(AppError::TooNew { applied, supported })
        }
        _ => {
            pool.close().await;
            Err(AppError::Conflict(
                "Pikos has updated. Open it once to finish, then try again.".to_string(),
            ))
        }
    }
}

/// How long after opening a workspace its table statistics are brought up to date.
const STATISTICS_AFTER: Duration = Duration::from_secs(10);

/// How often a long-running process copies the write-ahead log back into the database.
const CHECKPOINT_EVERY: Duration = Duration::from_secs(30);

/// Who copies the write-ahead log back into the database file.
#[derive(Debug, Clone, Copy)]
pub enum Checkpoints {
    /// SQLite's default: whichever write takes the log past 1,000 pages does it, inline. Right for
    /// a short-lived process, which also checkpoints when it closes.
    Inline,
    /// A background task, every [`CHECKPOINT_EVERY`]. Inline checkpoints made one save in a
    /// hundred take 4 to 9 ms instead of 0.25 at 200,000 pages, and a long-running app can do the
    /// same copy where nobody is waiting on it. `PASSIVE` never blocks a writer.
    Background(CheckpointHooks),
}

/// Run around each background checkpoint. A checkpoint writes the database file, so a process
/// that watches that file for other writers sees one as an outside change unless it brackets them.
#[derive(Debug, Clone, Copy)]
pub struct CheckpointHooks {
    pub before: fn(),
    pub after: fn(),
}

impl CheckpointHooks {
    pub const NONE: Self = Self {
        before: || {},
        after: || {},
    };
}

/// One background checkpoint, inside its hooks.
pub async fn checkpoint_once(pool: &SqlitePool, hooks: CheckpointHooks) -> AppResult<()> {
    (hooks.before)();
    let result = sqlx::query("PRAGMA wal_checkpoint(PASSIVE)")
        .execute(pool)
        .await;
    (hooks.after)();
    result?;
    Ok(())
}

/// [`open_pool`], choosing who checkpoints the write-ahead log.
pub async fn open_pool_checkpointing(
    path: &str,
    checkpoints: Checkpoints,
) -> AppResult<SqlitePool> {
    let pool = open_pool_reporting_integrity(path, checkpoints).await?;
    {
        let pool = pool.clone();
        let stats_pool = pool.clone();
        tokio::spawn(async move {
            // Nothing waits on statistics: the queries that most need them name their join order.
            // They start once the app is up, since a large workspace's first sampling takes seconds.
            tokio::time::sleep(STATISTICS_AFTER).await;
            if let Err(e) = gather_statistics(&stats_pool).await {
                log::warn!("gathering table statistics failed: {e}");
            }
        });
        tokio::spawn(async move {
            if let Err(e) = crate::title_key::rekey_if_stale(&pool).await {
                log::warn!("re-keying titles failed: {e}");
            }
        });
    }
    if let Checkpoints::Background(hooks) = checkpoints {
        let pool = pool.clone();
        tokio::spawn(async move {
            let mut every = tokio::time::interval(CHECKPOINT_EVERY);
            every.tick().await;
            while !pool.is_closed() {
                every.tick().await;
                if let Err(e) = checkpoint_once(&pool, hooks).await {
                    log::warn!("background checkpoint failed: {e}");
                }
            }
        });
    }
    Ok(pool)
}

async fn open_pool_reporting_integrity(
    path: &str,
    checkpoints: Checkpoints,
) -> AppResult<SqlitePool> {
    match open_pool_inner(path, checkpoints).await {
        Ok(pool) => Ok(pool),
        Err(err) => Err(match integrity_failure(path).await {
            Some(detail) => AppError::Corrupt(format!("{detail} (the open failed with {err})")),
            None => too_new(path).await.unwrap_or(err),
        }),
    }
}

/// [`AppError::TooNew`] when the workspace at `path` has applied a migration past this build's.
async fn too_new(path: &str) -> Option<AppError> {
    let (supported, applied) = migration_versions(path).await.ok()?;
    let applied = applied.filter(|applied| *applied > supported)?;

    Some(AppError::TooNew { applied, supported })
}

/// Starts the message of a write refused by [`refuse_writes_once_migrated_past`], followed by the
/// applied and supported versions, which [`AppError`]'s `From<sqlx::Error>` reads back out.
pub(crate) const MIGRATED_PAST_MARK: &str = "pikos: migrated past this build";

/// Refuse every write on `conn` once a newer Pikos has migrated the workspace past this build.
///
/// The open refuses a newer file, but a process that opened it first, a long-lived MCP server
/// or the app, would keep writing with the old schema. So each connection checks when the pool
/// hands it out, and on a newer file installs a temp trigger on every table that aborts the
/// write. Temp triggers are per connection, cost nothing until a newer build has migrated, and
/// reach raw-SQL writers, which a check in each writer wouldn't.
///
/// A write already waiting on the migration's lock when it commits gets through: the check runs
/// before the statement, not inside it.
async fn refuse_writes_once_migrated_past(conn: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    let applied: Option<i64> = sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations")
        .fetch_one(&mut *conn)
        .await?;
    let supported = embedded_migration_max();

    let Some(applied) = applied.filter(|applied| *applied > supported) else {
        return Ok(());
    };

    let already_refusing: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM temp.sqlite_master WHERE type = 'trigger' AND name LIKE 'pikos_migrated_past_%')",
    )
    .fetch_one(&mut *conn)
    .await?;
    if already_refusing {
        return Ok(());
    }

    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .fetch_all(&mut *conn)
    .await?;
    for table in &tables {
        let quoted = table.replace('"', "\"\"");
        for op in ["INSERT", "UPDATE", "DELETE"] {
            let sql = format!(
                "CREATE TEMP TRIGGER \"pikos_migrated_past_{quoted}_{op}\" BEFORE {op} ON main.\"{quoted}\" \
                 BEGIN SELECT RAISE(ABORT, '{MIGRATED_PAST_MARK} {applied} {supported}'); END"
            );
            sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
                .execute(&mut *conn)
                .await?;
        }
    }

    Ok(())
}

/// `PRAGMA quick_check` on the file, if it can be read at all. `Some` means the workspace is
/// damaged and names how; `None` means the file is fine and the upstream error is the real one.
///
/// Every way `open_pool` can fail arrives as a sqlx error whose `Display` is a SQL fragment,
/// and the two causes want opposite answers: a damaged file is recoverable from the backups
/// directory, anything else is a bug to report. Only the file tells them apart, so this runs
/// on the failure path.
///
/// `quick_check` rather than `integrity_check`, which walks every index of a possibly large
/// workspace while the user stares at a window that won't open.
async fn integrity_failure(path: &str) -> Option<String> {
    if !std::path::Path::new(path).exists() {
        return None;
    }
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(false)
                .read_only(true),
        )
        .await
        .ok()?;

    let result = sqlx::query_scalar::<_, String>("PRAGMA quick_check")
        .fetch_one(&pool)
        .await;
    pool.close().await;

    match result {
        Ok(row) if row == "ok" => None,
        Ok(row) => Some(row),
        // On a readable file, the check failing to run means an unreadable header or page structure.
        Err(e) => Some(e.to_string()),
    }
}

/// Registers [`crate::sql_functions`] on each connection the pool opens. Any pool that runs the
/// migrations, writes pages or reads a page body needs it.
pub fn with_functions(options: sqlx::sqlite::SqlitePoolOptions) -> sqlx::sqlite::SqlitePoolOptions {
    with_functions_on(options, crate::sql_functions::Clock::System)
}

/// [`with_functions`] reading the time from `clock`.
pub fn with_functions_on(
    options: sqlx::sqlite::SqlitePoolOptions,
    clock: crate::sql_functions::Clock,
) -> sqlx::sqlite::SqlitePoolOptions {
    options.after_connect(move |conn, _| Box::pin(crate::sql_functions::register(conn, clock)))
}

/// [`open_pool`] without the background passes, for a short maintenance step that closes the pool
/// straight after: a restore fixing up the file it just put back.
pub(crate) async fn open_pool_for_maintenance(path: &str) -> AppResult<SqlitePool> {
    open_pool_inner(path, Checkpoints::Inline).await
}

async fn open_pool_inner(path: &str, checkpoints: Checkpoints) -> AppResult<SqlitePool> {
    if let Some(parent) = std::path::Path::new(path).parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| AppError::io_at("creating the workspace folder", parent, e))?;
    }

    // Before this open's own migrations have run there may be no `_sqlx_migrations` to read, and a
    // newer file fails the migrator anyway.
    let migrated = Arc::new(AtomicBool::new(false));

    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .after_connect({
            let migrated = Arc::clone(&migrated);
            move |conn, _| {
                let migrated = Arc::clone(&migrated);
                Box::pin(async move {
                    crate::sql_functions::register(conn, crate::sql_functions::Clock::System)
                        .await?;
                    if migrated.load(Ordering::Acquire) {
                        refuse_writes_once_migrated_past(conn).await?;
                    }
                    Ok(())
                })
            }
        })
        .before_acquire({
            let migrated = Arc::clone(&migrated);
            move |conn, _| {
                let migrated = Arc::clone(&migrated);
                Box::pin(async move {
                    if migrated.load(Ordering::Acquire) {
                        refuse_writes_once_migrated_past(conn).await?;
                    }
                    Ok(true)
                })
            }
        })
        .max_connections(5)
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(path)
                .create_if_missing(true)
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
                .synchronous(sqlx::sqlite::SqliteSynchronous::Normal)
                .busy_timeout(Duration::from_secs(5))
                .pragma("temp_store", "MEMORY")
                .pragma("mmap_size", "268435456")
                .pragma(
                    "wal_autocheckpoint",
                    if matches!(checkpoints, Checkpoints::Background(_)) {
                        "0"
                    } else {
                        "1000"
                    },
                )
                .foreign_keys(true),
        )
        .await
        .at_step("opening the workspace file")?;

    // Migrations are forward-only and some are lossy, so only the pre-migration file recovers a
    // bad release.
    maybe_backup_before_migrations(&pool, path).await?;

    MIGRATOR
        .run(&pool)
        .await
        .map_err(|e| AppError::Db(sqlx::Error::Migrate(Box::new(e))))?;
    migrated.store(true, Ordering::Release);

    backfill_content_text(&pool)
        .await
        .at_step("filling in the text of pages missing it")?;
    crate::changes::prune_writers(&pool)
        .await
        .at_step("pruning idle writers from the change counter")?;

    let stored: i64 = sqlx::query_scalar("PRAGMA user_version")
        .fetch_one(&pool)
        .await
        .at_step("reading the derived-text version")?;
    let definition = crate::search::index_definition(&pool)
        .await
        .at_step("reading the search index definition")?;

    let derived_text_is_stale = stored != DERIVED_TEXT_VERSION;
    let definition_changed = matches!(definition, crate::search::IndexDefinition::Changed(_));
    if derived_text_is_stale || definition_changed {
        if stored < 2 {
            rederive_line_breaks(&pool)
                .await
                .at_step("re-deriving the text of pages with line breaks")?;
        }
        if stored < 4 {
            crate::reconciler::rebuild_seeded_bodies(&pool)
                .await
                .at_step("rebuilding the bodies of pages seeded from a calendar")?;
        }

        crate::search::rebuild_index(&pool)
            .await
            .at_step("rebuilding the search index")?;
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "PRAGMA user_version = {DERIVED_TEXT_VERSION}"
        ))) // sql-ok: compile-time constant
        .execute(&pool)
        .await
        .at_step("recording the derived-text version")?;
    }

    if let crate::search::IndexDefinition::Changed(current)
    | crate::search::IndexDefinition::Unrecorded(current) = definition
    {
        crate::search::record_index_definition(&pool, &current)
            .await
            .at_step("recording the search index definition")?;
    }

    Ok(pool)
}

/// Snapshots the DB file before pending migrations. No-ops where a snapshot would be
/// pointless: a brand-new workspace, an up-to-date one, or an empty one. Shared by `open_pool`
/// so the CLI, which mutates the same file, gets the same protection.
async fn maybe_backup_before_migrations(pool: &SqlitePool, path: &str) -> AppResult<()> {
    pending_migration_backup(pool, path)
        .await
        .at_step("backing up the workspace before migrating it")
}

async fn pending_migration_backup(pool: &SqlitePool, path: &str) -> AppResult<()> {
    let known_max = embedded_migration_max();

    // No migrations table: the file was just created.
    let migrations_table_exists: bool = sqlx::query_scalar::<_, i64>(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations')",
    )
    .fetch_one(pool)
    .await?
        != 0;
    if !migrations_table_exists {
        return Ok(());
    }

    let applied_max: i64 =
        sqlx::query_scalar::<_, Option<i64>>("SELECT MAX(version) FROM _sqlx_migrations")
            .fetch_one(pool)
            .await?
            .unwrap_or(0);
    if applied_max >= known_max {
        return Ok(());
    }

    let has_data: bool = sqlx::query_scalar::<_, i64>(
        "SELECT EXISTS(SELECT 1 FROM pages) OR EXISTS(SELECT 1 FROM folders)",
    )
    .fetch_one(pool)
    .await?
        != 0;
    if !has_data {
        return Ok(());
    }

    backup_for_migration(pool, path, applied_max, known_max).await
}

/// `VACUUM INTO` a timestamped snapshot under `<db parent>/backups/`, then prune to the newest
/// [`MAX_MIGRATION_BACKUPS`]. Unlike a raw `fs::copy`, it is consistent with the WAL open.
async fn backup_for_migration(pool: &SqlitePool, path: &str, from: i64, to: i64) -> AppResult<()> {
    let backup_dir = Path::new(path)
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backups");
    std::fs::create_dir_all(&backup_dir)
        .map_err(|e| AppError::io_at("creating the backups folder", &backup_dir, e))?;

    // Timestamp first, with no colons, so a lexical sort is chronological for pruning.
    let ts = chrono::Utc::now().format("%Y%m%dT%H%M%S%3fZ");
    let dest = backup_dir.join(format!("pre-migration-{ts}-v{from}-to-v{to}.sqlite"));

    let unfinished = backup_dir.join(format!(
        "pre-migration-{ts}-v{from}-to-v{to}{UNFINISHED_BACKUP}"
    ));

    // VACUUM INTO's target can't be a bound parameter; escape the literal.
    let target = unfinished.to_string_lossy();
    let sql = format!("VACUUM INTO '{}'", target.replace('\'', "''"));
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .execute(pool)
        .await
        .at_step("writing the backup file")?;
    std::fs::rename(&unfinished, &dest)
        .map_err(|e| AppError::io_at("naming the finished backup", &dest, e))?;

    remove_unfinished_backups(&backup_dir);
    prune_migration_backups(&backup_dir, MAX_MIGRATION_BACKUPS);
    Ok(())
}

/// Deletes the snapshots a killed Pikos left half written, each up to the size of the workspace.
/// Best-effort, as pruning is.
fn remove_unfinished_backups(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let is_unfinished = entry
            .file_name()
            .to_string_lossy()
            .ends_with(UNFINISHED_BACKUP);
        let is_abandoned = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > ABANDONED_AFTER));
        if !(is_unfinished && is_abandoned) {
            continue;
        }

        if let Err(e) = std::fs::remove_file(entry.path()) {
            log::warn!("removing an unfinished backup failed: {:?}", e.kind());
        }
    }
}

/// Deletes all but the newest `keep` `pre-migration-*.sqlite` files in `dir`. Best-effort, as a
/// stale extra backup is harmless, but logged: a folder that never prunes keeps growing.
fn prune_migration_backups(dir: &Path, keep: usize) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) => {
            log::warn!(
                "pruning pre-migration backups: reading the folder failed: {:?}",
                e.kind()
            );
            return;
        }
    };
    let mut snaps: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("pre-migration-") && n.ends_with(".sqlite"))
        })
        .collect();
    if snaps.len() <= keep {
        return;
    }
    snaps.sort();
    for old in &snaps[..snaps.len() - keep] {
        if let Err(e) = std::fs::remove_file(old) {
            // Pikos named the file, so its name carries nothing of the person's.
            let name = old
                .file_name()
                .map(|n| n.to_string_lossy())
                .unwrap_or_default();
            log::warn!(
                "pruning pre-migration backups: removing {name} failed: {:?}",
                e.kind()
            );
        }
    }
}

/// Table statistics for the query planner, gathered when a table has none or has changed a lot
/// since, from a sample bounded by `ANALYSIS_LIMIT` rows per index. Without them the planner
/// guesses every table is the same size and joined 3,500 recurrence rules to half a million
/// pages by walking the pages: 800 ms to read the rules, against 24 ms with statistics. Sampling a
/// fresh workspace of half a million pages took 4.8 s, so a launch runs it in the background.
pub async fn gather_statistics(pool: &SqlitePool) -> AppResult<()> {
    let mut conn = pool.acquire().await?;
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "PRAGMA analysis_limit = {ANALYSIS_LIMIT}"
    ))) // sql-ok: compile-time constant
    .execute(&mut *conn)
    .await?;
    sqlx::query("PRAGMA optimize = 0x10002")
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// Rows sampled per index by `gather_statistics`: SQLite's suggested bound, enough for the planner
/// to tell a table of thousands from one of hundreds of thousands. Gathering took 0.3 s once at
/// half a million pages.
const ANALYSIS_LIMIT: u32 = 400;

/// Re-extracts plain text from the body of any page missing `content_text`.
async fn backfill_content_text(pool: &SqlitePool) -> AppResult<()> {
    let body = crate::page_chunks::body_sql("pages.id");
    // The terms of `idx_pages_untexted`, so the planner reads that index.
    // sql-ok: body_sql is built from a compile-time constant
    let sql = format!(
        "SELECT id, {body} FROM pages WHERE content_text = '' \
         AND EXISTS (SELECT 1 FROM page_chunks WHERE page_chunks.page_id = pages.id)"
    );
    let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str()))
        .fetch_all(pool)
        .await?;

    for (id, content) in &rows {
        let text = extract_text_from_tiptap(content);
        if !text.is_empty() {
            sqlx::query("UPDATE pages SET content_text = ? WHERE id = ?")
                .bind(&text)
                .bind(id)
                .execute(pool)
                .await?;
        }
    }
    Ok(())
}

/// Version 2 reads a line break inside a paragraph as one, where 1 ran the words either side
/// together. A page saved before it is re-derived from its body, trashed pages too so a restore
/// finds them, without stamping `updated_at`: nobody edited it, and it mustn't float to the top of
/// recently edited.
async fn rederive_line_breaks(pool: &SqlitePool) -> AppResult<()> {
    let body = crate::page_chunks::body_sql("pages.id");
    // sql-ok: body_sql is built from a compile-time constant
    let sql = format!(
        "SELECT id, {body} FROM pages WHERE id IN \
         (SELECT page_id FROM page_chunks WHERE body LIKE '%\"hardBreak\"%')"
    );
    let rows: Vec<(String, String)> = sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str()))
        .fetch_all(pool)
        .await?;
    let mut tx = pool.begin().await?;
    for (id, content) in &rows {
        sqlx::query("UPDATE pages SET content_text = ? WHERE id = ?")
            .bind(extract_text_from_tiptap(content))
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Plain text → a Tiptap JSON document, one paragraph per line, each web address a link — the
/// doc the editor produces for pasted text.
///
/// Paired with [`extract_text_from_tiptap`] because the round trip has to hold: the reconciler
/// hashes a seeded description through the extractor to decide whether the body is still
/// pristine, so a drifting builder would classify every synced page as user-edited. Links are
/// marks, so they leave the text alone.
pub fn build_tiptap_doc(text: &str) -> String {
    serde_json::json!({ "type": "doc", "content": text_paragraphs(text) }).to_string()
}

/// A calendar event's description → the document its page is seeded with: [`build_tiptap_doc`],
/// with each run of lines starting "- " made a bullet list. Google's converter writes a list item
/// that way, and in a plain-text description a person typed, the dashes mean the same.
pub(crate) fn build_description_doc(text: &str) -> String {
    let mut blocks = text_paragraphs(text);
    bullet_dashed_paragraphs(&mut blocks);
    serde_json::json!({ "type": "doc", "content": blocks }).to_string()
}

fn text_paragraphs(text: &str) -> Vec<serde_json::Value> {
    text.split('\n')
        .map(|line| {
            if line.is_empty() {
                serde_json::json!({ "type": "paragraph" })
            } else {
                serde_json::json!({ "type": "paragraph", "content": linked_runs(line, &[]) })
            }
        })
        .collect()
}

/// Gather each run of paragraphs whose text starts "- " into a bullet list, without the dash.
/// Returns whether anything changed.
pub(crate) fn bullet_dashed_paragraphs(blocks: &mut Vec<serde_json::Value>) -> bool {
    let mut changed = false;
    let mut out: Vec<serde_json::Value> = Vec::with_capacity(blocks.len());
    for mut block in blocks.drain(..) {
        if !strip_list_dash(&mut block) {
            out.push(block);
            continue;
        }

        changed = true;
        let item = serde_json::json!({ "type": "listItem", "content": [block] });
        match out.last_mut() {
            Some(list) if list["type"] == "bulletList" => {
                list["content"].as_array_mut().unwrap().push(item);
            }
            _ => out.push(serde_json::json!({ "type": "bulletList", "content": [item] })),
        }
    }
    *blocks = out;
    changed
}

/// Drop the leading "- " from a paragraph that starts with one. Returns whether it did.
fn strip_list_dash(block: &mut serde_json::Value) -> bool {
    if block["type"] != "paragraph" {
        return false;
    }

    let Some(runs) = block.get_mut("content").and_then(|c| c.as_array_mut()) else {
        return false;
    };
    let Some(rest) = runs
        .first()
        .and_then(|run| run["text"].as_str())
        .and_then(|text| text.strip_prefix("- "))
        .map(str::to_string)
    else {
        return false;
    };

    if rest.is_empty() {
        runs.remove(0);
    } else {
        runs[0]["text"] = rest.into();
    }
    if runs.is_empty() {
        block.as_object_mut().unwrap().remove("content");
    }
    true
}

/// Turn every web address in the document's unlinked text into a link, keeping each run's other
/// marks. Code is left as written. Returns whether anything changed.
pub(crate) fn link_addresses(node: &mut serde_json::Value) -> bool {
    if node.get("type").and_then(|t| t.as_str()) == Some("codeBlock") {
        return false;
    }
    let Some(children) = node.get_mut("content").and_then(|c| c.as_array_mut()) else {
        return false;
    };
    let mut changed = false;
    let mut out = Vec::with_capacity(children.len());
    for mut child in children.drain(..) {
        let marks: Vec<serde_json::Value> = child
            .get("marks")
            .and_then(|m| m.as_array())
            .cloned()
            .unwrap_or_default();
        let plain = !marks
            .iter()
            .any(|m| matches!(m["type"].as_str(), Some("link" | "code")));
        match child.get("text").and_then(|t| t.as_str()) {
            Some(text) if plain && !addresses(text).is_empty() => {
                out.extend(linked_runs(text, &marks));
                changed = true;
            }
            Some(_) => out.push(child),
            None => {
                changed |= link_addresses(&mut child);
                out.push(child);
            }
        }
    }
    *children = out;
    changed
}

/// `text` as text runs carrying `marks`, with a link mark added on each web address.
fn linked_runs(text: &str, marks: &[serde_json::Value]) -> Vec<serde_json::Value> {
    let run = |part: &str, href: Option<&str>| {
        let mut run_marks = marks.to_vec();
        if let Some(href) = href {
            run_marks.push(serde_json::json!({
                "type": "link",
                "attrs": {
                    "href": href,
                    "target": "_blank",
                    "rel": "noopener noreferrer nofollow",
                    "class": null,
                    "title": null,
                }
            }));
        }
        let mut node = serde_json::json!({ "type": "text", "text": part });
        if !run_marks.is_empty() {
            node["marks"] = serde_json::Value::Array(run_marks);
        }
        node
    };
    let mut runs = Vec::new();
    let mut at = 0;
    for (start, end) in addresses(text) {
        if start > at {
            runs.push(run(&text[at..start], None));
        }
        runs.push(run(&text[start..end], Some(&text[start..end])));
        at = end;
    }
    if at < text.len() {
        runs.push(run(&text[at..], None));
    }
    runs
}

/// Byte ranges of the `http://` and `https://` addresses in `text`. An address runs to the next
/// space, less closing punctuation that belongs to the sentence: a full stop, or the bracket of
/// "Join (https://…)".
fn addresses(text: &str) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut from = 0;
    while let Some(offset) = text[from..].find("http") {
        let start = from + offset;
        let rest = &text[start..];
        let scheme = ["https://", "http://"]
            .into_iter()
            .find(|s| rest.starts_with(s));
        let boundary = text[..start]
            .chars()
            .next_back()
            .is_none_or(|c| !c.is_alphanumeric());
        let (Some(scheme), true) = (scheme, boundary) else {
            from = start + "http".len();
            continue;
        };
        let mut end = start + rest.find(char::is_whitespace).unwrap_or(rest.len());
        while let Some(last) = text[start..end].chars().next_back() {
            let open = |o: char| text[start..end].matches(o).count();
            let unbalanced = match last {
                ')' => open('(') < open(')'),
                ']' => open('[') < open(']'),
                '.' | ',' | ';' | ':' | '!' | '?' | '\'' | '"' | '>' => true,
                _ => false,
            };
            if !unbalanced {
                break;
            }
            end -= last.len_utf8();
        }
        if end > start + scheme.len() {
            found.push((start, end));
        }
        from = end.max(start + scheme.len());
    }
    found
}

/// Extracts plain text from a Tiptap JSON document, mirroring the TypeScript `extractText()` so
/// `content_text` stays in sync.
pub fn extract_text_from_tiptap(content: &str) -> String {
    if content.is_empty() || content == "{}" {
        return String::new();
    }
    let doc: serde_json::Value = match serde_json::from_str(content) {
        Ok(v) => v,
        Err(_) => return String::new(),
    };
    let mut parts: Vec<String> = Vec::new();
    walk_tiptap_node(&doc, &mut parts);
    parts.join("\n").trim().to_string()
}

fn walk_tiptap_node(node: &serde_json::Value, parts: &mut Vec<String>) {
    if let Some(text) = node
        .get("text")
        .and_then(|t| t.as_str())
        .filter(|t| !t.is_empty())
    {
        parts.push(text.to_string());
        return;
    }
    // A block's children join with no separator, so a line break has to bring its own.
    if node.get("type").and_then(|t| t.as_str()) == Some("hardBreak") {
        parts.push("\n".to_string());
        return;
    }
    if node.get("type").and_then(|t| t.as_str()) == Some("pageLink") {
        parts.push(pikos_core::page_links::link_text(node).to_string());
        return;
    }

    let children = match node.get("content").and_then(|c| c.as_array()) {
        Some(arr) => arr,
        None => return,
    };

    let node_type = node.get("type").and_then(|t| t.as_str()).unwrap_or("");
    let is_block = matches!(
        node_type,
        "paragraph" | "heading" | "codeBlock" | "blockquote" | "listItem" | "taskItem"
    );

    let mut child_parts: Vec<String> = Vec::new();
    for child in children {
        walk_tiptap_node(child, &mut child_parts);
    }

    if is_block {
        parts.push(child_parts.join(""));
    } else {
        parts.extend(child_parts);
    }
}

/// In-memory pool with migrations applied, for tests. One connection, so every query hits the
/// same `:memory:` database.
#[cfg(any(test, feature = "test-support"))]
pub async fn test_pool() -> SqlitePool {
    test_pool_on(crate::sql_functions::Clock::System).await
}

/// [`test_pool`] reading the time from `clock`.
#[cfg(any(test, feature = "test-support"))]
pub async fn test_pool_on(clock: crate::sql_functions::Clock) -> SqlitePool {
    use std::str::FromStr;
    let opts = sqlx::sqlite::SqliteConnectOptions::from_str(":memory:")
        .expect("parse :memory: opts")
        .foreign_keys(true);
    let pool = with_functions_on(sqlx::sqlite::SqlitePoolOptions::new(), clock)
        .max_connections(1)
        .connect_with(opts)
        .await
        .expect("connect in-memory sqlite");
    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("apply migrations");
    pool
}

/// A real on-disk WAL pool (up to 5 connections, production pragmas) for concurrency tests.
/// The single-connection [`test_pool`] has no second writer and no WAL, so it can't reproduce
/// the `SQLITE_BUSY_SNAPSHOT` two racing writers hit. The temp file and its sidecars are deleted
/// when the returned guard drops. Not exported via `test-support`.
#[cfg(test)]
pub struct TempWalDb {
    pub pool: SqlitePool,
    path: PathBuf,
}

#[cfg(test)]
impl TempWalDb {
    pub fn path(&self) -> &std::path::Path {
        &self.path
    }
}

#[cfg(test)]
impl Drop for TempWalDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_file(self.path.with_extension("sqlite-wal"));
        let _ = std::fs::remove_file(self.path.with_extension("sqlite-shm"));
    }
}

#[cfg(test)]
pub async fn wal_test_pool() -> TempWalDb {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path =
        std::env::temp_dir().join(format!("pikos-waltest-{}-{n}.sqlite", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let pool = open_pool(path.to_str().expect("temp path is utf-8"))
        .await
        .expect("open wal test pool");
    // A new file always re-keys its titles in the background at open, ending in a commit that
    // fails a test's first read-then-write transaction with SQLITE_BUSY_SNAPSHOT if it lands
    // between the two. Hand the pool over once that pass has finished.
    let want = crate::title_key::key_version();
    loop {
        let stored: Option<String> =
            sqlx::query_scalar("SELECT version FROM title_key_version WHERE id = 1")
                .fetch_one(&pool)
                .await
                .expect("read title key version");
        if stored.as_deref() == Some(want.as_str()) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    TempWalDb { pool, path }
}

/// Test fixture for inserting a minimal `pages` row. A `content_text` becomes the body too, one
/// paragraph a line, since search reads a body from its chunks.
#[cfg(any(test, feature = "test-support"))]
#[derive(Clone)]
pub struct TestPage<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub subtitle: Option<&'a str>,
    pub content_text: &'a str,
    pub folder_id: Option<&'a str>,
    pub status: &'a str,
    pub tags_json: &'a str,
    pub scheduled_start: Option<&'a str>,
    pub scheduled_end: Option<&'a str>,
}

#[cfg(any(test, feature = "test-support"))]
impl<'a> TestPage<'a> {
    pub fn new(id: &'a str, title: &'a str) -> Self {
        TestPage {
            id,
            title,
            subtitle: None,
            content_text: "",
            folder_id: None,
            status: "not_started",
            tags_json: "[]",
            scheduled_start: None,
            scheduled_end: None,
        }
    }
}

#[cfg(any(test, feature = "test-support"))]
pub async fn insert_test_page(pool: &SqlitePool, p: TestPage<'_>) -> AppResult<()> {
    let now = now_iso();
    sqlx::query(
        "INSERT INTO pages
         (id, folder_id, title, subtitle, content_text, status, priority, tags,
          sort_order, scheduled_start, scheduled_end, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)",
    )
    .bind(p.id)
    .bind(p.folder_id)
    .bind(p.title)
    .bind(p.subtitle)
    .bind(p.content_text)
    .bind(p.status)
    .bind(p.tags_json)
    .bind(p.scheduled_start)
    .bind(p.scheduled_end)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    if !p.content_text.is_empty() {
        crate::page_chunks::write_body(pool, p.id, &build_tiptap_doc(p.content_text)).await?;
    }
    Ok(())
}

#[cfg(any(test, feature = "test-support"))]
pub async fn insert_test_folder(pool: &SqlitePool, id: &str, name: &str) -> AppResult<()> {
    let now = now_iso();
    sqlx::query(
        "INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES (?, ?, 0, ?, ?)",
    )
    .bind(id)
    .bind(name)
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(())
}

/// A connection date old enough that the synced head-floor never binds. Tests of the floor pass
/// their own.
#[cfg(any(test, feature = "test-support"))]
pub const TEST_CONNECTED_LONG_AGO: &str = "2000-01-01T00:00:00.000Z";

/// Links an existing test page to a synced calendar (a `page_sync` row), creating a shared
/// throwaway `sync_account` on first use. `sync_state` is active, detached or tombstoned.
#[cfg(any(test, feature = "test-support"))]
pub async fn insert_test_page_sync(
    pool: &SqlitePool,
    page_id: &str,
    sync_state: &str,
) -> AppResult<()> {
    insert_test_page_sync_connected_at(pool, page_id, sync_state, TEST_CONNECTED_LONG_AGO).await
}

/// [`insert_test_page_sync`] with an explicit `page_sync.created_at`, the anchor the head-floor
/// derives from. Pass the [`now_iso`] form the reconciler writes: the floor parses it as an
/// instant, so a local wall-clock string yields no floor.
#[cfg(any(test, feature = "test-support"))]
pub async fn insert_test_page_sync_connected_at(
    pool: &SqlitePool,
    page_id: &str,
    sync_state: &str,
    connected_at: &str,
) -> AppResult<()> {
    let now = now_iso();
    sqlx::query(
        "INSERT OR IGNORE INTO sync_account (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('test-acct', 'caldav', 'Test', 'basic', ?, ?)",
    )
    .bind(&now)
    .bind(&now)
    .execute(pool)
    .await?;
    sqlx::query(
        "INSERT INTO page_sync
         (id, page_id, account_id, provider, calendar_id, external_id, ical_uid, sync_state, created_at)
         VALUES (?, ?, 'test-acct', 'caldav', 'cal', ?, ?, ?, ?)",
    )
    .bind(format!("ps-{page_id}"))
    .bind(page_id)
    .bind(format!("href-{page_id}"))
    .bind(format!("uid-{page_id}"))
    .bind(sync_state)
    .bind(connected_at)
    .execute(pool)
    .await?;
    Ok(())
}

#[cfg(test)]
#[path = "pool_tests.rs"]
mod pool_tests;
