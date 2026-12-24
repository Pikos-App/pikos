//! `pikos export`: the workspace written out by the same builders the apps use.

use std::path::Path;

use pikos_db::error::AppResult;
use pikos_db::AppError;
use serde_json::json;
use sqlx::SqlitePool;

use crate::error::{classify, CliError};
use crate::render::print_json;

#[derive(Debug, Clone, Copy, PartialEq, Eq, clap::ValueEnum)]
pub enum Format {
    Markdown,
    Csv,
    Ics,
    Sqlite,
}

/// Write the export to `out`, refusing a path that already exists, since an unattended
/// export that replaced the previous night's copy would leave nothing to fall back on.
pub async fn export(
    pool: &SqlitePool,
    db_path: &str,
    format: Format,
    out: &Path,
    include_synced: bool,
    json: bool,
) -> Result<(), CliError> {
    if out.exists() {
        return Err(CliError::conflict(format!(
            "\"{}\" already exists; export never overwrites. Choose a new --out.",
            out.display()
        )));
    }

    if let Some(folder) = out.parent().filter(|p| !p.as_os_str().is_empty()) {
        let problem = if !folder.exists() {
            Some("doesn't exist")
        } else if !folder.is_dir() {
            Some("isn't a folder")
        } else {
            None
        };
        if let Some(problem) = problem {
            return Err(CliError::usage(format!(
                "Can't export to \"{}\": \"{}\" {problem}. Make the folder first, or choose \
                 another --out.",
                out.display(),
                folder.display()
            )));
        }
    }

    write(pool, db_path, format, out, include_synced)
        .await
        .map_err(|e| export_failed(out, e))?;

    if json {
        print_json(&json!({ "path": out }));
    } else {
        println!("{}", out.display());
    }

    Ok(())
}

/// An I/O failure names the path, which the generic mapping in [`classify`] leaves out.
fn export_failed(out: &Path, err: AppError) -> CliError {
    match &err {
        AppError::Io(io) => CliError::internal(format!(
            "Couldn't write the export to \"{}\": {}. Check you can write there, or choose \
             another --out.",
            out.display(),
            io.kind()
        )),
        _ => classify(err),
    }
}

async fn write(
    pool: &SqlitePool,
    db_path: &str,
    format: Format,
    out: &Path,
    include_synced: bool,
) -> AppResult<()> {
    match format {
        Format::Markdown => {
            let workspace_dir = Path::new(db_path).parent().unwrap_or(Path::new("."));
            let assets_dir = workspace_dir.join(pikos_db::assets::ASSET_DIR);
            pikos_db::export::write_markdown_export(pool, out, &assets_dir, include_synced).await?;
        }
        Format::Csv => {
            let csv = pikos_db::export::build_export_csv(pool, include_synced).await?;
            std::fs::write(out, csv)?;
        }
        Format::Ics => {
            let ics = pikos_db::export_ics::build_export_ics(pool, include_synced).await?;
            std::fs::write(out, ics)?;
        }
        Format::Sqlite => {
            pikos_db::export::backup_to(pool, &out.to_string_lossy()).await?;
        }
    }

    Ok(())
}
