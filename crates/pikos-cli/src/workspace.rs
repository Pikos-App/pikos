//! Finding the workspace file and deciding whether we may touch it.
//!
//! One workspace file is shared with the installed desktop app, so resolving the
//! path and gating the (one-way) schema upgrade are the two things every entry
//! point — subcommands and the MCP server alike — must do identically.

use std::path::{Path, PathBuf};

use pikos_db::{migration_versions, open_pool};
use sqlx::SqlitePool;

use crate::error::{classify, CliError};

/// Debug builds address the `.dev` workspace the dev desktop app writes, mirroring
/// `tauri.conf.dev.json`: branch work must not be able to migrate the real
/// workspace and lock the installed app out of it.
const BUNDLE_IDENTIFIER: &str = if cfg!(debug_assertions) {
    "app.pikos.desktop.dev"
} else {
    "app.pikos.desktop"
};
const DB_FILENAME: &str = "default.sqlite";

fn platform_data_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_default();
    if cfg!(target_os = "windows") {
        std::env::var("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(&home).join("AppData").join("Roaming"))
    } else if cfg!(target_os = "macos") {
        PathBuf::from(&home)
            .join("Library")
            .join("Application Support")
    } else {
        std::env::var("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(&home).join(".local").join("share"))
    }
}

pub fn resolve_db_path(override_opt: &Option<String>) -> String {
    if let Some(p) = override_opt {
        return p.clone();
    }
    platform_data_dir()
        .join(BUNDLE_IDENTIFIER)
        .join(DB_FILENAME)
        .to_string_lossy()
        .into_owned()
}

/// Every SQLite database file starts with these bytes.
const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\0";

/// A `--db` file that never was a database: an empty file, or one without SQLite's header.
/// SQLite reports the second as `NOTADB`, which [`classify`] calls damaged with restore-a-backup
/// advice; that's the right answer for the real workspace, whose file the app made, and the
/// wrong one for a mistyped path. A workspace whose header itself was overwritten reads as this
/// too, which still names the path.
fn refuse_a_file_that_is_not_a_database(path: &str) -> Result<(), CliError> {
    let mut header = [0u8; 16];
    let read = std::fs::File::open(path)
        .and_then(|mut file| std::io::Read::read(&mut file, &mut header))
        .map_err(|e| {
            CliError::workspace(format!(
                "Couldn't open \"{path}\" to read it ({}).",
                e.kind()
            ))
        })?;
    let why = if read == 0 {
        "it's empty"
    } else if &header == SQLITE_HEADER {
        return Ok(());
    } else {
        "it isn't a database file"
    };
    Err(not_a_workspace(path, why, true))
}

fn not_a_workspace(path: &str, why: &str, from_db_flag: bool) -> CliError {
    let next = if from_db_flag {
        "Check the path given to --db."
    } else {
        "Open the desktop app once to set it up."
    };
    CliError::workspace(format!("\"{path}\" isn't a Pikos workspace: {why}. {next}"))
}

/// A database with no Pikos migrations was made by something else, and opening it would run
/// every migration into it. The upgrade is one-way, and recovering the locked-out desktop app
/// means hand-editing `_sqlx_migrations`; see `pikos_db::migration_versions`.
async fn require_a_workspace_this_cli_may_open(
    path: &str,
    from_db_flag: bool,
    consented: bool,
) -> Result<(), CliError> {
    let (embedded, applied) = migration_versions(path).await.map_err(classify)?;
    let Some(applied) = applied else {
        return Err(not_a_workspace(
            path,
            "it holds a database, but not one Pikos made",
            from_db_flag,
        ));
    };
    if consented || embedded <= applied {
        return Ok(());
    }
    Err(CliError::migration_required(format!(
        "This workspace is at schema v{applied}; this Pikos CLI carries v{embedded}. \
         Upgrading is one-way — the installed Pikos app will refuse to open the workspace \
         until it is updated too. Update the app first, or re-run with --migrate."
    )))
}

/// `open_pool` runs the migrator, which fails closed (`TooNew`, mapped to `SchemaTooNew`
/// in [`classify`]) when the schema is newer than this build.
pub async fn open_workspace(
    db_override: &Option<String>,
    migrate: bool,
) -> Result<SqlitePool, CliError> {
    let path = resolve_db_path(db_override);
    if !Path::new(&path).exists() {
        return Err(CliError::workspace(format!(
            "No Pikos workspace found at \"{path}\". Open the desktop app once to create it, or pass --db."
        )));
    }
    let from_db_flag = db_override.is_some();
    if from_db_flag {
        refuse_a_file_that_is_not_a_database(&path)?;
    }
    require_a_workspace_this_cli_may_open(&path, from_db_flag, migrate).await?;
    open_pool(&path).await.map_err(classify)
}
