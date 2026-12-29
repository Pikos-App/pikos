//! Images: the files page bodies show, synced as records that carry the file beside their fields.
//!
//! An image is written once under a name Pikos made and never changed, so its record is create-only
//! and has no field clocks. A device that holds the file queues it the first time a body that shows
//! it is built or arrives, and a row in `replica_clocks` marks it as queued or already in the zone,
//! so no device sends it twice. Arrival counts because the body's sender may never have had the
//! file, a copy of the page made on another device say, and after a zone move the device holding it
//! may be the only one left that can send it. A device that receives an image has it in the zone by
//! definition and never sends it back.
//!
//! An image can be shown here and not be on disk: this device removed the file before an older edit
//! that still shows it arrived. A transport hands a record over only when it changes, and an image
//! never does, so these are listed in `replica_missing_images` for the transport to ask for by name.

use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};

use pikos_replica::codec::{self, FieldMap, Record};
use pikos_replica::merge::{RowState, Value};
use pikos_replica::{Entity, Hlc, RecordName};
use sqlx::{SqliteConnection, SqlitePool};

use crate::assets::{asset_paths_in, is_pikos_asset_name, pikos_file_name};
use crate::error::AppResult;
use crate::export::collect_asset_paths;

/// Where this device keeps the workspace's images. Set at every launch, before sync runs; until it
/// is, images are neither sent nor received.
pub async fn set_assets_dir(pool: &SqlitePool, dir: &Path) -> AppResult<()> {
    sqlx::query("UPDATE replica_meta SET assets_dir = ? WHERE id = 1")
        .bind(dir.to_string_lossy())
        .execute(pool)
        .await?;
    Ok(())
}

async fn assets_dir(conn: &mut SqliteConnection) -> AppResult<Option<PathBuf>> {
    let dir: Option<String> =
        sqlx::query_scalar("SELECT assets_dir FROM replica_meta WHERE id = 1")
            .fetch_one(&mut *conn)
            .await?;
    Ok(dir.map(PathBuf::from))
}

/// Queues each image `content` shows that this device has and hasn't queued before, and lists each
/// one it lacks.
pub(crate) async fn queue_shown(
    conn: &mut SqliteConnection,
    content: &str,
    clock: Hlc,
) -> AppResult<()> {
    let Some(dir) = assets_dir(conn).await? else {
        return Ok(());
    };
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(content) else {
        return Ok(());
    };
    let mut paths = Vec::new();
    collect_asset_paths(&doc, &mut paths);

    for name in paths.iter().filter_map(|path| pikos_file_name(path)) {
        let have_it = dir.join(name).is_file();
        if !have_it {
            list_missing(conn, name).await?;
            continue;
        }

        let first_time = mark_in_zone(conn, name, clock).await?;
        if first_time {
            sqlx::query(
                "INSERT INTO replica_ops (entity, key, fields, deleted, clock) VALUES (?, ?, 0, 0, ?)
                 ON CONFLICT (entity, key) DO NOTHING",
            )
            .bind(Entity::Asset.prefix())
            .bind(name)
            .bind(clock.to_string())
            .execute(&mut *conn)
            .await?;
        }
    }
    Ok(())
}

/// Queues the images shown by the bodies of `pages`, as they are after an apply.
pub(crate) async fn queue_arrived(
    conn: &mut SqliteConnection,
    pages: &BTreeSet<String>,
    clock: Hlc,
) -> AppResult<()> {
    let body = crate::page_chunks::body_sql("pages.id");
    // sql-ok: body_sql is built from a compile-time constant
    let read_body = format!("SELECT {body} FROM pages WHERE id = ?");
    for page in pages {
        let content: Option<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(read_body.as_str()))
            .bind(page)
            .fetch_optional(&mut *conn)
            .await?;
        if let Some(content) = content {
            queue_shown(conn, &content, clock).await?;
        }
    }
    Ok(())
}

async fn list_missing(conn: &mut SqliteConnection, name: &str) -> AppResult<()> {
    sqlx::query("INSERT INTO replica_missing_images (name) VALUES (?) ON CONFLICT DO NOTHING")
        .bind(name)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// How long until an image the transport doesn't have is asked for again, and until every page is
/// read again for images no arriving edit listed. Either way round, so a clock set back since
/// doesn't hold it off.
const ASK_AGAIN_AFTER_MS: i64 = 24 * 60 * 60 * 1000;

/// The images pages here show that this device lacks and the transport should ask for now. One in
/// the holding pen is left out: [`retry_held`](super::apply::retry_held) returns those.
pub async fn missing(pool: &SqlitePool) -> AppResult<Vec<RecordName>> {
    let Some(dir) = assets_dir(&mut *pool.acquire().await?).await? else {
        return Ok(Vec::new());
    };
    let now = crate::fresh::now().timestamp_millis();
    let checked_at: Option<i64> =
        sqlx::query_scalar("SELECT images_checked_at FROM replica_meta WHERE id = 1")
            .fetch_one(pool)
            .await?;
    let is_check_due = checked_at.is_none_or(|at| (now - at).abs() >= ASK_AGAIN_AFTER_MS);
    if is_check_due {
        relist_missing(pool, &dir, now).await?;
    }

    let due: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM replica_missing_images AS missing
         WHERE (asked_at IS NULL OR abs(? - asked_at) >= ?)
           AND NOT EXISTS (SELECT 1 FROM replica_pen WHERE name = ? || ':' || missing.name)
         ORDER BY name",
    )
    .bind(now)
    .bind(ASK_AGAIN_AFTER_MS)
    .bind(Entity::Asset.prefix())
    .fetch_all(pool)
    .await?;

    Ok(due
        .into_iter()
        .filter(|name| !dir.join(name).is_file())
        .map(|name| RecordName::live(Entity::Asset, name))
        .collect())
}

/// Makes the list match what every page shows, keeping when each image was last asked for. Only
/// names listed before the read are taken off, so one that arrives during it stays.
async fn relist_missing(pool: &SqlitePool, dir: &Path, now: i64) -> AppResult<()> {
    let listed: Vec<String> = sqlx::query_scalar("SELECT name FROM replica_missing_images")
        .fetch_all(pool)
        .await?;
    let shown = asset_paths_in(pool).await?;
    let lacking: HashSet<&str> = shown
        .iter()
        .filter_map(|path| pikos_file_name(path))
        .filter(|name| !dir.join(name).is_file())
        .collect();

    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        for name in listed.iter().filter(|n| !lacking.contains(n.as_str())) {
            sqlx::query("DELETE FROM replica_missing_images WHERE name = ?")
                .bind(name)
                .execute(&mut *tx)
                .await?;
        }
        for name in &lacking {
            list_missing(&mut tx, name).await?;
        }
        sqlx::query("UPDATE replica_meta SET images_checked_at = ? WHERE id = 1")
            .bind(now)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    })
    .await
}

/// The transport answered for these images, with the file or without it.
pub async fn asked(pool: &SqlitePool, names: &[RecordName]) -> AppResult<()> {
    let keys: Vec<&str> = names.iter().map(|name| name.key.as_str()).collect();
    sqlx::query(
        "UPDATE replica_missing_images SET asked_at = ?
         WHERE name IN (SELECT value FROM json_each(?))",
    )
    .bind(crate::fresh::now().timestamp_millis())
    .bind(serde_json::json!(keys).to_string())
    .execute(pool)
    .await?;
    Ok(())
}

/// Returns whether the image wasn't marked before.
async fn mark_in_zone(conn: &mut SqliteConnection, name: &str, born: Hlc) -> AppResult<bool> {
    let inserted = sqlx::query(
        "INSERT INTO replica_clocks (entity, key, clocks) VALUES (?, ?, ?)
         ON CONFLICT (entity, key) DO NOTHING",
    )
    .bind(Entity::Asset.prefix())
    .bind(name)
    .bind(born.to_string())
    .execute(&mut *conn)
    .await?
    .rows_affected();
    Ok(inserted == 1)
}

/// The image's record with its file, or None when the file is no longer here to send.
pub(crate) async fn build(
    conn: &mut SqliteConnection,
    name: &RecordName,
) -> AppResult<Option<FieldMap>> {
    let Some(dir) = assets_dir(conn).await? else {
        return Ok(None);
    };
    let file = dir.join(&name.key);
    let sendable = is_pikos_asset_name(&name.key) && file.is_file();
    if !sendable {
        return Ok(None);
    }

    let born: Option<String> = sqlx::query_scalar(
        "SELECT substr(clocks, 1, 20) FROM replica_clocks WHERE entity = ? AND key = ?",
    )
    .bind(Entity::Asset.prefix())
    .bind(&name.key)
    .fetch_optional(&mut *conn)
    .await?;
    let born = match born {
        Some(b) => super::apply::stored_clock(&super::apply::shown(Entity::Asset, &name.key), &b)?,
        None => Hlc::ZERO,
    };
    let record = Record {
        name: name.clone(),
        row: RowState {
            born,
            fields: Vec::new(),
            tomb: None,
        },
    };
    let mut fields = codec::encode(&record, &[]);
    fields.insert(
        codec::FILE.to_owned(),
        Value::Text(file.to_string_lossy().into_owned()),
    );
    Ok(Some(fields))
}

/// Puts an arrived image in the assets folder unless it's already there. Returns whether it
/// arrived. The record's file is the transport's download, which may be gone once the apply
/// returns, so it's copied rather than kept as a path. With no folder set the apply fails, so the
/// transport fetches the record again rather than moving past an image it couldn't keep. A file
/// that can't be kept is the inner error, that image's alone: `NotFound` when the download is
/// already gone, as a held record's is, otherwise a file that can't be written.
pub(crate) async fn apply(
    conn: &mut SqliteConnection,
    record: &Record,
    map: &FieldMap,
) -> AppResult<std::io::Result<bool>> {
    // The name becomes a path here, so anything but a name Pikos makes is refused outright.
    let refused = record.name.tombstone || !is_pikos_asset_name(&record.name.key);
    if refused {
        return Ok(Ok(false));
    }
    let Some(dir) = assets_dir(conn).await? else {
        return Err(crate::error::AppError::Internal(format!(
            "no images folder set to keep {} in",
            record.name
        )));
    };

    let target = dir.join(&record.name.key);
    let arrived = if target.is_file() {
        false
    } else {
        let Some(Value::Text(download)) = map.get(codec::FILE) else {
            return Ok(Ok(false));
        };
        if let Err(e) = copy_in(Path::new(download), &target) {
            return Ok(Err(e));
        }

        true
    };
    mark_in_zone(conn, &record.name.key, record.row.born).await?;

    // A copy held from an earlier attempt is spent once the file is here, fetched again or not.
    sqlx::query("DELETE FROM replica_pen WHERE name = ?")
        .bind(record.name.to_string())
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM replica_missing_images WHERE name = ?")
        .bind(&record.name.key)
        .execute(&mut *conn)
        .await?;
    Ok(Ok(arrived))
}

/// Copies through a temporary name, so a half-written image never shows under the real one.
fn copy_in(source: &Path, target: &Path) -> std::io::Result<()> {
    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let partial = target.with_extension("part");
    let copied = std::fs::copy(source, &partial).and_then(|_| std::fs::rename(&partial, target));
    if copied.is_err() {
        // Best effort: on a full disk the leftover would hold on to the last of the room.
        let _ = std::fs::remove_file(&partial);
    }

    copied
}

/// A workspace moving into another zone, or starting over in one, has sent no images there and
/// asked for none.
pub(crate) async fn forget_sent(conn: &mut SqliteConnection) -> AppResult<()> {
    sqlx::query("DELETE FROM replica_clocks WHERE entity = ?")
        .bind(Entity::Asset.prefix())
        .execute(&mut *conn)
        .await?;
    sqlx::query("DELETE FROM replica_missing_images")
        .execute(&mut *conn)
        .await?;
    sqlx::query("UPDATE replica_meta SET images_checked_at = NULL WHERE id = 1")
        .execute(&mut *conn)
        .await?;
    Ok(())
}

#[cfg(test)]
#[path = "images_tests.rs"]
mod tests;
