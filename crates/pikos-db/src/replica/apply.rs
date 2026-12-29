//! Applying records from other devices: merge each with this device's row and write the result,
//! all in one uncaptured transaction.
//!
//! The ordinary writers can't do this: they stamp `updated_at` with now, refuse trashed pages and
//! open their own transactions. These write synced columns directly, then hand the page to the code
//! that owns each derived column: the body's search text, the tag cache, and the schedule caches.
//! The search index, title keys, counts and change counter follow by their own triggers.
//!
//! A record whose parent this device has never seen waits in `replica_pen` and is retried on every
//! apply, and so does one whose parent was purged here, since a later write elsewhere can bring the
//! parent back; dropping it would lose it for good on this device. A reference the foreign key
//! would have set NULL is applied NULL instead. A record from a newer Pikos waits too, until an
//! update can read it.

use std::collections::{BTreeMap, BTreeSet};

use pikos_replica::codec::{self, DecodeError, FieldMap, Record};
use pikos_replica::merge::{self, FieldState, RowState, Value};
use pikos_replica::{Entity, Hlc, RecordName};
use sqlx::{Row as _, SqliteConnection, SqlitePool};

use super::manifest::{entity as entity_map, EntityMap, Lifecycle, PURGE_NULLED};
use super::Uncaptured;
use crate::error::{AppError, AppResult};

/// Parents before children, so a batch holding both never pens the child.
pub(crate) const APPLY_ORDER: [Entity; 13] = [
    Entity::Asset,
    Entity::Folder,
    Entity::Page,
    Entity::Body,
    Entity::Tag,
    Entity::Rule,
    Entity::Schedule,
    Entity::Override,
    Entity::PageTag,
    Entity::Completed,
    Entity::Skipped,
    Entity::Reminder,
    Entity::FocusSession,
];

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
    /// Records that changed something here.
    pub changed: usize,
    /// Records waiting for a parent or a newer Pikos.
    pub held: usize,
    /// Records this device sends again whole, re-stamped, because a write here outlived another
    /// device's purge of them.
    pub resent: BTreeSet<String>,
    /// Images held because the transport's download was gone before the file could be kept, as a
    /// retry's is: a held record keeps only the download's path. Only the transport can fetch them
    /// again with a fresh one.
    pub refetch: Vec<RecordName>,
}

pub fn shape(entity: &EntityMap) -> Vec<(&'static str, usize)> {
    entity
        .fields
        .iter()
        .map(|f| (f.name, f.columns.len()))
        .collect()
}

/// Why a record is held back, and for a missing parent, which record it waits for. It's retried
/// when that record arrives rather than on every apply: retrying everything held each time made a
/// first sync of a large workspace quadratic.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Hold {
    UnknownParent(String),
    /// A later write elsewhere can bring the parent back, and the record with it.
    DeletedParent(String),
    /// Retried by [`retry_held`] once an update can read it.
    NewerFormat,
    Unreadable,
    /// Its write here failed, with the error: an image file that couldn't be written, say. Failing
    /// the batch instead would roll back every other record in it, and the next launch would fetch
    /// the same batch and fail the same way. A full device does fail the batch: every record would
    /// be held, and the transport asks for a failed batch again soon and says why, where a held
    /// record waits a day in silence.
    Failed(String),
}

impl Hold {
    fn reason(&self) -> &'static str {
        match self {
            Hold::UnknownParent(_) => "unknown_parent",
            Hold::DeletedParent(_) => "deleted_parent",
            Hold::NewerFormat => "newer_format",
            Hold::Unreadable => "unreadable",
            Hold::Failed(_) => "failed",
        }
    }

    fn awaits(&self) -> Option<&str> {
        match self {
            Hold::UnknownParent(parent) | Hold::DeletedParent(parent) => Some(parent),
            Hold::NewerFormat | Hold::Unreadable | Hold::Failed(_) => None,
        }
    }

    fn error(&self) -> Option<&str> {
        match self {
            Hold::Failed(error) => Some(error),
            _ => None,
        }
    }
}

enum Outcome {
    Unchanged,
    Changed,
    Held(Hold),
    Dropped,
}

/// Merges `records` into the workspace in one transaction, with any held record whose parent
/// arrives among them.
pub async fn apply(pool: &SqlitePool, records: &[(RecordName, FieldMap)]) -> AppResult<Applied> {
    apply_with_unnamed(pool, records, &[]).await
}

/// [`apply`] for records as a transport fetched them, named as their sender wrote. A name this
/// build can't parse is a record type from a newer Pikos: it's held under that name, as a newer
/// format is, rather than failing the batch, which every launch would fetch and fail again.
pub async fn apply_fetched(
    pool: &SqlitePool,
    records: &[(String, FieldMap)],
) -> AppResult<Applied> {
    let mut named = Vec::with_capacity(records.len());
    let mut unnamed = Vec::new();
    for (name, map) in records {
        match name.parse::<RecordName>() {
            Ok(parsed) => named.push((parsed, map.clone())),
            Err(_) => unnamed.push((name.clone(), map.clone())),
        }
    }

    let applied = apply_with_unnamed(pool, &named, &unnamed).await?;

    if !records.is_empty() {
        sqlx::query("UPDATE replica_meta SET last_received_at = ? WHERE id = 1")
            .bind(crate::pool::now_iso())
            .execute(pool)
            .await?;
    }

    Ok(applied)
}

async fn apply_with_unnamed(
    pool: &SqlitePool,
    records: &[(RecordName, FieldMap)],
    unnamed: &[(String, FieldMap)],
) -> AppResult<Applied> {
    let records = records
        .iter()
        .map(|(name, map)| Ok((name.clone(), super::oversize::take_back(name, map.clone())?)))
        .collect::<AppResult<Vec<_>>>()?;
    let records = &records;
    crate::tx::retry_on_busy(|| async {
        let mut tx = Uncaptured::begin(pool).await?;
        for (name, map) in unnamed {
            pen(tx.conn(), name, map, &Hold::NewerFormat, None).await?;
        }

        let mut applied = apply_in(&mut tx, records, false).await?;
        applied.held += unnamed.len();
        tx.commit().await?;
        Ok(applied)
    })
    .await
}

/// Tries every held record again, for after an update that reads a newer format.
pub async fn retry_held(pool: &SqlitePool) -> AppResult<Applied> {
    crate::tx::retry_on_busy(|| async {
        let mut tx = Uncaptured::begin(pool).await?;
        let applied = apply_in(&mut tx, &[], true).await?;
        tx.commit().await?;
        Ok(applied)
    })
    .await
}

async fn apply_in(
    tx: &mut Uncaptured<'_>,
    incoming: &[(RecordName, FieldMap)],
    everything_held: bool,
) -> AppResult<Applied> {
    // Each record with when it was first held here, if it was.
    let mut round: Vec<(RecordName, FieldMap, Option<String>)> = incoming
        .iter()
        .cloned()
        .map(|(name, map)| (name, map, None))
        .collect();
    if everything_held {
        round.extend(take_held(tx.conn(), None).await?);
    }

    let mut applied = Applied::default();
    let mut touched = Touched::default();
    let mut newest = Hlc::ZERO;

    // Each round is followed by the held records waiting on what it brought, until none are.
    while !round.is_empty() {
        round.sort_by_key(|(name, _, _)| APPLY_ORDER.iter().position(|e| *e == name.entity));
        for (name, map, held_since) in &round {
            let was_held = held_since.is_some();
            let since = held_since.as_deref();
            let entity = entity_map(name.entity);
            if entity.is_none() && name.entity != Entity::Asset {
                continue;
            }
            let outcome =
                match codec::decode(name.clone(), map, &entity.map(shape).unwrap_or_default()) {
                    Err(DecodeError::NewerFormat(_)) => Outcome::Held(Hold::NewerFormat),
                    Err(DecodeError::Malformed(why)) => {
                        log::warn!("replica: holding {name}: {why}");
                        Outcome::Held(Hold::Unreadable)
                    }
                    Ok(record) => match entity {
                        Some(entity) => {
                            newest = newest
                                .max(record.row.newest())
                                .max(record.row.tomb.unwrap_or(Hlc::ZERO));
                            apply_alone(tx, entity, &record, &mut touched, &mut applied).await?
                        }
                        None => match super::images::apply(tx.conn(), &record, map).await {
                            Ok(Ok(true)) => Outcome::Changed,
                            Ok(Ok(false)) => Outcome::Unchanged,
                            Ok(Err(e)) if e.kind() == std::io::ErrorKind::StorageFull => {
                                return Err(naming(AppError::Io(e), name));
                            }
                            Ok(Err(e)) => {
                                let download_gone = e.kind() == std::io::ErrorKind::NotFound;
                                if download_gone {
                                    applied.refetch.push(name.clone());
                                }

                                log::warn!("replica: holding {name}: {e}");
                                Outcome::Held(Hold::Failed(e.to_string()))
                            }
                            Err(e) => return Err(naming(e, name)),
                        },
                    },
                };
            match outcome {
                // A held record can be this device's own, never sent: a child written just before
                // a purge arrived from elsewhere. Applied once its parent is back, it's sent too.
                Outcome::Changed if was_held => {
                    applied.changed += 1;
                    queue_whole(tx.conn(), name).await?;
                }
                Outcome::Changed => applied.changed += 1,
                Outcome::Held(hold) => {
                    hold_record(tx.conn(), name, map, &hold, since).await?;
                    applied.held += 1;
                }
                Outcome::Unchanged | Outcome::Dropped => {}
            }
        }
        let arrived = std::mem::take(&mut touched.arrived);
        round = take_held(tx.conn(), Some(&arrived)).await?;
    }

    // Rederiving captures edits, which must be stamped later than the records that caused them.
    observe(tx.conn(), newest).await?;
    touched.rederive(tx).await?;
    super::images::queue_arrived(tx.conn(), &touched.bodies, newest).await?;
    for name in &applied.resent {
        let name: RecordName = name
            .parse()
            .map_err(|e| AppError::Internal(format!("resent record: {e}")))?;
        revive(tx.conn(), &name).await?;
    }
    Ok(applied)
}

/// Applies one record inside a savepoint, so a write that fails partway is undone and the record
/// is held rather than failing the batch. A busy database or a full device still fails it, so the
/// whole apply is retried.
async fn apply_alone(
    tx: &mut Uncaptured<'_>,
    entity: &EntityMap,
    record: &Record,
    touched: &mut Touched,
    applied: &mut Applied,
) -> AppResult<Outcome> {
    sqlx::query("SAVEPOINT apply_record")
        .execute(tx.conn())
        .await?;
    let outcome = match apply_record(tx, entity, record, touched, applied).await {
        Err(e) if crate::tx::is_retryable_busy(&e) || e.is_out_of_space() => return Err(e),
        Err(e) => {
            sqlx::query("ROLLBACK TO apply_record")
                .execute(tx.conn())
                .await?;
            log::warn!("replica: holding {}: {e}", record.name);
            Outcome::Held(Hold::Failed(e.to_string()))
        }
        Ok(outcome) => outcome,
    };

    sqlx::query("RELEASE apply_record")
        .execute(tx.conn())
        .await?;
    Ok(outcome)
}

/// Names the record an apply failed on, keeping the error's kind. A busy database stays as it is,
/// so the write is retried.
fn naming(error: AppError, name: &RecordName) -> AppError {
    if crate::tx::is_retryable_busy(&error) {
        return error;
    }
    let at = |why: String| format!("applying {}: {why}", shown(name.entity, &name.key));
    match error {
        AppError::NotFound(why) => AppError::NotFound(at(why)),
        AppError::Conflict(why) => AppError::Conflict(at(why)),
        AppError::Invalid(why) => AppError::Invalid(at(why)),
        AppError::Network(why) => AppError::Network(at(why)),
        AppError::Corrupt(why) => AppError::Corrupt(at(why)),
        AppError::Internal(why) => AppError::Internal(at(why)),
        AppError::Io(e) => AppError::Io(std::io::Error::new(e.kind(), at(e.to_string()))),
        // A sqlx or serde error can't carry the name without losing its class.
        other => {
            log::warn!("replica: {}", at(other.log_summary()));
            other
        }
    }
}

/// Pages whose derived columns are stale after the batch.
#[derive(Default)]
struct Touched {
    /// Records this round created or brought back, which held records may be waiting on.
    arrived: Vec<String>,
    bodies: BTreeSet<String>,
    /// Pages whose record changed without their body. `links` syncs as a page field, so a link
    /// one device added can win here over the body this device kept, which no longer has it.
    page_rows: BTreeSet<String>,
    tags: BTreeSet<String>,
    reminders: BTreeSet<String>,
    schedules: BTreeSet<String>,
    /// Done copies a tick here made that lost to another device's tick of the same occurrence.
    lost_copies: BTreeSet<String>,
    /// The newest clock that won on each page or folder row, for its `updated_at`.
    stamped: BTreeMap<(&'static str, String), Hlc>,
}

impl Touched {
    async fn rederive(&self, tx: &mut Uncaptured<'_>) -> AppResult<()> {
        let body = crate::page_chunks::body_sql("pages.id");
        // sql-ok: body_sql is built from a compile-time constant
        let read_body = format!("SELECT {body} FROM pages WHERE id = ?");
        for page in &self.bodies {
            let content: Option<String> =
                sqlx::query_scalar(sqlx::AssertSqlSafe(read_body.as_str()))
                    .bind(page)
                    .fetch_optional(tx.conn())
                    .await?;
            if let Some(content) = content {
                sqlx::query("UPDATE pages SET content_text = ?, links = ? WHERE id = ?")
                    .bind(crate::pool::extract_text_from_tiptap(&content))
                    .bind(crate::pages::links_of(&content))
                    .bind(page)
                    .execute(tx.conn())
                    .await?;
            }
        }
        for page in self.page_rows.difference(&self.bodies) {
            let content: Option<String> =
                sqlx::query_scalar(sqlx::AssertSqlSafe(read_body.as_str()))
                    .bind(page)
                    .fetch_optional(tx.conn())
                    .await?;
            if let Some(content) = content {
                sqlx::query("UPDATE pages SET links = ? WHERE id = ?")
                    .bind(crate::pages::links_of(&content))
                    .bind(page)
                    .execute(tx.conn())
                    .await?;
            }
        }
        for page in &self.tags {
            sqlx::query(
                "UPDATE pages SET tags = (
                   SELECT COALESCE(json_group_array(name), '[]') FROM (
                     SELECT tags.name FROM page_tags JOIN tags ON tags.id = page_tags.tag_id
                     WHERE page_tags.page_id = pages.id ORDER BY tags.name))
                 WHERE id = ?",
            )
            .bind(page)
            .execute(tx.conn())
            .await?;
        }
        if !self.reminders.is_empty() {
            tx.capture().await?;
            for page in &self.reminders {
                settle_reminders(tx.conn(), page).await?;
            }
            tx.uncapture().await?;
        }
        if !self.lost_copies.is_empty() {
            tx.capture().await?;
            for copy in &self.lost_copies {
                trash_lost_copy(tx.conn(), copy).await?;
            }
            tx.uncapture().await?;
        }
        for page in &self.schedules {
            crate::schedules::refresh_schedule_denorm_conn(tx.conn(), page).await?;
            // A series that runs out marks its page done, a value every device works out for
            // itself at its own time. Captured, one device's copy wins everywhere.
            tx.capture().await?;
            crate::recurrence_derive::recompute_recurring_schedule(tx.tx(), page).await?;
            tx.uncapture().await?;
        }
        for ((table, id), clock) in &self.stamped {
            let sql = match *table {
                "pages" => "UPDATE pages SET updated_at = ? WHERE id = ?",
                _ => "UPDATE folders SET updated_at = ? WHERE id = ?",
            };
            sqlx::query(sql)
                .bind(wall_time(*clock))
                .bind(id)
                .execute(tx.conn())
                .await?;
        }
        Ok(())
    }
}

/// Reminders set on two devices at once can leave a page with both "no reminders" and a real one, or
/// the same lead twice. "No reminders" wins and a repeated lead counts once. The removal is captured
/// and sent like any edit: left for each device to repeat, a device that never saw the reason, a
/// "no reminders" removed again before it was sent, would keep the reminder the others dropped.
async fn settle_reminders(conn: &mut SqliteConnection, page: &str) -> AppResult<()> {
    sqlx::query(
        "DELETE FROM page_reminders WHERE page_id = ?1 AND minutes_before <> ?2
           AND EXISTS (SELECT 1 FROM page_reminders WHERE page_id = ?1 AND minutes_before = ?2)",
    )
    .bind(page)
    .bind(crate::reminders::NO_REMINDERS)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "DELETE FROM page_reminders WHERE page_id = ?1 AND id NOT IN
           (SELECT MIN(id) FROM page_reminders WHERE page_id = ?1 GROUP BY minutes_before)",
    )
    .bind(page)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Two devices that each ticked one occurrence made a done copy each, and the tick keeps only one.
/// The other goes to the trash rather than for good, since notes may have been typed in it. Captured,
/// so every device agrees, whichever of the two it saw first.
async fn trash_lost_copy(conn: &mut SqliteConnection, copy: &str) -> AppResult<()> {
    let clock: String = sqlx::query_scalar("SELECT hlc FROM replica_meta WHERE id = 1")
        .fetch_one(&mut *conn)
        .await?;
    let now = crate::now_iso();
    let trashed_at = wall_time(stored_clock("this device", &clock)?).max(now.clone());

    sqlx::query(
        "UPDATE pages SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(trashed_at)
    .bind(now)
    .bind(copy)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// A clock's wall time in the `updated_at` format.
pub(super) fn wall_time(clock: Hlc) -> String {
    chrono::DateTime::from_timestamp_millis(clock.wall_ms() as i64)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

async fn observe(conn: &mut SqliteConnection, newest: Hlc) -> AppResult<()> {
    let current: String = sqlx::query_scalar("SELECT hlc FROM replica_meta WHERE id = 1")
        .fetch_one(&mut *conn)
        .await?;
    let current: Hlc = current
        .parse()
        .map_err(|e| AppError::Invalid(format!("replica clock: {e}")))?;
    if newest > current {
        sqlx::query("UPDATE replica_meta SET hlc = ? WHERE id = 1")
            .bind(current.observe(newest).to_string())
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Takes held records out of the pen to try again: those waiting on one of `arrived`, or all of
/// them. Each comes with when it was first held.
async fn take_held(
    conn: &mut SqliteConnection,
    arrived: Option<&[String]>,
) -> AppResult<Vec<(RecordName, FieldMap, Option<String>)>> {
    let rows: Vec<(String, String, String)> = match arrived {
        None => {
            sqlx::query_as("SELECT name, record, since FROM replica_pen")
                .fetch_all(&mut *conn)
                .await?
        }
        Some(arrived) => {
            let mut rows = Vec::new();
            for parent in arrived {
                rows.extend(
                    sqlx::query_as::<_, (String, String, String)>(
                        "SELECT name, record, since FROM replica_pen WHERE awaits = ?",
                    )
                    .bind(parent)
                    .fetch_all(&mut *conn)
                    .await?,
                );
            }
            rows
        }
    };
    let mut taken = Vec::with_capacity(rows.len());
    for (name, record, since) in rows {
        // A type this build still can't read stays held.
        let Ok(parsed) = name.parse::<RecordName>() else {
            continue;
        };

        sqlx::query("DELETE FROM replica_pen WHERE name = ?")
            .bind(&name)
            .execute(&mut *conn)
            .await?;
        let fields = map_from_json(&shown(parsed.entity, &parsed.key), &record)?;
        taken.push((parsed, fields, Some(since)));
    }
    Ok(taken)
}

/// Holds a record, keeping `since` when it was already held so its retention runs from the first
/// time. A new hold is dated by wall time, never the clock, which a device far ahead could inflate.
///
/// A record already held under the same name is merged with, not replaced: two devices can send
/// versions of one child while its page is gone, and the older arriving last would otherwise be
/// all that's left when the page comes back.
async fn hold_record(
    conn: &mut SqliteConnection,
    name: &RecordName,
    map: &FieldMap,
    hold: &Hold,
    since: Option<&str>,
) -> AppResult<()> {
    let already: Option<String> =
        sqlx::query_scalar("SELECT record FROM replica_pen WHERE name = ?")
            .bind(name.to_string())
            .fetch_optional(&mut *conn)
            .await?;
    let merged = match already {
        Some(held) => merge_held(
            name,
            &map_from_json(&shown(name.entity, &name.key), &held)?,
            map,
        ),
        None => None,
    };
    let map = merged.as_ref().unwrap_or(map);

    pen(conn, &name.to_string(), map, hold, since).await
}

/// Writes a held record under `name` as it is, replacing any held there before.
async fn pen(
    conn: &mut SqliteConnection,
    name: &str,
    map: &FieldMap,
    hold: &Hold,
    since: Option<&str>,
) -> AppResult<()> {
    sqlx::query(
        "INSERT INTO replica_pen (name, record, reason, awaits, error, since)
         VALUES (?, ?, ?, ?, ?, COALESCE(?, pikos_hlc_next('00000000000000000000', pikos_now_ms())))
         ON CONFLICT (name) DO UPDATE SET record = excluded.record, reason = excluded.reason,
           awaits = excluded.awaits, error = excluded.error",
    )
    .bind(name)
    .bind(map_to_json(map))
    .bind(hold.reason())
    .bind(hold.awaits())
    .bind(hold.error())
    .bind(since)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Two versions of a held record merged into one, or None when either can't be read here, in which
/// case the newer arrival is kept.
pub(super) fn merge_held(
    name: &RecordName,
    held: &FieldMap,
    arrived: &FieldMap,
) -> Option<FieldMap> {
    let shape = shape(entity_map(name.entity)?);
    let decoded = |side: &str, map: &FieldMap| match codec::decode(name.clone(), map, &shape) {
        Ok(record) => Some(record),
        Err(e) => {
            let whose = shown(name.entity, &name.key);
            log::warn!("replica: holding the arrived {whose} unmerged, the {side} copy: {e}");
            None
        }
    };
    let held = decoded("held", held)?;
    let arrived = decoded("arrived", arrived)?;
    let record = Record {
        name: name.clone(),
        row: merge::merge(Some(&held.row), &arrived.row).row,
    };
    Some(codec::encode(&record, &shape))
}

/// Values tagged with their type, since JSON alone can't tell an integer from a real.
fn map_to_json(map: &FieldMap) -> String {
    let object: serde_json::Map<String, serde_json::Value> = map
        .iter()
        .map(|(k, v)| {
            let tagged = match v {
                Value::Null => serde_json::Value::Null,
                Value::Integer(i) => serde_json::json!({ "i": i }),
                Value::Real(r) => serde_json::json!({ "r": r }),
                Value::Text(t) => serde_json::json!({ "t": t }),
            };
            (k.clone(), tagged)
        })
        .collect();
    serde_json::Value::Object(object).to_string()
}

/// A held record's fields back from the pen. The error names the record and the field, never a
/// value, which can be anything the person wrote.
pub(super) fn map_from_json(name: &str, text: &str) -> AppResult<FieldMap> {
    let object: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(text).map_err(|e| {
            AppError::Internal(format!(
                "held {name} is unreadable: {}",
                AppError::from(e).log_summary()
            ))
        })?;
    object
        .into_iter()
        .map(|(k, v)| {
            let bad = || {
                AppError::Internal(format!(
                    "held {name} is unreadable: field {k} isn't a tagged value"
                ))
            };
            let value = match &v {
                serde_json::Value::Null => Value::Null,
                serde_json::Value::Object(o) => match o.iter().next() {
                    Some((tag, inner)) if tag == "i" => {
                        Value::Integer(inner.as_i64().ok_or_else(bad)?)
                    }
                    Some((tag, inner)) if tag == "r" => {
                        Value::Real(inner.as_f64().ok_or_else(bad)?)
                    }
                    Some((tag, inner)) if tag == "t" => {
                        Value::Text(inner.as_str().ok_or_else(bad)?.to_owned())
                    }
                    _ => return Err(bad()),
                },
                _ => return Err(bad()),
            };
            Ok((k, value))
        })
        .collect()
}

/// SQLite's `quote()` text back to a value. Synced columns hold text, integers, reals or NULL.
pub(crate) fn unquote(quoted: &str) -> Value {
    if quoted == "NULL" {
        return Value::Null;
    }
    if let Some(inner) = quoted.strip_prefix('\'').and_then(|q| q.strip_suffix('\'')) {
        return Value::Text(inner.replace("''", "'"));
    }
    if let Ok(i) = quoted.parse::<i64>() {
        return Value::Integer(i);
    }
    quoted
        .parse::<f64>()
        .map(Value::Real)
        .unwrap_or_else(|_| Value::Text(quoted.to_owned()))
}

/// The page id a child record hangs off, from its key or its fields.
fn page_of(record: &Record) -> Option<String> {
    let entity = entity_map(record.name.entity)?;
    match record.name.entity {
        Entity::Page | Entity::Body => Some(record.name.key.clone()),
        Entity::Rule => Some(record.name.key.clone()),
        Entity::PageTag | Entity::Override | Entity::Completed | Entity::Skipped => record
            .name
            .key
            .split_once('/')
            .map(|(page, _)| page.to_owned()),
        _ => {
            let (field, column) = locate(entity, "page_id")?;
            match &record.row.fields[field].values[column] {
                Value::Text(page) => Some(page.clone()),
                _ => None,
            }
        }
    }
}

/// The done copy a tick named here before another device's tick of the same occurrence won.
fn replaced_copy(merged: &merge::Merged, before: Option<&[Vec<Value>]>) -> Option<String> {
    let Value::Text(copy) = before?.first()?.first()? else {
        return None;
    };
    let kept = merged.row.fields.first()?.values.first()?;
    let is_replaced = merged.row.is_live() && *kept != Value::Text(copy.clone());

    is_replaced.then(|| copy.clone())
}

fn page_in_row(entity: &EntityMap, row: &[Vec<Value>]) -> Option<String> {
    let (field, column) = locate(entity, "page_id")?;
    match row.get(field)?.get(column)? {
        Value::Text(page) => Some(page.clone()),
        _ => None,
    }
}

/// The field and column index of a column in an entity's fields.
fn locate(entity: &EntityMap, column: &str) -> Option<(usize, usize)> {
    entity
        .fields
        .iter()
        .enumerate()
        .find_map(|(i, f)| f.columns.iter().position(|c| *c == column).map(|c| (i, c)))
}

/// What this device knows of a row a record refers to. A present row can still carry the tombstone
/// of a purge that a later write outlived.
#[derive(Debug, PartialEq, Eq)]
enum Known {
    Present(Option<Hlc>),
    Tombstoned(Hlc),
    Unknown,
}

async fn known(
    conn: &mut SqliteConnection,
    table: &str,
    entity: Entity,
    id: &str,
) -> AppResult<Known> {
    let present: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT EXISTS (SELECT 1 FROM {table} WHERE id = ?)"
    ))) // sql-ok: table names are literals from this module
    .bind(id)
    .fetch_one(&mut *conn)
    .await?;
    let tomb = purged_at(conn, entity, id).await?;
    Ok(match (present, tomb) {
        (true, tomb) => Known::Present(tomb),
        (false, Some(tomb)) => Known::Tombstoned(tomb),
        (false, None) => Known::Unknown,
    })
}

async fn purged_at(
    conn: &mut SqliteConnection,
    entity: Entity,
    key: &str,
) -> AppResult<Option<Hlc>> {
    let tomb: Option<String> = sqlx::query_scalar(
        "SELECT tomb FROM replica_clocks WHERE entity = ? AND key = ? AND tomb IS NOT NULL",
    )
    .bind(entity.prefix())
    .bind(key)
    .fetch_optional(&mut *conn)
    .await?;

    tomb.map(|t| stored_clock(&shown(entity, key), &t))
        .transpose()
}

/// What a purge of `target`'s row `id`, heard of from a tombstone, does to the rows pointing at it
/// here: each is noted with what it pointed at before the foreign key sets the column NULL, as the
/// purge trigger does where the purge happens. The link's synced value is unchanged.
async fn detach_references(
    conn: &mut SqliteConnection,
    target: &EntityMap,
    id: &str,
) -> AppResult<()> {
    for (table, column, _) in PURGE_NULLED.iter().filter(|(_, _, t)| *t == target.table) {
        for entity in super::manifest::ENTITIES
            .iter()
            .filter(|e| e.table == *table)
        {
            let Some((field, _)) = locate(entity, column) else {
                continue;
            };
            let covers = entity.covers.unwrap_or("1");
            let sql = format!(
                "SELECT {} FROM {table} AS t WHERE t.{column} = ? AND ({covers})",
                entity.key
            )
            .replace("{row}", "t");
            let keys: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
                .bind(id)
                .fetch_all(&mut *conn)
                .await?;
            for key in keys {
                note_detached(conn, entity, &key, field, column, id).await?;
            }
        }
    }
    Ok(())
}

async fn note_detached(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    field: usize,
    column: &str,
    target: &str,
) -> AppResult<()> {
    sqlx::query(
        "INSERT OR REPLACE INTO replica_detached (entity, key, field, col, target)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(entity.entity.prefix())
    .bind(key)
    .bind(field as i64)
    .bind(column)
    .bind(target)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// A row links point at has arrived, or come back after a purge: every link here noted as pointing
/// at it shows it again.
async fn reattach_references(
    conn: &mut SqliteConnection,
    target: &EntityMap,
    id: &str,
) -> AppResult<()> {
    let detached: Vec<(String, String, i64, String)> =
        sqlx::query_as("SELECT entity, key, field, col FROM replica_detached WHERE target = ?")
            .bind(id)
            .fetch_all(&mut *conn)
            .await?;
    for (prefix, key, field, column) in detached {
        let Some(entity) = super::manifest::ENTITIES
            .iter()
            .find(|e| e.entity.prefix() == prefix)
        else {
            continue;
        };
        let points_here = PURGE_NULLED
            .iter()
            .any(|(t, c, tt)| *t == entity.table && *c == column && *tt == target.table);
        if !points_here {
            continue;
        }
        let covers = entity.covers.unwrap_or("1");
        let sql = format!(
            "UPDATE {} SET {column} = ? WHERE {column} IS NULL AND rowid IN
               (SELECT t.rowid FROM {} AS t WHERE ({covers}) AND {} = ?)",
            entity.table, entity.table, entity.key
        )
        .replace("{row}", "t");
        sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(id)
            .bind(&key)
            .execute(&mut *conn)
            .await?;
        sqlx::query("DELETE FROM replica_detached WHERE entity = ? AND key = ? AND field = ?")
            .bind(&prefix)
            .bind(&key)
            .bind(field)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// The row as it can be written here: a link to a row this device doesn't have is written NULL, as
/// its foreign key requires, and noted with what it points at; a link that can be shown clears any
/// note. The synced values, which merge and are sent, keep every link.
async fn project_links(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    row: &RowState,
) -> AppResult<RowState> {
    let mut projected = row.clone();
    for (_, column, target_table) in PURGE_NULLED.iter().filter(|(t, _, _)| *t == entity.table) {
        let Some((f, c)) = locate(entity, column) else {
            continue;
        };
        let missing = match &row.fields[f].values[c] {
            Value::Text(id) => {
                let here: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
                    "SELECT EXISTS (SELECT 1 FROM {target_table} WHERE id = ?)"
                ))) // sql-ok: table names are literals from the manifest
                .bind(id)
                .fetch_one(&mut *conn)
                .await?;
                (!here).then(|| id.clone())
            }
            _ => None,
        };
        match missing {
            Some(id) => {
                projected.fields[f].values[c] = Value::Null;
                note_detached(conn, entity, key, f, column, &id).await?;
            }
            None => {
                sqlx::query(
                    "DELETE FROM replica_detached WHERE entity = ? AND key = ? AND field = ?",
                )
                .bind(entity.entity.prefix())
                .bind(key)
                .bind(f as i64)
                .execute(&mut *conn)
                .await?;
            }
        }
    }
    Ok(projected)
}

async fn apply_record(
    tx: &mut Uncaptured<'_>,
    entity: &EntityMap,
    record: &Record,
    touched: &mut Touched,
    applied: &mut Applied,
) -> AppResult<Outcome> {
    let remote = record.row.clone();

    // A calendar page here, and what hangs off it, is this device's own; its synced copy elsewhere
    // is a different row that left scope.
    if out_of_scope_here(tx.conn(), entity, &record.name.key).await? {
        return Ok(Outcome::Dropped);
    }

    if remote.is_live() {
        let needs_page = !matches!(
            record.name.entity,
            Entity::Page | Entity::Folder | Entity::Tag | Entity::FocusSession
        );
        if needs_page {
            let Some(page) = page_of(record) else {
                return Ok(Outcome::Dropped);
            };
            match known(tx.conn(), "pages", Entity::Page, &page).await? {
                // Written before the page's purge, which removed it everywhere; a page brought back
                // since re-sent what it still had, at new clocks.
                Known::Present(Some(tomb)) if remote.newest() <= tomb => {
                    return Ok(Outcome::Dropped)
                }
                Known::Present(_) => {}
                Known::Tombstoned(_) => {
                    return Ok(Outcome::Held(Hold::DeletedParent(format!("page:{page}"))))
                }
                Known::Unknown => {
                    return Ok(Outcome::Held(Hold::UnknownParent(format!("page:{page}"))))
                }
            }
        }
        if record.name.entity == Entity::Override {
            let page = page_of(record).unwrap_or_default();
            let has_rule = local_rule(tx.conn(), &page).await?.is_some();
            if !has_rule {
                return Ok(Outcome::Held(Hold::UnknownParent(format!("rule:{page}"))));
            }

            let went_with_an_older_rule = purged_at(tx.conn(), Entity::Rule, &page)
                .await?
                .is_some_and(|tomb| remote.newest() <= tomb);
            if went_with_an_older_rule {
                return Ok(Outcome::Dropped);
            }
        }
    }

    let local_row = read_row(tx.conn(), entity, &record.name.key).await?;
    let clocks = read_clocks(tx.conn(), entity, &record.name.key).await?;
    let own_tomb = clocks.as_ref().and_then(|(_, _, tomb)| *tomb);
    let local = match (&local_row, clocks) {
        (Some(values), clocks) => {
            let (born, slots, tomb) = match clocks {
                Some(c) => c,
                None => {
                    let base = base_clock(tx.conn()).await?;
                    (base, vec![base; entity.fields.len()], None)
                }
            };
            Some(RowState {
                born,
                fields: values
                    .iter()
                    .zip(slots)
                    .map(|(values, clock)| FieldState {
                        values: values.clone(),
                        clock,
                    })
                    .collect(),
                tomb,
            })
        }
        // Removed by its own delete, so only when it went counts.
        (None, Some((born, slots, Some(tomb))))
            if slots.iter().copied().fold(born, Hlc::max) <= tomb =>
        {
            Some(RowState {
                born,
                fields: entity
                    .fields
                    .iter()
                    .zip(slots)
                    .map(|(f, clock)| FieldState {
                        values: vec![Value::Null; f.columns.len()],
                        clock,
                    })
                    .collect(),
                tomb: Some(tomb),
            })
        }
        // Removed by its parent's purge, or by its own purge dated before its last write, as
        // emptying the trash is dated to the trashing. Taken as new, but a purge of its own still
        // stands: the other devices haven't heard of it, and its cascade has already run here.
        (None, _) => None,
    };

    let mut merged = merge::merge(local.as_ref(), &remote);
    merged.row.tomb = merged.row.tomb.max(own_tomb);
    let was_live = local_row.is_some();
    let now_live = merged.row.is_live();
    let writes_row = now_live && (merged.taken != 0 || !was_live);

    if entity.lifecycle == Lifecycle::Part && writes_row && !was_live {
        let owner = format!("page:{}", record.name.key);
        return Ok(Outcome::Held(Hold::UnknownParent(owner)));
    }

    if writes_row {
        let writable = project_links(tx.conn(), entity, &record.name.key, &merged.row).await?;
        write_row(tx.conn(), entity, &record.name.key, &writable).await?;
        if let Some(before) = &local_row {
            rearm_if_moved(tx.conn(), entity, &record.name.key, before, &merged.row).await?;
        }
        if !was_live {
            touched.arrived.push(record.name.to_string());
            unstamp_parts(tx.conn(), entity, &record.name.key).await?;
            if super::capture::is_purge_target(entity) {
                reattach_references(tx.conn(), entity, &record.name.key).await?;
            }
        }
    } else if was_live && !now_live {
        if let Some(tomb) = merged.row.tomb {
            let typed_in_since = entity.entity == Entity::Page
                && body_outlived(tx.conn(), &record.name.key, tomb).await?;
            if typed_in_since {
                write_clocks(tx.conn(), entity, &record.name.key, &merged.row).await?;
                applied.resent.insert(record.name.to_string());
                return Ok(Outcome::Unchanged);
            }

            if super::capture::is_purge_target(entity) {
                detach_references(tx.conn(), entity, &record.name.key).await?;
            }
            hold_newer_children(tx.conn(), entity, &record.name.key, tomb).await?;
        }
        delete_row(tx.conn(), entity, &record.name.key).await?;
    }
    let purge_news = remote.tomb.filter(|t| Some(*t) > own_tomb);
    if let (true, Some(tomb)) = (now_live, purge_news) {
        // Unless the write that outlived the purge was this device's own: then its children are
        // what it sends again, re-stamped.
        let died_here = local.as_ref().is_some_and(|l| l.newest() <= tomb);
        if died_here {
            prune_purged_children(tx.conn(), entity, &record.name.key, tomb).await?;
        }
        if entity.entity == Entity::Page && died_here {
            reset_purged_body(tx.conn(), &record.name.key, tomb).await?;
            touched.tags.insert(record.name.key.clone());
            touched.schedules.insert(record.name.key.clone());
        }
    }
    write_clocks(tx.conn(), entity, &record.name.key, &merged.row).await?;

    if merged.outlived_tombstone {
        applied.resent.insert(record.name.to_string());
    }

    let changed = writes_row || (was_live && !now_live);
    if changed {
        note_touched(entity, record, &merged, local_row.as_deref(), touched);
    }
    Ok(if changed {
        Outcome::Changed
    } else {
        Outcome::Unchanged
    })
}

/// A schedule row another device moved fires its reminders again at the new time, as a move made
/// here does: a reminder already fired for the old time would otherwise never fire for the new one.
async fn rearm_if_moved(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    before: &[Vec<Value>],
    after: &RowState,
) -> AppResult<()> {
    let is_schedule_row = matches!(entity.entity, Entity::Schedule | Entity::Override);
    let Some((field, column)) = locate(entity, "scheduled_start").filter(|_| is_schedule_row)
    else {
        return Ok(());
    };
    let moved = before[field][column] != after.fields[field].values[column];
    if !moved {
        return Ok(());
    }

    let row_id = match entity.entity {
        Entity::Schedule => Some(key.to_owned()),
        _ => {
            let Some((page, original_date)) = key.split_once('/') else {
                return Ok(());
            };
            sqlx::query_scalar(
                "SELECT id FROM page_schedules
                 WHERE page_id = ? AND original_date = ? AND rule_id IS NOT NULL",
            )
            .bind(page)
            .bind(original_date)
            .fetch_optional(&mut *conn)
            .await?
        }
    };
    if let Some(row_id) = row_id {
        crate::notification_log::clear_reminder_log_tx(conn, &row_id).await?;
    }
    Ok(())
}

/// `before` is the row as it was here: a delete carries no fields, so a schedule, reminder or focus
/// session that goes names its page only through the row it removed.
fn note_touched(
    entity: &EntityMap,
    record: &Record,
    merged: &merge::Merged,
    before: Option<&[Vec<Value>]>,
    touched: &mut Touched,
) {
    let page = page_of(record).or_else(|| before.and_then(|row| page_in_row(entity, row)));
    match record.name.entity {
        Entity::Page => {
            touched.page_rows.extend(page.clone());
        }
        Entity::Body => {
            touched.bodies.extend(page.clone());
        }
        Entity::PageTag => {
            touched.tags.extend(page.clone());
        }
        Entity::Reminder => {
            touched.reminders.extend(page.clone());
        }
        Entity::Completed => {
            touched.lost_copies.extend(replaced_copy(merged, before));
            touched.schedules.extend(page.clone());
        }
        Entity::Rule | Entity::Schedule | Entity::Override | Entity::Skipped => {
            touched.schedules.extend(page.clone());
        }
        _ => {}
    }
    let stamped_table = match record.name.entity {
        Entity::Page | Entity::Body => Some("pages"),
        Entity::Folder => Some("folders"),
        _ => None,
    };
    if let (Some(table), true) = (stamped_table, merged.row.is_live()) {
        let won = merged
            .row
            .fields
            .iter()
            .enumerate()
            .filter(|(i, _)| merged.taken & (1 << i) != 0)
            .map(|(_, f)| f.clock)
            .max()
            .unwrap_or(merged.row.born);
        let slot = touched
            .stamped
            .entry((table, record.name.key.clone()))
            .or_insert(won);
        *slot = (*slot).max(won);
    }
    let _ = entity;
}

/// A row created by an apply holds column defaults for the entities that share its table, like a
/// page's body before the body record arrives. Clocked at zero, so any record for them wins. Left
/// unclocked, they'd read as this device's base clock; left with the clocks of a row that was purged
/// and has come back, they'd claim a body the row no longer holds. Either can beat the real one.
async fn unstamp_parts(
    conn: &mut SqliteConnection,
    created: &EntityMap,
    key: &str,
) -> AppResult<()> {
    let sharing = super::manifest::ENTITIES
        .iter()
        .filter(|e| e.table == created.table && e.entity != created.entity && e.key == created.key);
    for entity in sharing {
        let zero = Hlc::ZERO.to_string().repeat(entity.fields.len() + 1);
        sqlx::query(
            "INSERT INTO replica_clocks (entity, key, clocks) VALUES (?, ?, ?)
             ON CONFLICT (entity, key) DO UPDATE SET clocks = excluded.clocks, tomb = NULL",
        )
        .bind(entity.entity.prefix())
        .bind(key)
        .bind(zero)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// A purge this device hears of only once a later write elsewhere has brought the row back still
/// removed what hung off it then, everywhere: the rows here written no later than the purge go, as
/// the cascade took them on the devices that purged it. `page` is the page the row is or belongs to.
async fn prune_purged_children(
    conn: &mut SqliteConnection,
    owner: &EntityMap,
    page: &str,
    tomb: Hlc,
) -> AppResult<()> {
    for entity in super::manifest::ENTITIES {
        let Some(column) = entity.cascades_from(owner) else {
            continue;
        };
        let covers = entity.covers.unwrap_or("1");
        let sql = format!(
            "SELECT {} FROM {} AS t WHERE ({covers}) AND t.{column} = ?",
            entity.key, entity.table
        )
        .replace("{row}", "t");
        let keys: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(page)
            .fetch_all(&mut *conn)
            .await?;
        for key in keys {
            let super::build::Read::Row(row) =
                super::build::read(conn, entity, &key, false).await?
            else {
                continue;
            };
            if row.newest() <= tomb {
                delete_row(conn, entity, &key).await?;
            }
        }
    }
    Ok(())
}

/// Whether the page's body was written after its purge at `tomb`. The body's clock is its own, so
/// typing leaves the page record's clocks behind, yet it's an edit to the page and brings it back
/// as any other does.
async fn body_outlived(conn: &mut SqliteConnection, page: &str, tomb: Hlc) -> AppResult<bool> {
    let Some(body) = entity_map(Entity::Body) else {
        return Ok(false);
    };
    let read = super::build::read(conn, body, page, false).await?;

    Ok(matches!(read, super::build::Read::Row(row) if row.newest() > tomb))
}

/// `pages.content_schema_version`'s column default, which a page row an apply creates holds until
/// its body record arrives.
const BODY_VERSION_UNSENT: i64 = 1;

/// A body written no later than the purge went with the page on the devices that purged it, and
/// nobody sends it again, so here it becomes what a page row rebuilt from its record holds: no
/// chunks, the column's version, and clocks of zero so a body written since still wins.
async fn reset_purged_body(conn: &mut SqliteConnection, page: &str, tomb: Hlc) -> AppResult<()> {
    let Some(body) = entity_map(Entity::Body) else {
        return Ok(());
    };
    let super::build::Read::Row(row) = super::build::read(conn, body, page, false).await? else {
        return Ok(());
    };
    let outlived_purge = row.newest() > tomb;
    if outlived_purge {
        return Ok(());
    }

    sqlx::query("DELETE FROM page_chunks WHERE page_id = ?")
        .bind(page)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "UPDATE pages SET content_schema_version = ?, content_text = '', body_rev = body_rev + 1
         WHERE id = ?",
    )
    .bind(BODY_VERSION_UNSENT)
    .bind(page)
    .execute(&mut *conn)
    .await?;

    let Some(page_map) = entity_map(Entity::Page) else {
        return Ok(());
    };
    unstamp_parts(conn, page_map, page).await
}

/// Queues a record to send whole with the clocks it has.
pub(super) async fn queue_whole(conn: &mut SqliteConnection, name: &RecordName) -> AppResult<()> {
    let Some(entity) = entity_map(name.entity) else {
        return Ok(());
    };
    sqlx::query(
        "INSERT INTO replica_ops (entity, key, fields, deleted, clock)
         SELECT ?, ?, ?, 0, hlc FROM replica_meta WHERE id = 1
         ON CONFLICT (entity, key) DO UPDATE SET fields = excluded.fields, deleted = 0",
    )
    .bind(name.entity.prefix())
    .bind(&name.key)
    .bind((1i64 << entity.fields.len()) - 1)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Moves this device's clock on for a write the apply makes as its own, and returns it.
async fn advance_clock(conn: &mut SqliteConnection) -> AppResult<Hlc> {
    sqlx::query("UPDATE replica_meta SET hlc = pikos_hlc_next(hlc, pikos_now_ms()) WHERE id = 1")
        .execute(&mut *conn)
        .await?;
    let clock: String = sqlx::query_scalar("SELECT hlc FROM replica_meta WHERE id = 1")
        .fetch_one(&mut *conn)
        .await?;
    clock
        .parse()
        .map_err(|e| AppError::Invalid(format!("replica clock: {e}")))
}

/// Before a row goes in a purge another device made, keeps what hung off it that was written after
/// the purge. The purge didn't remove those, and if a later write elsewhere brings the row back,
/// they come back with it; the cascade would otherwise lose them for good here. A page's body isn't
/// among them, since one written after the purge keeps the page ([`body_outlived`]).
async fn hold_newer_children(
    conn: &mut SqliteConnection,
    owner: &EntityMap,
    page: &str,
    tomb: Hlc,
) -> AppResult<()> {
    for entity in super::manifest::ENTITIES {
        let Some(column) = entity.cascades_from(owner) else {
            continue;
        };
        let covers = entity.covers.unwrap_or("1");
        let sql = format!(
            "SELECT {} FROM {} AS t WHERE ({covers}) AND t.{column} = ?",
            entity.key, entity.table
        )
        .replace("{row}", "t");
        let keys: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(page)
            .fetch_all(&mut *conn)
            .await?;
        for key in keys {
            let super::build::Read::Row(row) =
                super::build::read(conn, entity, &key, false).await?
            else {
                continue;
            };
            if row.newest() <= tomb {
                continue;
            }
            let name = RecordName::live(entity.entity, key);
            let record = Record {
                name: name.clone(),
                row,
            };
            let map = codec::encode(&record, &shape(entity));
            let hold = Hold::DeletedParent(format!("{}:{page}", owner.entity.prefix()));
            hold_record(conn, &name, &map, &hold, None).await?;
        }
    }
    Ok(())
}

async fn out_of_scope_here(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
) -> AppResult<bool> {
    let covers = entity.covers.unwrap_or("1");
    let sql = format!(
        "SELECT NOT ({}) FROM {} AS t WHERE ({covers}) AND {} = ?",
        entity.scope.sql(),
        entity.table,
        entity.key
    )
    .replace("{row}", "t");
    let out: Option<bool> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(key)
        .fetch_optional(&mut *conn)
        .await?;
    Ok(out.unwrap_or(false))
}

/// The local row's synced values by field, or None when this device doesn't have it.
async fn read_row(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
) -> AppResult<Option<Vec<Vec<Value>>>> {
    let columns = super::manifest::quoted_values(entity);
    let covers = entity.covers.unwrap_or("1");
    let sql = format!(
        "SELECT 1{columns} FROM {} AS t WHERE ({covers}) AND {} = ?",
        entity.table, entity.key
    )
    .replace("{row}", "t");
    let Some(row) = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(key)
        .fetch_optional(&mut *conn)
        .await?
    else {
        return Ok(None);
    };
    let mut values = (1..row.len()).map(|i| unquote(&row.get::<String, _>(i)));
    let mut fields: Vec<Vec<Value>> = entity
        .fields
        .iter()
        .map(|f| values.by_ref().take(f.columns.len()).collect())
        .collect();

    // A link shown NULL because its row isn't here still points at that row.
    let detached: Vec<(i64, String, String)> = sqlx::query_as(
        "SELECT field, col, target FROM replica_detached WHERE entity = ? AND key = ?",
    )
    .bind(entity.entity.prefix())
    .bind(key)
    .fetch_all(&mut *conn)
    .await?;
    for (field, column, target) in detached {
        let position = entity
            .fields
            .get(field as usize)
            .and_then(|f| f.columns.iter().position(|c| *c == column));
        let value = position.and_then(|c| fields.get_mut(field as usize)?.get_mut(c));
        if let Some(value @ Value::Null) = value {
            *value = Value::Text(target);
        }
    }
    Ok(Some(fields))
}

type Clocks = (Hlc, Vec<Hlc>, Option<Hlc>);

async fn read_clocks(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
) -> AppResult<Option<Clocks>> {
    let row: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT clocks, tomb FROM replica_clocks WHERE entity = ? AND key = ?")
            .bind(entity.entity.prefix())
            .bind(key)
            .fetch_optional(&mut *conn)
            .await?;
    let Some((packed, tomb)) = row else {
        return Ok(None);
    };
    let whose = shown(entity.entity, key);
    let slots = unpack_clocks(&whose, &packed)?;
    let (born, fields) = slots
        .split_first()
        .ok_or_else(|| AppError::Invalid(format!("replica clocks for {whose} are empty")))?;
    let mut fields = fields.to_vec();
    fields.resize(entity.fields.len(), *born);
    Ok(Some((
        *born,
        fields,
        tomb.as_deref()
            .map(|t| stored_clock(&whose, t))
            .transpose()?,
    )))
}

/// A record named for an error or a log line. A tag's key is the tag itself, so only its kind
/// shows.
pub(crate) fn shown(entity: Entity, key: &str) -> String {
    match entity {
        Entity::Tag | Entity::PageTag => format!("a {} record", entity.prefix()),
        _ => format!("{}:{key}", entity.prefix()),
    }
}

pub(crate) fn stored_clock(whose: &str, text: &str) -> AppResult<Hlc> {
    text.parse()
        .map_err(|e| AppError::Invalid(format!("replica clocks for {whose}: {e}")))
}

/// A `replica_clocks` row's packed slots, every one read: one skipped would move each later
/// clock onto the wrong field.
pub(crate) fn unpack_clocks(whose: &str, packed: &str) -> AppResult<Vec<Hlc>> {
    packed
        .as_bytes()
        .chunks(20)
        .map(|c| stored_clock(whose, &String::from_utf8_lossy(c)))
        .collect()
}

async fn base_clock(conn: &mut SqliteConnection) -> AppResult<Hlc> {
    let base: Option<String> =
        sqlx::query_scalar("SELECT base_clock FROM replica_meta WHERE id = 1")
            .fetch_one(&mut *conn)
            .await?;
    base.map_or(Ok(Hlc::ZERO), |b| stored_clock("the base", &b))
}

async fn write_clocks(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    row: &RowState,
) -> AppResult<()> {
    let slots: Vec<Hlc> = row.fields.iter().map(|f| f.clock).collect();
    write_packed(conn, entity, key, row.born, &slots, row.tomb).await
}

async fn write_packed(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    born: Hlc,
    slots: &[Hlc],
    tomb: Option<Hlc>,
) -> AppResult<()> {
    let packed: String = std::iter::once(&born)
        .chain(slots)
        .map(|c| c.to_string())
        .collect();
    sqlx::query(
        "INSERT INTO replica_clocks (entity, key, clocks, tomb) VALUES (?, ?, ?, ?)
         ON CONFLICT (entity, key) DO UPDATE SET clocks = excluded.clocks, tomb = excluded.tomb",
    )
    .bind(entity.entity.prefix())
    .bind(key)
    .bind(packed)
    .bind(tomb.map(|t| t.to_string()))
    .execute(&mut *conn)
    .await?;
    Ok(())
}

fn bind_value<'q>(
    query: sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments>,
    value: &Value,
) -> sqlx::query::Query<'q, sqlx::Sqlite, sqlx::sqlite::SqliteArguments> {
    match value {
        Value::Null => query.bind(None::<String>),
        Value::Integer(i) => query.bind(*i),
        Value::Real(r) => query.bind(*r),
        Value::Text(t) => query.bind(t.clone()),
    }
}

async fn local_rule(conn: &mut SqliteConnection, page: &str) -> AppResult<Option<String>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM page_recurrence_rules WHERE page_id = ?")
            .bind(page)
            .fetch_optional(&mut *conn)
            .await?,
    )
}

fn split_key(key: &str) -> (&str, &str) {
    key.split_once('/').unwrap_or((key, ""))
}

/// Writes every synced column of a live row, creating it if this device doesn't have it.
async fn write_row(
    conn: &mut SqliteConnection,
    entity: &EntityMap,
    key: &str,
    row: &RowState,
) -> AppResult<()> {
    let columns: Vec<&str> = entity
        .fields
        .iter()
        .flat_map(|f| f.columns.iter().copied())
        .collect();
    let values: Vec<&Value> = row.fields.iter().flat_map(|f| f.values.iter()).collect();
    let stamp = wall_time(row.newest());

    // Identity columns, by entity: a row id, or the parts of a domain key mapped to this device's rows.
    let (identity_columns, identity_values): (Vec<&str>, Vec<String>) = match entity.entity {
        Entity::Page | Entity::Folder => (vec!["id", "updated_at"], vec![key.to_owned(), stamp]),
        Entity::Schedule | Entity::Reminder | Entity::FocusSession => {
            (vec!["id"], vec![key.to_owned()])
        }
        Entity::Tag => (vec!["id", "name"], vec![crate::fresh::id(), key.to_owned()]),
        Entity::Rule => {
            let id = local_rule(conn, key)
                .await?
                .unwrap_or_else(crate::fresh::id);
            (vec!["id", "page_id"], vec![id, key.to_owned()])
        }
        Entity::Override => {
            let (page, date) = split_key(key);
            let rule = local_rule(conn, page)
                .await?
                .ok_or_else(|| AppError::Internal(format!("override {key} has no rule here")))?;
            let id: Option<String> = sqlx::query_scalar(
                "SELECT id FROM page_schedules WHERE rule_id = ? AND original_date = ?",
            )
            .bind(&rule)
            .bind(date)
            .fetch_optional(&mut *conn)
            .await?;
            (
                vec!["id", "page_id", "rule_id", "original_date"],
                vec![
                    id.unwrap_or_else(crate::fresh::id),
                    page.to_owned(),
                    rule,
                    date.to_owned(),
                ],
            )
        }
        Entity::Completed | Entity::Skipped => {
            let (page, date) = split_key(key);
            (
                vec!["page_id", "occurrence_date"],
                vec![page.to_owned(), date.to_owned()],
            )
        }
        Entity::PageTag => {
            let (page, tag) = split_key(key);
            sqlx::query("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)")
                .bind(crate::fresh::id())
                .bind(tag)
                .execute(&mut *conn)
                .await?;
            sqlx::query("INSERT OR IGNORE INTO page_tags (page_id, tag_id) SELECT ?, id FROM tags WHERE name = ?")
                .bind(page)
                .bind(tag)
                .execute(&mut *conn)
                .await?;
            return Ok(());
        }
        Entity::Body => {
            let [content, version] = values[..] else {
                return Err(AppError::Internal(format!("body {key} has no version")));
            };
            let query = sqlx::query("UPDATE pages SET content_schema_version = ? WHERE id = ?");
            bind_value(query, version)
                .bind(key)
                .execute(&mut *conn)
                .await?;
            let content = match content {
                Value::Text(content) => content.as_str(),
                _ => "",
            };
            crate::page_chunks::write_body(&mut *conn, key, content).await?;
            return Ok(());
        }
        Entity::Asset => return Ok(()),
    };

    let conflict_target = match entity.entity {
        Entity::Tag => "name",
        Entity::Rule => "page_id",
        Entity::Completed | Entity::Skipped => "page_id, occurrence_date",
        _ => "id",
    };
    let all_columns: Vec<&str> = identity_columns
        .iter()
        .copied()
        .chain(columns.iter().copied())
        .collect();
    let updates: Vec<String> = columns
        .iter()
        .chain(identity_columns.iter().filter(|c| **c == "updated_at"))
        .map(|c| format!("{c} = excluded.{c}"))
        .collect();
    let on_conflict = if updates.is_empty() || entity.lifecycle == Lifecycle::CreateOnly {
        "DO NOTHING".to_owned()
    } else {
        format!("DO UPDATE SET {}", updates.join(", "))
    };
    let sql = format!(
        "INSERT INTO {} ({}) VALUES ({}) ON CONFLICT ({conflict_target}) {on_conflict}",
        entity.table,
        all_columns.join(", "),
        vec!["?"; all_columns.len()].join(", "),
    );
    let mut query = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()));
    for value in &identity_values {
        query = query.bind(value.clone());
    }
    for value in &values {
        query = bind_value(query, value);
    }
    query.execute(&mut *conn).await?;
    Ok(())
}

async fn delete_row(conn: &mut SqliteConnection, entity: &EntityMap, key: &str) -> AppResult<()> {
    let covers = entity.covers.unwrap_or("1");
    let sql = format!(
        "DELETE FROM {} WHERE rowid IN (SELECT t.rowid FROM {} AS t WHERE ({covers}) AND {} = ?)",
        entity.table, entity.table, entity.key
    )
    .replace("{row}", "t");
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(key)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// A write here outlived another device's purge of `name`. Every other device removed the row, and
/// for a page everything that hung off it, so this device sends them again as a fresh write at a new
/// clock. Sent with their old clocks, the outcome would depend on the order the devices heard of the
/// purge, the revival and each other's older edits; re-stamped, every device takes this copy whole.
async fn revive(conn: &mut SqliteConnection, name: &RecordName) -> AppResult<()> {
    let clock = advance_clock(conn).await?.to_string();

    for row in with_parts(conn, name).await? {
        let Some(entity) = entity_map(row.entity) else {
            continue;
        };
        let all: i64 = (1i64 << entity.fields.len()) - 1;
        let stamped = clock.repeat(entity.fields.len() + 1);
        sqlx::query(
            "INSERT INTO replica_clocks (entity, key, clocks) VALUES (?, ?, ?)
             ON CONFLICT (entity, key) DO UPDATE SET clocks = excluded.clocks",
        )
        .bind(row.entity.prefix())
        .bind(&row.key)
        .bind(&stamped)
        .execute(&mut *conn)
        .await?;
        sqlx::query(
            "INSERT INTO replica_ops (entity, key, fields, deleted, clock) VALUES (?, ?, ?, 0, ?)
             ON CONFLICT (entity, key) DO UPDATE SET fields = excluded.fields, deleted = 0,
               clock = excluded.clock",
        )
        .bind(row.entity.prefix())
        .bind(&row.key)
        .bind(all)
        .bind(&clock)
        .execute(&mut *conn)
        .await?;
    }
    Ok(())
}

/// The record's own row, if it's here, and everything that hangs off it.
pub(super) async fn with_parts(
    conn: &mut SqliteConnection,
    name: &RecordName,
) -> AppResult<Vec<RecordName>> {
    let Some(owner) = entity_map(name.entity) else {
        return Ok(Vec::new());
    };
    let is_page = name.entity == Entity::Page;
    let mut rows = Vec::new();
    for entity in super::manifest::ENTITIES {
        let rows_sql = match (entity.scope, entity.cascades_from(owner)) {
            _ if entity.entity == name.entity => format!("{} = ?", entity.key),
            (super::manifest::Scope::Page(column), _) if is_page => format!("t.{column} = ?"),
            (_, Some(column)) => format!("t.{column} = ?"),
            _ => continue,
        };
        let covers = entity.covers.unwrap_or("1");
        let sql = format!(
            "SELECT {} FROM {} AS t WHERE ({covers}) AND {rows_sql}",
            entity.key, entity.table
        )
        .replace("{row}", "t");
        let keys: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
            .bind(&name.key)
            .fetch_all(&mut *conn)
            .await?;
        rows.extend(
            keys.into_iter()
                .map(|key| RecordName::live(entity.entity, key)),
        );
    }

    Ok(rows)
}

#[cfg(test)]
#[path = "apply_tests.rs"]
mod tests;
