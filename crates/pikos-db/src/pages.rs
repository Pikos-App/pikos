use serde::{Deserialize, Deserializer, Serialize};

use crate::error::{AppError, AppResult};
use crate::{now_iso, now_local_iso};

/// Deserializes a field that may be missing OR explicitly null.
/// - Missing field → `None` (via `#[serde(default)]` on the struct)
/// - Explicit `null` → `Some(Value::Null)`
/// - Any other value → `Some(value)`
///
/// ts-rs can't read `deserialize_with`, so each field using this carries an explicit
/// `#[ts(type = "…", optional)]`; the `serde_json::Value` it would export says nothing about
/// the wire.
pub(crate) fn deserialize_nullable<'de, D>(
    deserializer: D,
) -> Result<Option<serde_json::Value>, D::Error>
where
    D: Deserializer<'de>,
{
    serde_json::Value::deserialize(deserializer).map(Some)
}

#[derive(sqlx::FromRow)]
struct PageRow {
    id: String,
    folder_id: Option<String>,
    title: String,
    subtitle: Option<String>,
    #[sqlx(rename = "body")]
    content: String,
    content_text: Option<String>,
    status: String,
    priority: i64,
    tags: String, // JSON array
    sort_order: i64,
    scheduled_start: Option<String>,
    scheduled_end: Option<String>,
    completed_at: Option<String>,
    links: Option<String>, // JSON array
    parent_id: Option<String>,
    last_opened_at: Option<String>,
    created_at: String,
    updated_at: String,
    content_schema_version: i64,
    schedule_locked: bool,
    detach_is_reversible: bool,
    sync_state: Option<String>,
    timezone: Option<String>,
    completed_occurrences: Option<String>,
    skipped_occurrences: Option<String>,
    mirror_location: Option<String>,
    mirror_attendees: Option<String>,
    pending_description: Option<String>,
    sync_created_at: Option<String>,
    is_recurring: bool,
    row_seq: i64,
    series_id: Option<String>,
    deleted_at: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct Page {
    pub id: String,
    /// `null` for a page in the Inbox.
    #[ts(optional = false)]
    pub folder_id: Option<String>,
    pub title: String,
    /// One-line summary, shown in the page list and on calendar blocks.
    pub subtitle: Option<String>,
    /// A Tiptap document, JSON-encoded — not markdown.
    pub content: String,
    /// Plain text the writer extracts from `content` so search can index it. Not for display,
    /// and never serialized: at 500,000 words it is 2.5 MB no reader of a page needs.
    #[serde(skip)]
    pub content_text: Option<String>,
    #[ts(type = "'not_started' | 'done' | 'skipped'")]
    pub status: String,
    #[ts(type = "0 | 1 | 2 | 3 | 4")]
    pub priority: i64,
    pub tags: Vec<String>,
    /// Hand-arranged position within the folder.
    #[ts(type = "number")]
    pub sort_order: i64,
    /// Local wall-clock, never UTC: `YYYY-MM-DD` for an all-day page,
    /// `YYYY-MM-DDTHH:MM:SS` for a timed one. The shape is what distinguishes them.
    pub scheduled_start: Option<String>,
    /// Same shape as the start. For an all-day span this is the last day the page
    /// covers, not the day after it.
    pub scheduled_end: Option<String>,
    /// Local wall-clock, set when the page was marked done.
    pub completed_at: Option<String>,
    /// Ids of pages this one links to, derived from `content` on every write.
    #[ts(as = "Option<Vec<String>>", optional)]
    pub links: Vec<String>,
    /// The page this one is nested under, if any.
    pub parent_id: Option<String>,
    pub last_opened_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    #[ts(type = "number")]
    /// Which Tiptap document schema produced `content`. A client finding a version above its own
    /// must not save over the document, or it drops node types it can't represent.
    pub content_schema_version: i64,
    /// True while a calendar owns this page's schedule. Its title, dates and
    /// recurrence are read-only, and the calendar block can't be dragged or resized.
    pub schedule_locked: bool,
    /// How this page's calendar link stands: `active` mirrors a live event,
    /// `detached` was severed and the page is now the user's outright, `tombstoned`
    /// was deleted locally. `null` for a page created in Pikos.
    #[ts(type = "'active' | 'detached' | 'tombstoned' | null", optional)]
    pub sync_state: Option<String>,
    /// Whether a detached page could rejoin its calendar. True when the calendar is switched
    /// off or its account disconnected, which the user can reverse; false when the event is
    /// gone from the provider. Meaningless unless `sync_state` is `detached`.
    pub detach_is_reversible: bool,
    /// IANA zone the schedule was authored in. Only read for a page a calendar owns, which
    /// renders at its true instant (3pm in Berlin shows as 2pm in London). A page created in
    /// Pikos floats at its wall-clock time everywhere.
    pub timezone: Option<String>,
    /// For a repeating page: each completed occurrence's date (`YYYY-MM-DD`) mapped
    /// to the page that records it. Completed occurrences stop rendering, and
    /// un-completing one is routed by that id. `null` when none are done.
    pub completed_occurrences: Option<std::collections::HashMap<String, String>>,
    /// Occurrence dates (`YYYY-MM-DD`) dismissed from a repeating page. They stop
    /// rendering and are skipped when working out what's next due.
    pub skipped_occurrences: Option<Vec<String>>,
    /// Where the event is, as the calendar reports it. Read-only, and shown only
    /// while a calendar still owns the page.
    pub mirror_location: Option<String>,
    /// Attendee email addresses, as the calendar reports them. Read-only.
    pub mirror_attendees: Option<Vec<String>>,
    /// A description change from the calendar that wasn't applied, because the body
    /// had been edited here. Offered to the user rather than overwriting their work.
    pub pending_description: Option<String>,
    /// The day this page first synced. Occurrences of a repeating event from before it aren't
    /// rendered, because the calendar was never asked about that period. (See
    /// `synced_head_floor` for why this day and not the backfill window.)
    pub synced_since: Option<String>,
    /// Whether this page repeats, without having to load its rule.
    pub is_recurring: bool,
    /// The change counter's value at this row's last change, its own or a child row's. A copy
    /// held elsewhere is current while its number is at least this. Always set when read.
    #[ts(type = "number | null", optional)]
    pub row_seq: Option<i64>,
    /// For a done clone of a recurring page's occurrence, the series it was done from, so
    /// unticking it finds the series without searching every one.
    pub series_id: Option<String>,
    /// Whether the page is in the trash. Reads by id return a trashed page, so a caller that
    /// keeps one open can tell.
    #[serde(skip)]
    pub is_trashed: bool,
}

impl From<PageRow> for Page {
    fn from(row: PageRow) -> Self {
        let id = &row.id;
        let tags = stored_json(id, "tags", Some(&row.tags)).unwrap_or_default();
        let links = stored_json(id, "links", row.links.as_deref()).unwrap_or_default();
        let completed_occurrences = stored_json(
            id,
            "completed_occurrences",
            row.completed_occurrences.as_deref(),
        );
        let skipped_occurrences = stored_json(
            id,
            "skipped_occurrences",
            row.skipped_occurrences.as_deref(),
        );
        let mirror_attendees = stored_json(id, "mirror_attendees", row.mirror_attendees.as_deref());
        Page {
            detach_is_reversible: row.detach_is_reversible,
            is_trashed: row.deleted_at.is_some(),
            id: row.id,
            folder_id: row.folder_id,
            title: row.title,
            subtitle: row.subtitle,
            content: row.content,
            content_text: row.content_text,
            status: row.status,
            priority: row.priority,
            tags,
            sort_order: row.sort_order,
            scheduled_start: row.scheduled_start,
            scheduled_end: row.scheduled_end,
            completed_at: row.completed_at,
            links,
            parent_id: row.parent_id,
            last_opened_at: row.last_opened_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
            content_schema_version: row.content_schema_version,
            schedule_locked: row.schedule_locked,
            sync_state: row.sync_state,
            timezone: row.timezone,
            completed_occurrences,
            skipped_occurrences,
            mirror_location: row.mirror_location,
            mirror_attendees,
            pending_description: row.pending_description,
            synced_since: row
                .sync_created_at
                .as_deref()
                .and_then(crate::sync::local_day_of),
            is_recurring: row.is_recurring,
            row_seq: Some(row.row_seq),
            series_id: row.series_id,
        }
    }
}

/// A JSON column of a page row as shown: `None` when the column is NULL or doesn't parse, and
/// one that doesn't parse is logged with the page and column, never the value.
pub(crate) fn stored_json<T: serde::de::DeserializeOwned>(
    page_id: &str,
    column: &str,
    raw: Option<&str>,
) -> Option<T> {
    match serde_json::from_str(raw?) {
        Ok(value) => Some(value),
        Err(e) => {
            let summary = AppError::from(e).log_summary();
            log::warn!("page {page_id}: {column} is unreadable ({summary}), shown as empty");
            None
        }
    }
}

#[derive(sqlx::FromRow)]
pub(crate) struct PageSummaryRow {
    id: String,
    folder_id: Option<String>,
    title: String,
    subtitle: Option<String>,
    status: String,
    priority: i64,
    tags: String,
    sort_order: i64,
    scheduled_start: Option<String>,
    scheduled_end: Option<String>,
    completed_at: Option<String>,
    links: Option<String>,
    parent_id: Option<String>,
    last_opened_at: Option<String>,
    created_at: String,
    updated_at: String,
    schedule_locked: bool,
    detach_is_reversible: bool,
    sync_state: Option<String>,
    timezone: Option<String>,
    completed_occurrences: Option<String>,
    skipped_occurrences: Option<String>,
    mirror_location: Option<String>,
    mirror_attendees: Option<String>,
    pending_description: Option<String>,
    sync_created_at: Option<String>,
    is_recurring: bool,
    row_seq: i64,
    series_id: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct PageSummary {
    pub id: String,
    #[ts(optional = false)]
    pub folder_id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    #[ts(type = "'not_started' | 'done' | 'skipped'")]
    pub status: String,
    #[ts(type = "0 | 1 | 2 | 3 | 4")]
    #[ts(type = "number")]
    pub priority: i64,
    pub tags: Vec<String>,
    #[ts(type = "number")]
    pub sort_order: i64,
    pub scheduled_start: Option<String>,
    pub scheduled_end: Option<String>,
    pub completed_at: Option<String>,
    #[ts(as = "Option<Vec<String>>", optional)]
    pub links: Vec<String>,
    pub parent_id: Option<String>,
    pub last_opened_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Derived, not a stored column. See `Page::schedule_locked`.
    pub schedule_locked: bool,
    /// See `Page::sync_state`.
    #[ts(type = "'active' | 'detached' | 'tombstoned' | null", optional)]
    pub sync_state: Option<String>,
    /// See `Page::detach_is_reversible`.
    pub detach_is_reversible: bool,
    /// See `Page::timezone`.
    pub timezone: Option<String>,
    /// See `Page::completed_occurrences`.
    pub completed_occurrences: Option<std::collections::HashMap<String, String>>,
    /// See `Page::skipped_occurrences`.
    pub skipped_occurrences: Option<Vec<String>>,
    /// See `Page::mirror_location`.
    pub mirror_location: Option<String>,
    /// See `Page::mirror_attendees`.
    pub mirror_attendees: Option<Vec<String>>,
    /// See `Page::pending_description`.
    pub pending_description: Option<String>,
    /// See `Page::synced_since`.
    pub synced_since: Option<String>,
    /// See `Page::is_recurring`.
    pub is_recurring: bool,
    /// See `Page::row_seq`.
    #[ts(type = "number | null", optional)]
    pub row_seq: Option<i64>,
    /// See `Page::series_id`.
    pub series_id: Option<String>,
}

impl From<PageSummaryRow> for PageSummary {
    fn from(row: PageSummaryRow) -> Self {
        let id = &row.id;
        let tags = stored_json(id, "tags", Some(&row.tags)).unwrap_or_default();
        let links = stored_json(id, "links", row.links.as_deref()).unwrap_or_default();
        let completed_occurrences = stored_json(
            id,
            "completed_occurrences",
            row.completed_occurrences.as_deref(),
        );
        let skipped_occurrences = stored_json(
            id,
            "skipped_occurrences",
            row.skipped_occurrences.as_deref(),
        );
        let mirror_attendees = stored_json(id, "mirror_attendees", row.mirror_attendees.as_deref());
        PageSummary {
            detach_is_reversible: row.detach_is_reversible,
            id: row.id,
            folder_id: row.folder_id,
            title: row.title,
            subtitle: row.subtitle,
            status: row.status,
            priority: row.priority,
            tags,
            sort_order: row.sort_order,
            scheduled_start: row.scheduled_start,
            scheduled_end: row.scheduled_end,
            completed_at: row.completed_at,
            links,
            parent_id: row.parent_id,
            last_opened_at: row.last_opened_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
            schedule_locked: row.schedule_locked,
            sync_state: row.sync_state,
            timezone: row.timezone,
            completed_occurrences,
            skipped_occurrences,
            mirror_location: row.mirror_location,
            mirror_attendees,
            pending_description: row.pending_description,
            synced_since: row
                .sync_created_at
                .as_deref()
                .and_then(crate::sync::local_day_of),
            is_recurring: row.is_recurring,
            row_seq: Some(row.row_seq),
            series_id: row.series_id,
        }
    }
}

pub(crate) const SUMMARY_COLUMNS: &str =
    "id, folder_id, title, subtitle, status, priority, tags, sort_order, \
     scheduled_start, scheduled_end, completed_at, links, \
     parent_id, last_opened_at, created_at, updated_at, row_seq";

/// Appended to every page-hydrating SELECT to populate the derived sync columns. Correlated on
/// the unqualified `pages.id`, so it works whether or not the query aliases the table.
pub(crate) const SYNC_DERIVED_SELECT: &str = ", EXISTS(SELECT 1 FROM page_sync \
     WHERE page_sync.page_id = pages.id AND page_sync.sync_state = 'active') \
     AS schedule_locked\
     , (SELECT sync_state FROM page_sync WHERE page_sync.page_id = pages.id) AS sync_state\
     , EXISTS(SELECT 1 FROM page_sync sy \
         JOIN sync_calendar sc ON sc.account_id = sy.account_id \
              AND sc.calendar_id = sy.calendar_id \
         JOIN sync_account sa ON sa.id = sc.account_id \
         WHERE sy.page_id = pages.id \
           AND (sc.enabled = 0 OR sa.disconnected = 1)) AS detach_is_reversible\
     , NULLIF((SELECT json_group_object(occurrence_date, clone_id) FROM completed_set \
         WHERE completed_set.page_id = pages.id), '{}') AS completed_occurrences\
     , NULLIF((SELECT json_group_array(occurrence_date) FROM skip_set \
         WHERE skip_set.page_id = pages.id), '[]') AS skipped_occurrences\
     , COALESCE(\
         (SELECT timezone FROM page_recurrence_rules WHERE page_recurrence_rules.page_id = pages.id LIMIT 1), \
         (SELECT timezone FROM page_schedules WHERE page_schedules.page_id = pages.id LIMIT 1)) \
     AS timezone\
     , (SELECT mirror_location FROM page_sync WHERE page_sync.page_id = pages.id) AS mirror_location\
     , (SELECT mirror_attendees FROM page_sync WHERE page_sync.page_id = pages.id) AS mirror_attendees\
     , (SELECT pending_description FROM page_sync WHERE page_sync.page_id = pages.id) AS pending_description\
     , (SELECT created_at FROM page_sync WHERE page_sync.page_id = pages.id) AS sync_created_at\
     , EXISTS(SELECT 1 FROM page_recurrence_rules \
         WHERE page_recurrence_rules.page_id = pages.id) AS is_recurring\
     , (SELECT page_id FROM completed_set WHERE completed_set.clone_id = pages.id LIMIT 1) \
     AS series_id";

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct NewPage {
    /// The id to create the page under, else a new one. An import names its pages' ids before
    /// writing any, so a page can link to one written after it in a single write.
    #[serde(default)]
    pub id: Option<String>,
    pub folder_id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub content: String,
    pub status: String,
    #[ts(type = "number")]
    pub priority: i64,
    #[serde(default)]
    pub tags: Vec<String>,
    pub scheduled_start: Option<String>,
    pub scheduled_end: Option<String>,
    pub completed_at: Option<String>,
    pub parent_id: Option<String>,
    pub last_opened_at: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    /// The file an import read the page from: see [`crate::reads::list_imported_pages`].
    #[serde(default)]
    pub import_path: Option<String>,
}

/// `serde_json::Value` fields can be explicitly set to null (vs. omitted = unchanged).
#[derive(Debug, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, optional_fields = nullable)]
pub struct PageUpdate {
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub folder_id: Option<serde_json::Value>,
    pub title: Option<String>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub subtitle: Option<serde_json::Value>,
    pub content: Option<String>,
    /// The body an editor's `content` was typed over. Given, the content lands only over that
    /// body; over any other it is merged against it first, so an edit made elsewhere since the
    /// editor loaded is never overwritten. A body rather than the sync clock, because a write from
    /// the CLI with sync off moves no clock.
    pub base_content: Option<String>,
    #[ts(type = "'not_started' | 'done' | 'skipped'", optional)]
    pub status: Option<String>,
    #[ts(type = "number", optional)]
    pub priority: Option<i64>,
    pub tags: Option<Vec<String>>,
    #[ts(type = "number", optional)]
    pub sort_order: Option<i64>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub scheduled_start: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub scheduled_end: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub completed_at: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub parent_id: Option<serde_json::Value>,
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub last_opened_at: Option<serde_json::Value>,
}

#[derive(Debug, Deserialize, Default, ts_rs::TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, optional_fields = nullable)]
pub struct PageFilter {
    /// None = no folder filter; Value::Null = inbox (folder_id IS NULL); Value::String = specific folder
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub folder_id: Option<serde_json::Value>,
    #[ts(type = "'not_started' | 'done' | 'skipped'", optional)]
    pub status: Option<String>,
    #[ts(type = "number", optional)]
    pub priority: Option<i64>,
    pub tags: Option<Vec<String>>,
    pub query: Option<String>,
    pub scheduled_after: Option<String>,
    pub scheduled_before: Option<String>,
    /// When Some(true), restrict to rows where scheduled_start IS NOT NULL, so the calendar
    /// can pull completed scheduled pages without the unscheduled ones.
    pub has_schedule: Option<bool>,
    /// When Some(true), restrict to pages neither done nor skipped, the SQL form of `isOpen`.
    pub open_only: Option<bool>,
}

/// Synchronises the normalised tag tables for a page, on a transaction executor so the caller
/// can bundle it with the `pages` row write: `pages.tags` (FTS indexes it) and `page_tags`
/// (queries hit it) must stay in sync.
async fn upsert_page_tags_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
    tags: &[String],
) -> AppResult<()> {
    // Tags are stored trimmed and lowercase, deduped in input order; the result also rewrites
    // `pages.tags` so it can't drift from the join.
    let mut seen = std::collections::HashSet::new();
    let mut normalized: Vec<String> = Vec::new();

    for tag in tags {
        let tag = tag.trim().to_lowercase();
        if tag.is_empty() || !seen.insert(tag.clone()) {
            continue;
        }
        normalized.push(tag);
    }
    let tags_json = serde_json::to_string(&normalized).unwrap_or_else(|_| "[]".to_string());

    // Only the tags that went are removed: one removed and added back would sync as a new add,
    // beating a removal another device made meanwhile.
    sqlx::query(
        "DELETE FROM page_tags WHERE page_id = ? AND tag_id NOT IN
           (SELECT tags.id FROM tags JOIN json_each(?) AS kept ON tags.name = kept.value)",
    )
    .bind(page_id)
    .bind(&tags_json)
    .execute(&mut **tx)
    .await?;

    for tag in &normalized {
        let tag_id = crate::fresh::id();
        sqlx::query("INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)")
            .bind(&tag_id)
            .bind(tag)
            .execute(&mut **tx)
            .await?;

        sqlx::query(
            "INSERT OR IGNORE INTO page_tags (page_id, tag_id) \
             SELECT ?, id FROM tags WHERE name = ?",
        )
        .bind(page_id)
        .bind(tag)
        .execute(&mut **tx)
        .await?;
    }

    sqlx::query("UPDATE pages SET tags = ? WHERE id = ?")
        .bind(&tags_json)
        .bind(page_id)
        .execute(&mut **tx)
        .await?;

    Ok(())
}

/// Every column of a page, the sync-derived ones, and its body as `body`, for a [`PageRow`].
fn page_row_select() -> String {
    let body = crate::page_chunks::body_sql("pages.id");
    format!("SELECT *{SYNC_DERIVED_SELECT}, {body} AS body FROM pages")
}

async fn fetch_page(pool: &sqlx::SqlitePool, id: &str) -> AppResult<Page> {
    // sql-ok: page_row_select is built from compile-time constants
    sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(format!(
        "{} WHERE id = ?",
        page_row_select()
    )))
    .bind(id)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Page not found: {id}")))
    .map(Page::from)
}

/// [`fetch_page`] with its body already known, so a long page isn't rejoined from its chunks.
async fn fetch_page_with_body(pool: &sqlx::SqlitePool, id: &str, body: String) -> AppResult<Page> {
    // sql-ok: SYNC_DERIVED_SELECT is a compile-time constant
    let sql = format!("SELECT *{SYNC_DERIVED_SELECT}, ? AS body FROM pages WHERE id = ?");
    sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(body)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Page not found: {id}")))
        .map(Page::from)
}

async fn next_sort_order(
    executor: impl sqlx::SqliteExecutor<'_>,
    folder_id: Option<&str>,
) -> AppResult<i64> {
    Ok(sqlx::query_scalar(
        "SELECT COALESCE(MAX(sort_order) + ?, 0) FROM pages WHERE folder_id IS ?",
    )
    .bind(crate::moves::ORDER_SPACING)
    .bind(folder_id)
    .fetch_one(executor)
    .await?)
}

/// Every status a page can hold. Database triggers refuse anything else, so widening the set
/// takes a migration as well as this list.
pub const PAGE_STATUSES: &[&str] = &["not_started", "done", "skipped"];

/// Refuses a status the app doesn't know, as an input error naming the field rather than the
/// storage error the database's own refusal would be.
fn ensure_known_status(status: &str) -> AppResult<()> {
    let is_known = PAGE_STATUSES.contains(&status);
    if is_known {
        return Ok(());
    }

    Err(AppError::Invalid(format!(
        "status must be one of {}, not {status:?}",
        PAGE_STATUSES.join(", ")
    )))
}

/// The `links` column for a body: the ids of the pages it links to, as a JSON array.
///
/// Derived here, in the one writer, rather than sent by each client, so the app, the CLI and
/// the phone can't disagree about what a page links to.
pub(crate) fn links_of(content: &str) -> String {
    let has_no_links = !content.contains("\"pageLink\"");
    if has_no_links {
        return "[]".to_string();
    }

    let targets = serde_json::from_str::<serde_json::Value>(content)
        .map(|doc| pikos_core::page_links::link_targets(&doc))
        .unwrap_or_default();
    serde_json::to_string(&targets).unwrap_or_else(|_| "[]".to_string())
}

pub async fn create_page_impl(pool: &sqlx::SqlitePool, data: NewPage) -> AppResult<Page> {
    ensure_known_status(&data.status)?;
    ensure_not_calendar_folder(pool, data.folder_id.as_deref()).await?;

    let id = data.id.clone().unwrap_or_else(crate::fresh::id);
    let sort_order = next_sort_order(pool, data.folder_id.as_deref()).await?;

    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        insert_page_tx(&mut tx, &id, &data, sort_order).await?;
        tx.commit().await?;
        Ok::<(), AppError>(())
    })
    .await?;

    fetch_page(pool, &id).await
}

/// A new page with the date and reminders it starts with.
#[derive(Debug)]
pub struct DatedPage {
    /// Its own `scheduled_start` and `scheduled_end` are left empty: the date is `date`.
    pub page: NewPage,
    pub date: Option<PageDate>,
    /// Minutes before the start, as [`crate::reminders::create_page_reminder`] takes them.
    pub reminders: Vec<i64>,
}

#[derive(Debug)]
pub struct PageDate {
    pub start: String,
    pub end: Option<String>,
}

/// Creates every page in one transaction with its date and reminders, so a failure leaves none of
/// them and trying again can't add one twice.
pub async fn create_dated_pages_impl(
    pool: &sqlx::SqlitePool,
    pages: Vec<DatedPage>,
) -> AppResult<Vec<Page>> {
    for new in &pages {
        ensure_known_status(&new.page.status)?;
        ensure_not_calendar_folder(pool, new.page.folder_id.as_deref()).await?;
    }

    let ids = crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        let mut ids = Vec::with_capacity(pages.len());

        for new in &pages {
            let id = new.page.id.clone().unwrap_or_else(crate::fresh::id);
            let sort_order = next_sort_order(&mut *tx, new.page.folder_id.as_deref()).await?;
            insert_page_tx(&mut tx, &id, &new.page, sort_order).await?;

            if let Some(date) = &new.date {
                crate::schedules::insert_first_schedule_tx(&mut tx, &id, date).await?;
            }

            for minutes_before in &new.reminders {
                crate::reminders::create_page_reminder_tx(&mut tx, &id, *minutes_before).await?;
            }

            ids.push(id);
        }

        tx.commit().await?;
        Ok(ids)
    })
    .await?;

    let mut created = Vec::with_capacity(ids.len());
    for id in &ids {
        created.push(fetch_page(pool, id).await?);
    }

    Ok(created)
}

/// Only the reconciler seeds a calendar folder; a page created there would be trapped by the
/// placement lock in [`update_page_impl`].
async fn ensure_not_calendar_folder(
    pool: &sqlx::SqlitePool,
    folder_id: Option<&str>,
) -> AppResult<()> {
    let Some(folder_id) = folder_id else {
        return Ok(());
    };

    let is_calendar_folder: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ? AND is_external_calendar = 1)",
    )
    .bind(folder_id)
    .fetch_one(pool)
    .await?;
    if is_calendar_folder {
        return Err(AppError::Conflict(
            "Pages cannot be created in an external calendar folder".to_string(),
        ));
    }

    Ok(())
}

/// Takes a transaction, so a crash can't leave search (driven by `pages.tags`) disagreeing with
/// the join table.
async fn insert_page_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    id: &str,
    data: &NewPage,
    sort_order: i64,
) -> AppResult<()> {
    let now = now_iso();
    let created_at = data.created_at.as_deref().unwrap_or(&now);
    let updated_at = data.updated_at.as_deref().unwrap_or(&now);
    let tags_json = serde_json::to_string(&data.tags).unwrap_or_else(|_| "[]".to_string());

    sqlx::query(
        "INSERT INTO pages (id, folder_id, title, subtitle, content_text, status,
         priority, tags, sort_order, scheduled_start, scheduled_end, completed_at,
         links, parent_id, last_opened_at, created_at, updated_at,
         import_path, content_schema_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(&data.folder_id)
    .bind(&data.title)
    .bind(&data.subtitle)
    .bind(crate::pool::extract_text_from_tiptap(&data.content))
    .bind(&data.status)
    .bind(data.priority)
    .bind(&tags_json)
    .bind(sort_order)
    .bind(&data.scheduled_start)
    .bind(&data.scheduled_end)
    .bind(&data.completed_at)
    .bind(links_of(&data.content))
    .bind(&data.parent_id)
    .bind(&data.last_opened_at)
    .bind(created_at)
    .bind(updated_at)
    .bind(&data.import_path)
    // Stamped explicitly so the version follows the writer that produced the content.
    .bind(crate::CONTENT_SCHEMA_VERSION)
    .execute(&mut **tx)
    .await?;
    crate::page_chunks::write_body(&mut **tx, id, &data.content).await?;

    upsert_page_tags_tx(tx, id, &data.tags).await?;

    Ok(())
}

/// How many times a body typed over an older one is merged and tried again. Each retry means
/// another write landed between the merge and the save, so even a second is rare.
const BODY_MERGE_ATTEMPTS: usize = 5;

/// Writes `updates` to page `id`. A body the page already has is dropped from the write, because
/// writing it back would re-stamp the schema version, which stamps the body's sync clock and lets
/// the no-op beat a real edit from another device, and would claim a calendar page for the person.
pub async fn update_page_impl(
    pool: &sqlx::SqlitePool,
    id: String,
    mut updates: PageUpdate,
) -> AppResult<Page> {
    if let Some(status) = &updates.status {
        ensure_known_status(status)?;
    }

    for _ in 0..BODY_MERGE_ATTEMPTS {
        let mut stored = None;
        let mut typed_over_rev = None;
        let mut is_typed_over_older = false;
        if let Some(content) = &updates.content {
            stored = crate::page_chunks::stored_body(pool, &id).await?;
            let is_unchanged = stored.as_ref().is_some_and(|stored| stored.holds(content));
            if is_unchanged {
                updates.content = None;
            } else {
                ensure_body_from_this_build(pool, &id).await?;
            }

            if let (Some(base), Some(stored), Some(_)) =
                (&updates.base_content, &stored, &updates.content)
            {
                is_typed_over_older = !stored.holds(base);
                typed_over_rev = Some(stored.rev);
            }
        }

        let is_written =
            !is_typed_over_older && write_page_update(pool, &id, &updates, typed_over_rev).await?;
        let has_merged = !is_written && merge_over_stored_body(pool, &id, &mut updates).await?;
        if has_merged {
            continue;
        }

        let body = match (is_written, &updates.content, &stored) {
            (true, Some(content), _) => crate::page_chunks::stored_form(content),
            (true, None, Some(stored)) => stored.joined(),
            _ => return fetch_page(pool, &id).await,
        };
        return fetch_page_with_body(pool, &id, body).await;
    }

    Err(AppError::Conflict(format!(
        "page {id} kept changing while its body was being saved"
    )))
}

/// Places `blocks` in a page's body by `edit`, from the CLI and MCP. Written over the body it was
/// spliced into, so a save landing between the read and the write is merged with the edit, not
/// overwritten; an edit that leaves the body as it was writes nothing.
pub async fn edit_page_section_impl(
    pool: &sqlx::SqlitePool,
    id: &str,
    edit: &pikos_core::body_section::SectionEdit,
    blocks: &[serde_json::Value],
) -> AppResult<Page> {
    let Some(stored) = live_body(pool, id).await? else {
        return Err(AppError::NotFound(format!("page {id}")));
    };

    let content = pikos_core::body_section::edit_section(&stored, edit, blocks)
        .map_err(|pikos_core::body_section::Unplaced(why)| AppError::Invalid(why))?;

    update_page_impl(
        pool,
        id.to_string(),
        PageUpdate {
            content: Some(content),
            base_content: Some(stored),
            ..Default::default()
        },
    )
    .await
}

/// What a write of a page's text did, for a reply that needn't repeat the page.
#[derive(Debug)]
pub struct BodyEdited {
    pub page: Page,
    /// The edited lines of the page's markdown with a line either side, each numbered; empty for
    /// a whole-body write.
    pub excerpt: String,
    /// The `[[titles]]` the write left as text: no page has the title, or several do and the page
    /// linked none of them before.
    pub unresolved_links: Vec<String>,
}

/// Applies `edits` to a page's text as `pikos_core::body_edit::edit_body` does, all or none, from
/// MCP. Written over the body the edits were applied to, like [`edit_page_section_impl`].
pub async fn edit_page_body_impl(
    pool: &sqlx::SqlitePool,
    id: &str,
    edits: &[pikos_core::body_edit::BodyEdit],
) -> AppResult<BodyEdited> {
    let Some(stored) = live_body(pool, id).await? else {
        return Err(AppError::NotFound(format!("page {id}")));
    };
    let linked = linked_pages(pool, id).await?;
    let titles = crate::page_links::titles_by_id(pool, &linked).await?;
    let title_of = |target: &str| titles.get(target).cloned();
    let edit = |link_to: &mut dyn FnMut(&str) -> Option<String>| {
        pikos_core::body_edit::edit_body(&stored, edits, &title_of, &mut |t| link_to(t))
            .map_err(|pikos_core::body_section::Unplaced(why)| AppError::Invalid(why))
    };

    // The titles a `[[link]]` needs looked up are known only once the edits are placed, so an edit
    // that writes one is placed again with them in hand.
    let mut wanted: Vec<String> = Vec::new();
    let mut edited = edit(&mut |title| {
        wanted.push(title.to_string());
        None
    })?;
    let mut unresolved_links: Vec<String> = Vec::new();
    if !wanted.is_empty() {
        let by_title = crate::page_links::pages_titled(pool, &wanted).await?;
        edited = edit(&mut |title| {
            let target = crate::page_links::link_for(&by_title, title, &linked);
            if target.is_none() && !unresolved_links.iter().any(|t| t == title) {
                unresolved_links.push(title.to_string());
            }
            target
        })?;
    }

    let page = update_page_impl(
        pool,
        id.to_string(),
        PageUpdate {
            content: Some(edited.content),
            base_content: Some(stored),
            ..Default::default()
        },
    )
    .await?;

    Ok(BodyEdited {
        page,
        excerpt: edited.excerpt,
        unresolved_links,
    })
}

/// Replaces a page's whole body with `markdown`, only over `version`, the `updated_at` the caller
/// read the page at: any other is refused, so a change made since is never written over unseen.
/// A save landing between that check and the write is merged, as a section edit's is.
pub async fn write_page_body_impl(
    pool: &sqlx::SqlitePool,
    id: &str,
    markdown: &str,
    version: &str,
) -> AppResult<BodyEdited> {
    // Read before the version: a save landing between the two is then refused, not taken as the base.
    let Some(stored) = live_body(pool, id).await? else {
        return Err(AppError::NotFound(format!("page {id}")));
    };
    let current: Option<String> =
        sqlx::query_scalar("SELECT updated_at FROM pages WHERE id = ? AND deleted_at IS NULL")
            .bind(id)
            .fetch_optional(pool)
            .await?;
    let Some(current) = current else {
        return Err(AppError::NotFound(format!("page {id}")));
    };
    if current != version {
        return Err(AppError::Conflict(format!(
            "page {id} has changed since version {version}; it is at {current} now. Read it again \
             and write over that version"
        )));
    }

    let mut doc = pikos_core::markdown_to_prosemirror(markdown)
        .map_err(|pikos_core::Refused(why)| AppError::Invalid(why))?;
    let linked = linked_pages(pool, id).await?;
    let by_title =
        crate::page_links::pages_titled(pool, &pikos_core::page_links::wikilink_titles(&doc))
            .await?;
    let mut unresolved_links: Vec<String> = Vec::new();
    pikos_core::page_links::resolve_wikilinks(&mut doc, &mut |title| {
        let target = crate::page_links::link_for(&by_title, title, &linked);
        if target.is_none() && !unresolved_links.iter().any(|t| t == title) {
            unresolved_links.push(title.to_string());
        }
        target
    });

    let page = update_page_impl(
        pool,
        id.to_string(),
        PageUpdate {
            content: Some(doc.to_string()),
            base_content: Some(stored),
            ..Default::default()
        },
    )
    .await?;

    Ok(BodyEdited {
        page,
        excerpt: String::new(),
        unresolved_links,
    })
}

/// The ids of the pages page `id`'s body links to now.
async fn linked_pages(pool: &sqlx::SqlitePool, id: &str) -> AppResult<Vec<String>> {
    let links: Option<String> = sqlx::query_scalar("SELECT links FROM pages WHERE id = ?")
        .bind(id)
        .fetch_optional(pool)
        .await?;

    Ok(stored_json(id, "links", links.as_deref()).unwrap_or_default())
}

/// Merges `updates`' body over the one stored now, which it was not typed over, and makes the
/// stored body its new base. False when there is nothing to merge: no base was given, or the page
/// is gone or in the trash.
async fn merge_over_stored_body(
    pool: &sqlx::SqlitePool,
    id: &str,
    updates: &mut PageUpdate,
) -> AppResult<bool> {
    let (Some(base), Some(mine)) = (&updates.base_content, &updates.content) else {
        return Ok(false);
    };
    let Some(stored) = live_body(pool, id).await? else {
        return Ok(false);
    };

    let not_a_document = |side: &str, e: serde_json::Error| {
        AppError::Invalid(format!(
            "page {id}'s {side} body is not a document ({})",
            AppError::from(e).log_summary()
        ))
    };
    let stored_doc = serde_json::from_str(&stored).map_err(|e| not_a_document("stored", e))?;
    let my_doc = serde_json::from_str(mine).map_err(|e| not_a_document("edited", e))?;
    // An unreadable base reads as an empty page, so both sides are kept whole.
    let base_doc = serde_json::from_str(base).unwrap_or_else(|e| {
        log::warn!(
            "page {id}: the base body is not a document ({}), merged as empty",
            AppError::from(e).log_summary()
        );
        serde_json::Value::Null
    });

    let merged = pikos_core::body_merge::merge_bodies(&base_doc, &stored_doc, &my_doc).to_string();
    updates.content = Some(merged);
    updates.base_content = Some(stored);
    Ok(true)
}

/// Writes `updates`, true unless the page is gone or in the trash, or `typed_over_rev` is given and
/// the body has changed since it was read at that revision.
async fn write_page_update(
    pool: &sqlx::SqlitePool,
    id: &str,
    updates: &PageUpdate,
    typed_over_rev: Option<i64>,
) -> AppResult<bool> {
    // Editing an authored field claims ownership, which decides whether an upstream delete
    // removes the page or detaches it. `last_opened_at` and `sort_order` don't author.
    let marks_ownership = updates.title.is_some()
        || updates.content.is_some()
        || updates.status.is_some()
        || updates.priority.is_some()
        || updates.tags.is_some()
        || updates.folder_id.is_some()
        || updates.subtitle.is_some()
        || updates.scheduled_start.is_some()
        || updates.scheduled_end.is_some()
        || updates.completed_at.is_some()
        || updates.parent_id.is_some();

    // Placement lock, keyed on the live sync link: nothing moves into a calendar folder and an
    // actively synced page can't leave; once detached it files anywhere.
    if let Some(ref folder_val) = updates.folder_id {
        let target_external: bool = match folder_val {
            serde_json::Value::String(target) => sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM folders WHERE id = ? AND is_external_calendar = 1)",
            )
            .bind(target)
            .fetch_one(pool)
            .await?,
            _ => false,
        };
        if target_external {
            return Err(AppError::Conflict(
                "Pages cannot be moved into an external calendar folder".to_string(),
            ));
        }
        if crate::sync::page_schedule_locked(pool, id).await? {
            return Err(AppError::Conflict(
                crate::sync::SYNCED_PLACEMENT_MSG.to_string(),
            ));
        }
    }

    // Title and schedule are calendar-owned on a synced page; the rest stays editable.
    if updates.title.is_some()
        || updates.scheduled_start.is_some()
        || updates.scheduled_end.is_some()
    {
        crate::sync::ensure_page_schedule_unlocked(pool, id).await?;
    }

    let has_updates =
        marks_ownership || updates.sort_order.is_some() || updates.last_opened_at.is_some();
    if !has_updates {
        return Ok(true);
    }

    crate::tx::retry_on_busy(|| {
        apply_page_update(pool, id, updates, typed_over_rev, marks_ownership)
    })
    .await
}

/// Refuses to write over a body a newer Pikos wrote. This build's editor may not know its nodes,
/// so the write would drop them, and the re-stamp it carries would label the loss as current and
/// give it a fresh sync clock that beats the newer device's copy.
async fn ensure_body_from_this_build(pool: &sqlx::SqlitePool, id: &str) -> AppResult<()> {
    let stored: Option<i64> = sqlx::query_scalar(
        "SELECT content_schema_version FROM pages WHERE id = ? AND deleted_at IS NULL",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;

    let newer_version = stored.filter(|v| *v > crate::CONTENT_SCHEMA_VERSION);
    if let Some(version) = newer_version {
        return Err(AppError::Conflict(format!(
            "page {id} was written by a newer version of Pikos (content schema {version}, this \
             build writes {}); update Pikos to edit it",
            crate::CONTENT_SCHEMA_VERSION
        )));
    }

    Ok(())
}

/// The body of a page not in the trash, as every reader gets it.
async fn live_body(pool: &sqlx::SqlitePool, id: &str) -> AppResult<Option<String>> {
    let body = crate::page_chunks::body_sql("pages.id");
    // sql-ok: body_sql is built from a compile-time constant
    let sql = format!("SELECT {body} FROM pages WHERE id = ? AND deleted_at IS NULL");
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(id)
        .fetch_optional(pool)
        .await?)
}

/// The write half of [`write_page_update`], retried as a unit because it can lose the WAL
/// write race to a concurrent writer (a sync poll, a calendar teardown).
///
/// Being write-first doesn't exempt it: SQLite starts the read snapshot and takes the write
/// lock inside the one UPDATE, so a loser gets BUSY or BUSY_SNAPSHOT within microseconds with
/// the busy handler never invoked, and `busy_timeout` can't cover it.
///
/// The statement is rebuilt on each attempt because a `QueryBuilder` is spent once built.
async fn apply_page_update(
    pool: &sqlx::SqlitePool,
    id: &str,
    updates: &PageUpdate,
    typed_over_rev: Option<i64>,
    marks_ownership: bool,
) -> AppResult<bool> {
    let mut builder = sqlx::QueryBuilder::<sqlx::Sqlite>::new("UPDATE pages SET ");
    let mut fields = builder.separated(", ");

    if let Some(v) = &updates.title {
        fields.push("title = ");
        fields.push_bind_unseparated(v.clone());
    }
    if let Some(v) = &updates.content {
        // Re-stamp on every content write: the stored version follows the content.
        fields.push("content_schema_version = ");
        fields.push_bind_unseparated(crate::CONTENT_SCHEMA_VERSION);
        fields.push("links = ");
        fields.push_bind_unseparated(links_of(v));
        fields.push("content_text = ");
        fields.push_bind_unseparated(crate::pool::extract_text_from_tiptap(v));
    }
    if let Some(v) = &updates.status {
        fields.push("status = ");
        fields.push_bind_unseparated(v.clone());
    }
    if let Some(v) = updates.priority {
        fields.push("priority = ");
        fields.push_bind_unseparated(v);
    }
    if let Some(v) = updates.sort_order {
        fields.push("sort_order = ");
        fields.push_bind_unseparated(v);
    }
    if let Some(v) = &updates.tags {
        let json = serde_json::to_string(v).unwrap_or_else(|_| "[]".to_string());
        fields.push("tags = ");
        fields.push_bind_unseparated(json);
    }

    macro_rules! push_nullable_str {
        ($field:expr, $col:literal) => {
            if let Some(val) = &$field {
                fields.push(concat!($col, " = "));
                match val {
                    serde_json::Value::String(s) => fields.push_bind_unseparated(Some(s.clone())),
                    _ => fields.push_bind_unseparated(None::<String>),
                };
            }
        };
    }

    push_nullable_str!(updates.folder_id, "folder_id");
    push_nullable_str!(updates.subtitle, "subtitle");
    push_nullable_str!(updates.scheduled_start, "scheduled_start");
    push_nullable_str!(updates.scheduled_end, "scheduled_end");
    push_nullable_str!(updates.completed_at, "completed_at");
    push_nullable_str!(updates.parent_id, "parent_id");
    push_nullable_str!(updates.last_opened_at, "last_opened_at");

    fields.push("updated_at = ");
    fields.push_bind_unseparated(now_iso());
    drop(fields);

    // A stale view or queued edit must not rewrite a trashed row.
    builder.push(" WHERE id = ");
    builder.push_bind(id);
    builder.push(" AND deleted_at IS NULL");
    if updates.content.is_some() {
        // Closes the race with a sync landing a newer body after the check in `update_page_impl`.
        builder.push(" AND content_schema_version <= ");
        builder.push_bind(crate::CONTENT_SCHEMA_VERSION);
    }
    if let (Some(_), Some(rev)) = (&updates.content, typed_over_rev) {
        builder.push(" AND body_rev = ");
        builder.push_bind(rev);
    }

    // One transaction, so `pages.tags` and the join table can't diverge.
    let mut tx = pool.begin().await?;
    let is_written = builder.build().execute(&mut *tx).await?.rows_affected() > 0;
    if !is_written {
        return Ok(false);
    }

    if let Some(content) = &updates.content {
        crate::page_chunks::write_body(&mut *tx, id, content).await?;
    }

    if marks_ownership {
        sqlx::query(
            "UPDATE page_sync SET user_modified = 1 WHERE page_id = ? AND user_modified = 0",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?;
    }

    if let Some(tags) = &updates.tags {
        upsert_page_tags_tx(&mut tx, id, tags).await?;
    }
    tx.commit().await?;

    Ok(true)
}

pub async fn delete_page_impl(pool: &sqlx::SqlitePool, id: &str) -> AppResult<()> {
    // Soft-delete + tombstone instead: recoverable from trash, sync suppressed.
    // (Sync's own hard-deletes use raw SQL, not this path.)
    if crate::sync::hard_delete_would_resurrect(pool, id).await? {
        return soft_delete_page_impl(pool, id).await;
    }

    hard_delete_page_impl(pool, id).await
}

/// Destroys a page outright, whatever its origin: the only unconditional `DELETE FROM pages` in
/// the writer. A caller reaching it directly owns the sync question; see
/// [`crate::sync::hard_delete_would_resurrect`].
pub async fn hard_delete_page_impl(pool: &sqlx::SqlitePool, id: &str) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        sqlx::query("DELETE FROM pages WHERE id = ?")
            .bind(id)
            .execute(pool)
            .await?;
        Ok(())
    })
    .await
}

pub async fn soft_delete_page_impl(pool: &sqlx::SqlitePool, id: &str) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let now = now_iso();
        let trashed_at = crate::replica::trashed_at(pool).await?;
        let mut tx = pool.begin().await?;
        // Guarded on `deleted_at IS NULL` so a second delete can't reset the auto-purge clock.
        sqlx::query(
            "UPDATE pages SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(&trashed_at)
        .bind(&now)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        // Tombstone the active link so the next poll doesn't resurrect the page. A detached
        // link is skipped so it stays detached through trash and restore.
        sqlx::query("UPDATE page_sync SET sync_state = 'tombstoned' WHERE page_id = ? AND sync_state = 'active'")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    })
    .await
}

pub async fn restore_page_impl(pool: &sqlx::SqlitePool, id: &str) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let now = now_iso();
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE pages SET deleted_at = NULL, updated_at = ? WHERE id = ?")
            .bind(&now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        // Resume syncing; only flips the tombstone this delete set.
        let resumed = sqlx::query(
            "UPDATE page_sync SET sync_state = 'active' WHERE page_id = ? AND sync_state = 'tombstoned'",
        )
        .bind(id)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            > 0;
        // The cursor moved on past any change the calendar sent while the page was trashed,
        // so its calendar re-reads in full on the next pass rather than leaving it stale.
        if resumed {
            sqlx::query(
                "UPDATE sync_calendar SET sync_token = NULL, ctag = NULL, updated_at = ? \
                 WHERE (account_id, calendar_id) = \
                       (SELECT account_id, calendar_id FROM page_sync WHERE page_id = ?)",
            )
            .bind(&now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        // Restoring one page of a trashed folder alone would return it to a folder still in the
        // trash, invisible in the Inbox and in every listed folder. The Inbox is also the
        // destination the trash view shows for these rows. Active mirrors are left alone: the
        // reconciler owns their placement.
        let synced = is_active_synced(&mut tx, id).await?;
        if !synced {
            sqlx::query(
                "UPDATE pages SET folder_id = NULL WHERE id = ? AND folder_id IS NOT NULL \
                 AND NOT EXISTS (SELECT 1 FROM folders f \
                                  WHERE f.id = pages.folder_id AND f.deleted_at IS NULL)",
            )
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        // Sets survive soft-delete, so a restored recurring head must re-derive. Active-synced
        // heads are skipped: the reconciler owns them, and recomputing would clobber a pinned
        // provider head.
        if !synced {
            crate::recurrence_derive::recompute_recurring_schedule(&mut tx, id).await?;
        }
        tx.commit().await?;
        Ok(())
    })
    .await
}

/// How long a trashed page is kept before the auto-sweep destroys it.
///
/// 30 days matches the notification log's retention and the span every mainstream trash uses.
/// The number is shown to the user ("kept for 30 days"), so it should be the one they already
/// expect.
pub const TRASH_RETENTION_DAYS: i64 = 30;

/// One row of the trash: enough to decide whether to bring a page back.
#[derive(Debug, Serialize, ts_rs::TS, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct TrashedPage {
    pub id: String,
    pub title: String,
    /// The folder the page would return to. `null` when it was in the Inbox, and when its folder
    /// was trashed with it, since restoring the page alone wouldn't bring the folder back.
    pub folder_name: Option<String>,
    /// When it was trashed (UTC ISO, as [`soft_delete_page_impl`] writes it). Drives the
    /// "deleted N days ago" label and the auto-purge clock.
    pub deleted_at: String,
    /// [`crate::sync::hard_delete_would_resurrect`], the predicate
    /// [`delete_page_impl`] diverts on: a row flagged here is one the trash cannot
    /// destroy. Restoring one gives it back to its calendar.
    pub is_synced: bool,
}

/// The trash, newest deletion first: every soft-deleted page still on disk.
///
/// Reads the folder name through a correlated subquery, not a JOIN, so a page whose folder was
/// trashed with it still lists, with no folder name.
pub async fn list_trashed_pages_impl(pool: &sqlx::SqlitePool) -> AppResult<Vec<TrashedPage>> {
    let rows = sqlx::query_as::<_, TrashedPage>(
        "SELECT p.id, p.title, p.deleted_at,
                (SELECT f.name FROM folders f
                  WHERE f.id = p.folder_id AND f.deleted_at IS NULL) AS folder_name,
                EXISTS(SELECT 1 FROM page_sync ps
                        WHERE ps.page_id = p.id AND ps.sync_state <> 'detached') AS is_synced
           FROM pages p
          WHERE p.deleted_at IS NOT NULL
          ORDER BY p.deleted_at DESC, p.id ASC",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Destroy trashed pages deleted more than `days` ago. Returns how many rows
/// actually went.
///
/// Each eligible row goes through [`delete_page_impl`], which knows the sync question, so a
/// mirror stays soft-deleted and tombstoned in the trash. Destroying it would cascade away the
/// tombstone and the next poll would re-create the page (see
/// [`crate::sync::hard_delete_would_resurrect`]).
///
/// `days = 0` empties the trash now, through the same sweep.
pub async fn purge_trashed_pages_older_than(pool: &sqlx::SqlitePool, days: i64) -> AppResult<i64> {
    let cutoff = (crate::fresh::now() - chrono::Duration::days(days.max(0)))
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string();

    let ids: Vec<String> =
        sqlx::query_scalar("SELECT id FROM pages WHERE deleted_at IS NOT NULL AND deleted_at <= ?")
            .bind(&cutoff)
            .fetch_all(pool)
            .await?;
    let eligible = ids.len() as i64;

    for id in &ids {
        delete_page_impl(pool, id).await?;
    }

    // `deleted_at` is untouched by the divert, so re-running the selection counts exactly the
    // mirrors this sweep declined to destroy.
    let kept: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pages WHERE deleted_at IS NOT NULL AND deleted_at <= ?",
    )
    .bind(&cutoff)
    .fetch_one(pool)
    .await?;

    Ok(eligible - kept)
}

/// List pages with an optional filter.
///
/// `filter.query` is an unindexed `LIKE` over title and `content_text`, a full table scan.
/// Only mock-adapter tests pass it; production search goes through `search_pages` (FTS5), and
/// a production caller needing it here should route through FTS5.
pub async fn list_pages_impl(
    pool: &sqlx::SqlitePool,
    filter: Option<PageFilter>,
) -> AppResult<Vec<PageSummary>> {
    list_pages_window(
        pool,
        filter,
        &ListExtras::default(),
        PageOrder::SortOrder,
        None,
    )
    .await
}

/// The order [`list_pages_window`] returns pages in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageOrder {
    /// The user's manual order.
    SortOrder,
    /// Most recently edited first, manual order among ties.
    RecentlyUpdated,
    /// Oldest first, so what has waited longest leads.
    Created,
}

/// Filters only the CLI and MCP server ask for.
///
/// Kept off [`PageFilter`], which is generated into the app's TypeScript types, so the app's
/// list query and its mock adapter don't grow filters nothing in the app sets.
#[derive(Debug, Default, Clone)]
pub struct ListExtras {
    /// UTC bounds, inclusive and exclusive, in `created_at`'s own format: a caller turns the
    /// user's local day into these, since `created_at` is stored in UTC.
    pub created_from_utc: Option<String>,
    pub created_until_utc: Option<String>,
    /// Local days, `YYYY-MM-DD`, both inclusive: `completed_at` is stored as local wall-clock.
    pub completed_from: Option<String>,
    pub completed_to: Option<String>,
    pub recurring: bool,
    /// Pages with at least one reminder that fires; `-1` is the "no reminders" sentinel.
    pub has_reminders: bool,
}

/// [`list_pages_impl`] with an order and at most `limit` rows, both applied in the query, so a
/// short list costs the same however large the workspace is.
///
/// A tag filter is the exception: tags match against the page's JSON tag list in Rust, so with
/// one set every candidate row is still fetched and the limit applies after the match.
pub async fn list_pages_window(
    pool: &sqlx::SqlitePool,
    filter: Option<PageFilter>,
    extras: &ListExtras,
    order: PageOrder,
    limit: Option<usize>,
) -> AppResult<Vec<PageSummary>> {
    let filter_tags = filter
        .as_ref()
        .and_then(|f| f.tags.clone())
        .filter(|tags| !tags.is_empty());
    let mut builder = sqlx::QueryBuilder::<sqlx::Sqlite>::new(format!(
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE deleted_at IS NULL"
    ));

    if let Some(ref f) = filter {
        if let Some(ref folder_val) = f.folder_id {
            match folder_val {
                serde_json::Value::Null => {
                    builder.push(" AND folder_id IS NULL");
                }
                serde_json::Value::String(folder_id) => {
                    builder.push(" AND folder_id = ");
                    builder.push_bind(folder_id.clone());
                }
                _ => {}
            }
        }
        if let Some(ref status) = f.status {
            builder.push(" AND status = ");
            builder.push_bind(status.clone());
        }
        if let Some(priority) = f.priority {
            builder.push(" AND priority = ");
            builder.push_bind(priority);
        }
        if let Some(ref after) = f.scheduled_after {
            builder.push(" AND scheduled_start >= ");
            builder.push_bind(after.clone());
        }
        if let Some(ref before) = f.scheduled_before {
            builder.push(" AND scheduled_start <= ");
            builder.push_bind(before.clone());
        }
        if f.has_schedule == Some(true) {
            builder.push(" AND scheduled_start IS NOT NULL");
        }
        if f.open_only == Some(true) {
            builder.push(" AND status = 'not_started'");
        }
        if let Some(ref query) = f.query {
            let like = format!("%{query}%");
            builder.push(" AND (title LIKE ");
            builder.push_bind(like.clone());
            builder.push(" OR content_text LIKE ");
            builder.push_bind(like);
            builder.push(")");
        }
    }

    if let Some(ref from) = extras.created_from_utc {
        builder.push(" AND created_at >= ");
        builder.push_bind(from.clone());
    }
    if let Some(ref until) = extras.created_until_utc {
        builder.push(" AND created_at < ");
        builder.push_bind(until.clone());
    }
    if extras.completed_from.is_some() || extras.completed_to.is_some() {
        builder.push(" AND status = 'done'");
    }
    if let Some(ref from) = extras.completed_from {
        builder.push(" AND substr(completed_at, 1, 10) >= ");
        builder.push_bind(from.clone());
    }
    if let Some(ref to) = extras.completed_to {
        builder.push(" AND substr(completed_at, 1, 10) <= ");
        builder.push_bind(to.clone());
    }
    if extras.recurring {
        builder
            .push(" AND EXISTS (SELECT 1 FROM page_recurrence_rules r WHERE r.page_id = pages.id)");
    }
    if extras.has_reminders {
        builder.push(
            " AND EXISTS (SELECT 1 FROM page_reminders m \
               WHERE m.page_id = pages.id AND m.minutes_before <> -1)",
        );
    }

    builder.push(match order {
        PageOrder::SortOrder => " ORDER BY sort_order ASC",
        PageOrder::RecentlyUpdated => " ORDER BY updated_at DESC, sort_order ASC",
        PageOrder::Created => " ORDER BY created_at ASC, sort_order ASC",
    });
    if let (Some(n), None) = (limit, &filter_tags) {
        builder.push(" LIMIT ");
        builder.push_bind(i64::try_from(n).unwrap_or(i64::MAX));
    }

    let rows = builder
        .build_query_as::<PageSummaryRow>()
        .fetch_all(pool)
        .await?;

    let mut summaries: Vec<PageSummary> = rows.into_iter().map(PageSummary::from).collect();

    if let Some(filter_tags) = &filter_tags {
        summaries.retain(|page| filter_tags.iter().all(|tag| page.tags.contains(tag)));
        if let Some(n) = limit {
            summaries.truncate(n);
        }
    }

    Ok(summaries)
}

/// Pages whose schedule overlaps `[start, end]` (both `YYYY-MM-DD`, inclusive).
///
/// Unlike `scheduled_after`/`scheduled_before`, which bound `scheduled_start` alone and so
/// miss a multi-day event that began before the range and is still running through it.
///
/// Reads the denormalised columns on `pages`, as the desktop calendar draws: one block per
/// page, at its nearest schedule.
pub async fn list_pages_overlapping_impl(
    pool: &sqlx::SqlitePool,
    start: &str,
    end: &str,
) -> AppResult<Vec<PageSummary>> {
    let query = format!(
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages
         WHERE deleted_at IS NULL
           AND scheduled_start IS NOT NULL
           AND date(scheduled_start) <= ?
           AND date(COALESCE(scheduled_end, scheduled_start)) >= ?
         ORDER BY sort_order ASC"
    );
    let rows = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(query.as_str()))
        .bind(end)
        .bind(start)
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(PageSummary::from).collect())
}
/// Open pages due or scheduled on or before today, for the Today surface.
///
/// Reads the `pages.scheduled_start` denorm, not `page_schedules`: a recurring page's non-rule
/// anchor row lingers at its original date (see `refresh_schedule_denorm_at`), so the join
/// would list a series whose next occurrence is weeks away. The day boundary is computed in
/// Rust because SQLite's `date('now')` is UTC while `scheduled_start` is local wall-clock.
pub async fn list_pages_today_impl(pool: &sqlx::SqlitePool) -> AppResult<Vec<PageSummary>> {
    list_pages_today_at(pool, &crate::today_local()).await
}

/// Inner form taking an explicit local day (`YYYY-MM-DD`), so tests don't depend on the clock.
async fn list_pages_today_at(pool: &sqlx::SqlitePool, today: &str) -> AppResult<Vec<PageSummary>> {
    // A synced row's stored date is in the source zone, and the viewer's zone can move it
    // either side of midnight. SQL can't convert, so the window reaches a day past today and
    // `viewer_day_of` decides; no zone offset moves a date by more than one day.
    let window_end = chrono::NaiveDate::parse_from_str(today, "%Y-%m-%d")
        .ok()
        .and_then(|d| d.checked_add_days(chrono::Days::new(1)))
        .map_or_else(|| today.to_string(), |d| d.format("%Y-%m-%d").to_string());

    // Moving an occurrence puts its original date in the exclusion set, so the head derives
    // past today and a head-only read misses the day the series is due.
    // `today_scheduled_count` reads these rows too.
    let moved = moved_occurrences_through(pool, &window_end).await?;

    // sql-ok: SUMMARY_COLUMNS and SYNC_DERIVED_SELECT are compile-time constants
    let rows = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages
         WHERE deleted_at IS NULL
           AND status = 'not_started'
           AND (substr(scheduled_start, 1, 10) <= ?1
                OR EXISTS (SELECT 1 FROM page_schedules ps
                             WHERE ps.page_id = pages.id
                               AND ps.rule_id IS NOT NULL
                               AND ps.status != 'done'
                               AND substr(ps.scheduled_start, 1, 10) <= ?1))
         ORDER BY sort_order ASC"
    )))
    .bind(&window_end)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(PageSummary::from)
        .map(|mut p| {
            // A head already at or before today is the row to show, moved instance or not.
            let head_ahead = p.scheduled_start.as_deref().is_none_or(|start| {
                crate::sync::viewer_day_of(start, p.timezone.as_deref()).as_str() > today
            });
            if head_ahead {
                if let Some((start, end)) = moved.get(&p.id) {
                    p.scheduled_start = Some(start.clone());
                    p.scheduled_end = end.clone();
                }
            }
            p
        })
        .filter(|p| {
            p.scheduled_start.as_deref().is_some_and(|start| {
                crate::sync::viewer_day_of(start, p.timezone.as_deref()).as_str() <= today
            })
        })
        .collect())
}

/// The earliest open moved occurrence per page, at or before `through`.
///
/// Earliest because the head it stands in for is the oldest open occurrence.
async fn moved_occurrences_through(
    pool: &sqlx::SqlitePool,
    through: &str,
) -> AppResult<std::collections::HashMap<String, (String, Option<String>)>> {
    let rows: Vec<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT ps.page_id, ps.scheduled_start, ps.scheduled_end
         FROM page_schedules ps
         JOIN pages p ON p.id = ps.page_id
         WHERE ps.rule_id IS NOT NULL
           AND ps.status != 'done'
           AND p.status = 'not_started'
           AND p.deleted_at IS NULL
           AND substr(ps.scheduled_start, 1, 10) <= ?
         ORDER BY ps.scheduled_start ASC",
    )
    .bind(through)
    .fetch_all(pool)
    .await?;

    let mut earliest = std::collections::HashMap::new();
    for (page_id, start, end) in rows {
        earliest.entry(page_id).or_insert((start, end));
    }
    Ok(earliest)
}

pub async fn reorder_pages_impl(
    pool: &sqlx::SqlitePool,
    folder_id: Option<&str>,
    ordered_ids: &[String],
) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        let now = now_iso();
        for (i, id) in ordered_ids.iter().enumerate() {
            match &folder_id {
                Some(folder_id) => {
                    sqlx::query(
                        "UPDATE pages SET sort_order = ?, updated_at = ? WHERE id = ? AND folder_id = ?",
                    )
                    .bind(i as i64)
                    .bind(&now)
                    .bind(id)
                    .bind(folder_id)
                    .execute(&mut *tx)
                    .await?;
                }
                None => {
                    sqlx::query(
                        "UPDATE pages SET sort_order = ?, updated_at = ? WHERE id = ? AND folder_id IS NULL",
                    )
                    .bind(i as i64)
                    .bind(&now)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
                }
            }
        }
        tx.commit().await?;
        Ok(())
    })
    .await
}

/// Bulk-sets `status` and `completed_at` for many pages in one transaction, skipping trashed
/// rows.
///
/// One transaction rather than an `update_page_impl` call per id: it is atomic, and concurrent
/// writes racing the WAL pool hit SQLITE_BUSY and silently drop completions.
///
/// Recurring heads must not be passed: completing one clones and advances it (see
/// `complete_recurring_page_impl`), and a plain status flip would corrupt the series.
pub async fn set_pages_status_impl(
    pool: &sqlx::SqlitePool,
    ids: &[String],
    status: &str,
    completed_at: Option<&str>,
) -> AppResult<Vec<PageSummary>> {
    ensure_known_status(status)?;

    if ids.is_empty() {
        return Ok(Vec::new());
    }
    // Retried like `apply_page_update`, for the WAL write race.
    crate::tx::retry_on_busy(|| async {
        let now = now_iso();
        let mut tx = pool.begin().await?;
        for id in ids {
            sqlx::query(
                "UPDATE pages SET status = ?, completed_at = ?, updated_at = ? \
                 WHERE id = ? AND deleted_at IS NULL",
            )
            .bind(status)
            .bind(completed_at)
            .bind(&now)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok::<(), AppError>(())
    })
    .await?;

    // Post-commit, so FTS triggers have fired.
    let mut builder = sqlx::QueryBuilder::<sqlx::Sqlite>::new(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE deleted_at IS NULL AND id IN ("
    ));
    let mut separated = builder.separated(", ");
    for id in ids {
        separated.push_bind(id);
    }
    separated.push_unseparated(")");

    let rows = builder
        .build_query_as::<PageSummaryRow>()
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(PageSummary::from).collect())
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct CompletedPagesFilter {
    #[serde(default, deserialize_with = "deserialize_nullable")]
    #[ts(type = "string | null", optional)]
    pub folder_id: Option<serde_json::Value>, // null = inbox, missing = all
    pub completed_since: Option<String>, // ISO date for "today" filter
    #[ts(type = "number")]
    pub limit: i64,
    #[ts(type = "number")]
    pub offset: i64,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct CompletedPagesResponse {
    pub pages: Vec<PageSummary>,
    /// Every page the list holds, done and skipped, which is what paging runs to.
    #[ts(type = "number")]
    pub total: i64,
    /// The done ones alone, which is the count to show.
    #[ts(type = "number")]
    pub done: i64,
}

pub async fn list_completed_pages_impl(
    pool: &sqlx::SqlitePool,
    filter: CompletedPagesFilter,
) -> AppResult<CompletedPagesResponse> {
    let mut where_parts: Vec<String> = vec![
        "deleted_at IS NULL".to_string(),
        "status <> 'not_started'".to_string(),
    ];
    let mut bind_values: Vec<String> = Vec::new();

    if let Some(ref folder_val) = filter.folder_id {
        match folder_val {
            serde_json::Value::Null => {
                where_parts.push("folder_id IS NULL".to_string());
            }
            serde_json::Value::String(folder_id) => {
                where_parts.push("folder_id = ?".to_string());
                bind_values.push(folder_id.clone());
            }
            _ => {}
        }
    }

    if let Some(ref since) = filter.completed_since {
        where_parts.push("date(completed_at) >= ?".to_string());
        bind_values.push(since.clone());
    }

    let where_clause = where_parts.join(" AND ");

    let scope = match &filter.folder_id {
        Some(serde_json::Value::Null) => Some(crate::views::ViewScope::Inbox),
        Some(serde_json::Value::String(id)) => Some(crate::views::ViewScope::Folder(id.clone())),
        _ => None,
    };
    let counts =
        crate::views::closed_counts(pool, scope.as_ref(), filter.completed_since.as_deref())
            .await?;

    let data_sql = format!(
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE {where_clause} \
         ORDER BY completed_at DESC LIMIT ? OFFSET ?"
    );
    let mut data_query =
        sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(data_sql.as_str()));
    for v in &bind_values {
        data_query = data_query.bind(v);
    }
    data_query = data_query.bind(filter.limit).bind(filter.offset);

    let rows = data_query.fetch_all(pool).await?;

    Ok(CompletedPagesResponse {
        pages: rows.into_iter().map(PageSummary::from).collect(),
        total: counts.total(),
        done: counts.done,
    })
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct CompleteRecurringInput {
    pub page_id: String,
    /// Which occurrence is being completed, for a page a calendar owns, whose own date stays
    /// pinned to where the series began. Omit for a page created in Pikos: its next-due date is
    /// used.
    #[serde(default)]
    pub occurrence_date: Option<String>,
    #[serde(default)]
    pub scheduled_start: Option<String>,
    #[serde(default)]
    pub scheduled_end: Option<String>,
    /// The occurrence you meant to complete, as you last saw it. Supplied, the completion
    /// applies to that occurrence or to nothing: if it is already done its record comes back
    /// unchanged, and if the series has moved on otherwise the call is refused. Omit it to
    /// complete whichever occurrence is open now.
    #[serde(default)]
    pub expected_occurrence_date: Option<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct CompleteRecurringResult {
    /// The newly created completed clone page.
    pub clone: PageSummary,
    /// The head after recompute — advanced to the next open occurrence, or `done`
    /// when the series is exhausted.
    pub head: PageSummary,
}

/// Atomically completes one occurrence of a recurring page, native or synced:
/// 1. Clones the head as a done page at the occurrence being completed: a native series' own
///    oldest-open occurrence, or for a synced series the client-supplied virtual, validated
///    against the rule because the reconciler pins the head at the base.
/// 2. Records `(page_id, occurrence_date) → clone_id` in `completed_set`, with no EXDATE merge.
///    Dismissals are `skip_occurrence`'s.
/// 3. Recomputes `pages.scheduled_start` (`recompute_recurring_schedule`), which advances the
///    head to the next open occurrence or marks it `done`. The reconciler recomputes off the
///    same sets on the next sync, so the two converge; an out-of-envelope rule the engine
///    can't advance stays put, suppressed on the frontend by `headCompleted`.
///
/// One transaction, so a crash can't leave a clone without its set entry (lost history) or a
/// set entry without a recompute (stale head), and concurrent completions can't allocate the
/// same sort_order. The recompute owns the head's denorm, not `refresh_schedule_denorm`, which
/// skips rrule-backed pages.
pub async fn complete_recurring_page_impl(
    pool: &sqlx::SqlitePool,
    data: CompleteRecurringInput,
) -> AppResult<CompleteRecurringResult> {
    // Read-then-write: a commit from another connection in between (e.g. the notification
    // scheduler) fails the write with SQLITE_BUSY_SNAPSHOT, which `busy_timeout` can't wait
    // out. Retry the whole attempt (see crate::tx).
    crate::tx::retry_on_busy(|| close_occurrence_once(pool, &data, "done")).await
}

/// Skips one occurrence of a recurring page: [`complete_recurring_page_impl`] with a skipped
/// clone, so the date stays on the calendar and under Completed as let go. A native series may
/// name any of its dates, not only the oldest open one. Undo is
/// [`uncomplete_recurring_occurrence_impl`]; removing a date without a trace is
/// [`skip_occurrence_impl`].
pub async fn skip_recurring_page_impl(
    pool: &sqlx::SqlitePool,
    data: CompleteRecurringInput,
) -> AppResult<CompleteRecurringResult> {
    crate::tx::retry_on_busy(|| close_occurrence_once(pool, &data, "skipped")).await
}

/// What differs between the clone flavors: a completion clone is 'done' or 'skipped' at the closed
/// occurrence, a reschedule clone 'not_started' at the new time.
struct CloneSpec<'a> {
    clone_id: &'a str,
    status: &'a str,
    completed_at: Option<&'a str>,
    scheduled_start: Option<&'a str>,
    scheduled_end: Option<&'a str>,
    timezone: Option<&'a str>,
}

/// Snapshot-clones `head` as a new page inside the caller's transaction. Shared by recurring
/// completion and virtual-occurrence reschedule.
///
/// A scheduled clone gets a schedule row, not just the cached time on the page: the cache is
/// rebuilt from rows, by any later schedule edit and by every sync on other devices, and a
/// time held only in the cache is lost then.
async fn insert_head_clone_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    head: &Page,
    spec: CloneSpec<'_>,
    now: &str,
) -> AppResult<()> {
    // Read inside the tx so two concurrent clones can't allocate the same sort_order.
    let clone_sort_order: i64 = match head.folder_id.as_deref() {
        Some(folder_id) => {
            sqlx::query_scalar(
                "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM pages WHERE folder_id = ?",
            )
            .bind(folder_id)
            .fetch_one(&mut **tx)
            .await?
        }
        None => {
            sqlx::query_scalar(
                "SELECT COALESCE(MAX(sort_order) + 1, 0) FROM pages WHERE folder_id IS NULL",
            )
            .fetch_one(&mut **tx)
            .await?
        }
    };
    let tags_json = serde_json::to_string(&head.tags).unwrap_or_else(|_| "[]".to_string());

    sqlx::query(
        "INSERT INTO pages (id, folder_id, title, subtitle, content_text, status,
         priority, tags, sort_order, scheduled_start, scheduled_end, completed_at,
         links, parent_id, last_opened_at, created_at, updated_at,
         content_schema_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', NULL, NULL, ?, ?, ?)",
    )
    .bind(spec.clone_id)
    .bind(&head.folder_id)
    .bind(&head.title)
    .bind(&head.subtitle)
    .bind(head.content_text.as_deref().unwrap_or(""))
    .bind(spec.status)
    .bind(head.priority)
    .bind(&tags_json)
    .bind(clone_sort_order)
    .bind(spec.scheduled_start)
    .bind(spec.scheduled_end)
    .bind(spec.completed_at)
    .bind(now)
    .bind(now)
    // The clone copies head.content verbatim: an older head's body reads fine in this build, so it
    // comes forward, and a newer one's keeps its version so no editor here writes over it.
    .bind(
        head.content_schema_version
            .max(crate::CONTENT_SCHEMA_VERSION),
    )
    .execute(&mut **tx)
    .await?;
    crate::page_chunks::write_body(&mut **tx, spec.clone_id, &head.content).await?;

    upsert_page_tags_tx(tx, spec.clone_id, &head.tags).await?;

    if let Some(start) = spec.scheduled_start {
        sqlx::query(
            "INSERT INTO page_schedules
             (id, page_id, scheduled_start, scheduled_end, timezone, rule_id, original_date, status, created_at)
             VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)",
        )
        .bind(crate::fresh::id())
        .bind(spec.clone_id)
        .bind(start)
        .bind(spec.scheduled_end)
        .bind(spec.timezone)
        .bind(spec.status)
        .bind(now)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn close_occurrence_once(
    pool: &sqlx::SqlitePool,
    data: &CompleteRecurringInput,
    status: &str,
) -> AppResult<CompleteRecurringResult> {
    let now = now_iso();
    // `completed_at` is local wall-clock, not UTC like created_at: the Completed view compares
    // its date to the local day, so a UTC stamp would hide a just-completed clone whenever the
    // two dates differ.
    let completed = now_local_iso();
    let clone_id = crate::fresh::id();

    let mut tx = pool.begin().await?;

    // Completing a trashed series must not resurrect it as a visible "done" clone.
    // sql-ok: page_row_select is built from compile-time constants
    let head = sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(format!(
        "{} WHERE id = ? AND deleted_at IS NULL",
        page_row_select()
    )))
    .bind(&data.page_id)
    .fetch_optional(&mut *tx)
    .await?
    .map(Page::from)
    .ok_or_else(|| AppError::NotFound(format!("Page not found: {}", data.page_id)))?;

    // A misroute to a non-recurring page would mint a clone no series can suppress.
    let is_recurring: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM page_recurrence_rules WHERE page_id = ?)")
            .bind(&data.page_id)
            .fetch_one(&mut *tx)
            .await?;
    if !is_recurring {
        return Err(AppError::Conflict(
            "Occurrence completion applies only to a recurring series.".to_string(),
        ));
    }

    // A native head sits on its own oldest-open date. A synced head is pinned at the base, so
    // the client supplies the rendered virtual, validated against the rule (see
    // `synced_occurrence_is_valid`). A detached series may supply one too: its moved override
    // is a completable block whose `original_date` is in the head's exclusion union, so the
    // head path could never complete it.
    let (occurrence_date, occurrence_start, occurrence_end) =
        if head.schedule_locked || data.occurrence_date.is_some() {
            let occurrence_date = data.occurrence_date.clone().ok_or_else(|| {
                AppError::Conflict(
                    "Synced occurrence completion requires an occurrence date.".to_string(),
                )
            })?;
            let start = data.scheduled_start.clone().ok_or_else(|| {
                AppError::Conflict(
                    "Synced occurrence completion requires the occurrence start.".to_string(),
                )
            })?;
            if !synced_occurrence_is_valid(&mut tx, &data.page_id, &occurrence_date).await? {
                return Err(AppError::Conflict(
                    "Occurrence is not part of this synced series.".to_string(),
                ));
            }
            (occurrence_date, start, data.scheduled_end.clone())
        } else {
            let occurrence_start = head.scheduled_start.clone().ok_or_else(|| {
                AppError::Conflict(
                    "Recurring page has no scheduled occurrence to complete.".to_string(),
                )
            })?;
            let occurrence_date = occurrence_start[..occurrence_start.len().min(10)].to_string();
            (
                occurrence_date,
                occurrence_start,
                head.scheduled_end.clone(),
            )
        };

    // A native head carries no occurrence key, so the date is read off
    // `pages.scheduled_start` in this transaction. Two writers that both saw occurrence D would
    // complete D and D+1 for one gesture, and the desktop's in-flight guard can't see the CLI.
    // Already complete means the race was lost, so return the winner's clone; any other move is
    // a conflict.
    if let Some(expected) = data.expected_occurrence_date.as_deref() {
        if expected != occurrence_date {
            return match existing_completed_clone(&mut tx, &data.page_id, expected).await? {
                Some(clone) => {
                    let head = page_summary_tx(&mut tx, &data.page_id).await?;
                    Ok(CompleteRecurringResult { clone, head })
                }
                None => Err(AppError::Conflict(
                    "This series has moved past the occurrence you asked to complete.".to_string(),
                )),
            };
        }
    }

    // A double-click or retry must not mint a second clone. A live clone is returned as is; a
    // trashed one falls through so the OR REPLACE below re-points the set row.
    if let Some(clone) = existing_completed_clone(&mut tx, &data.page_id, &occurrence_date).await? {
        let head = page_summary_tx(&mut tx, &data.page_id).await?;
        return Ok(CompleteRecurringResult { clone, head });
    }

    insert_head_clone_tx(
        &mut tx,
        &head,
        CloneSpec {
            clone_id: &clone_id,
            status,
            completed_at: Some(&completed),
            scheduled_start: Some(&occurrence_start),
            scheduled_end: occurrence_end.as_deref(),
            // Floating, as the time was when it lived only on the page.
            timezone: None,
        },
        &now,
    )
    .await?;

    sqlx::query(
        "INSERT OR REPLACE INTO completed_set (page_id, occurrence_date, clone_id) VALUES (?, ?, ?)",
    )
    .bind(&data.page_id)
    .bind(&occurrence_date)
    .bind(&clone_id)
    .execute(&mut *tx)
    .await?;

    crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &data.page_id).await?;

    tx.commit().await?;

    // Post-commit, so FTS triggers have fired.
    let clone_row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ?"
    )))
    .bind(&clone_id)
    .fetch_one(pool)
    .await?;

    let head_row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ?"
    )))
    .bind(&data.page_id)
    .fetch_one(pool)
    .await?;

    Ok(CompleteRecurringResult {
        clone: PageSummary::from(clone_row),
        head: PageSummary::from(head_row),
    })
}

/// One page as the summary shape both completion exits return.
async fn page_summary_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
) -> AppResult<PageSummary> {
    let row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ?"
    )))
    .bind(page_id)
    .fetch_one(&mut **tx)
    .await?;
    Ok(PageSummary::from(row))
}

/// The live done clone recorded for `(page_id, occurrence_date)`. `None` when unrecorded or
/// trashed out of band, and the caller re-points the set row to a fresh clone.
async fn existing_completed_clone(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
    occurrence_date: &str,
) -> AppResult<Option<PageSummary>> {
    let clone_id: Option<String> = sqlx::query_scalar(
        "SELECT clone_id FROM completed_set WHERE page_id = ? AND occurrence_date = ?",
    )
    .bind(page_id)
    .bind(occurrence_date)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(clone_id) = clone_id else {
        return Ok(None);
    };
    let row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ? AND deleted_at IS NULL"
    )))
    .bind(&clone_id)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(row.map(PageSummary::from))
}

/// Whether an active `page_sync` row owns this page, forking a write between native and synced
/// treatment.
async fn is_active_synced(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
) -> AppResult<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM page_sync WHERE page_id = ? AND sync_state = 'active')",
    )
    .bind(page_id)
    .fetch_one(&mut **tx)
    .await?)
}

/// Whether `occurrence_date` (YYYY-MM-DD) is a real occurrence of the page's rule. Guards a
/// synced completion, whose client-supplied virtual could otherwise key a `completed_set` entry
/// that matches nothing. Enumerates the raw rule with no exclusions, so a moved override's
/// `original_date` still counts; an unparseable rule skips the check.
pub(crate) async fn synced_occurrence_is_valid(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
    occurrence_date: &str,
) -> AppResult<bool> {
    let rule: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT rrule, scheduled_start, scheduled_end FROM page_recurrence_rules WHERE page_id = ?",
    )
    .bind(page_id)
    .fetch_optional(&mut **tx)
    .await?;
    let Some((rrule, base_start, base_end)) = rule else {
        return Ok(false);
    };
    let day = &occurrence_date[..occurrence_date.len().min(10)];
    let (lo, hi) = (format!("{day}T00:00:00"), format!("{day}T23:59:59"));
    match pikos_recurrence::occurrences_in_window(
        &rrule,
        &base_start,
        base_end.as_deref(),
        &lo,
        &hi,
        &[],
    ) {
        Ok(occ) => Ok(occ.iter().any(|o| o.original_date.as_str() == day)),
        Err(_) => Ok(true),
    }
}

/// Drops the `completed_set` row and hard-deletes the done clone via the back-link. Returns
/// `false` when the date wasn't completed.
async fn drop_completed_occurrence_tx(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    page_id: &str,
    occurrence_date: &str,
) -> AppResult<bool> {
    let clone_id: Option<String> = sqlx::query_scalar(
        "SELECT clone_id FROM completed_set WHERE page_id = ? AND occurrence_date = ?",
    )
    .bind(page_id)
    .bind(occurrence_date)
    .fetch_optional(&mut **tx)
    .await?;
    let Some(clone_id) = clone_id else {
        return Ok(false);
    };
    sqlx::query("DELETE FROM completed_set WHERE page_id = ? AND occurrence_date = ?")
        .bind(page_id)
        .bind(occurrence_date)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM pages WHERE id = ?")
        .bind(&clone_id)
        .execute(&mut **tx)
        .await?;
    Ok(true)
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct UncompleteRecurringInput {
    pub page_id: String,
    pub occurrence_date: String,
}

/// Reverses a recurring completion, native or synced: drops the completed-set entry and the
/// done clone, then recomputes the head, which un-marks `done` or rewinds. No-op if the date
/// wasn't completed. Completions with no back-link to the clone aren't uncompletable.
pub async fn uncomplete_recurring_occurrence_impl(
    pool: &sqlx::SqlitePool,
    data: UncompleteRecurringInput,
) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        drop_completed_occurrence_tx(&mut tx, &data.page_id, &data.occurrence_date).await?;
        crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &data.page_id).await?;
        tx.commit().await?;
        Ok(())
    })
    .await
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct SkipOccurrenceInput {
    pub page_id: String,
    /// The rrule occurrence date to dismiss (YYYY-MM-DD).
    pub occurrence_date: String,
}

/// Dismisses one occurrence, native or synced, to the skip-set, then recomputes. This is the
/// delete gesture, which leaves no page; Skip is [`skip_recurring_page_impl`]. The
/// reconciler never writes the skip-set, so a synced skip survives sync. Mutually exclusive
/// with a moved occurrence (a `page_schedules` override). Undo is
/// [`undo_skip_occurrence_impl`].
pub async fn skip_occurrence_impl(
    pool: &sqlx::SqlitePool,
    data: SkipOccurrenceInput,
) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        sqlx::query("INSERT OR IGNORE INTO skip_set (page_id, occurrence_date) VALUES (?, ?)")
            .bind(&data.page_id)
            .bind(&data.occurrence_date)
            .execute(&mut *tx)
            .await?;
        crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &data.page_id).await?;
        tx.commit().await?;
        Ok(())
    })
    .await
}

/// Reverses a skip. No-op if the date wasn't skipped.
pub async fn undo_skip_occurrence_impl(
    pool: &sqlx::SqlitePool,
    data: SkipOccurrenceInput,
) -> AppResult<()> {
    crate::tx::retry_on_busy(|| async {
        let mut tx = pool.begin().await?;
        sqlx::query("DELETE FROM skip_set WHERE page_id = ? AND occurrence_date = ?")
            .bind(&data.page_id)
            .bind(&data.occurrence_date)
            .execute(&mut *tx)
            .await?;
        crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &data.page_id).await?;
        tx.commit().await?;
        Ok(())
    })
    .await
}

/// Heals the display cache for every recurring series on foreground load, returning only the
/// summaries whose head changed (`scheduled_start` or `status`). Guards against a cache left
/// stale by an out-of-process writer (CLI, mobile); in-session writes keep it fresh, so the
/// steady-state result is empty.
///
/// Active-synced series are healed too: the reconciler no-ops on an unchanged etag, so nothing
/// else revisits a stale head. Their head floors at the connect day
/// (`recurrence_derive::synced_head_floor`), so it never moves with the clock.
pub async fn recompute_recurring_schedules_impl(
    pool: &sqlx::SqlitePool,
) -> AppResult<Vec<PageSummary>> {
    // CROSS JOIN fixes the order, rules first, with or without statistics: `gather_statistics`.
    let page_ids: Vec<String> = sqlx::query_scalar(
        "SELECT r.page_id FROM page_recurrence_rules r
         CROSS JOIN pages p ON p.id = r.page_id
         WHERE p.deleted_at IS NULL",
    )
    .fetch_all(pool)
    .await?;

    let mut changed_ids = Vec::new();
    for pid in page_ids {
        let before: Option<(Option<String>, String)> =
            sqlx::query_as("SELECT scheduled_start, status FROM pages WHERE id = ?")
                .bind(&pid)
                .fetch_optional(pool)
                .await?;
        crate::recurrence_derive::recompute_recurring_schedule_pool(pool, &pid).await?;
        let after: Option<(Option<String>, String)> =
            sqlx::query_as("SELECT scheduled_start, status FROM pages WHERE id = ?")
                .bind(&pid)
                .fetch_optional(pool)
                .await?;
        if before != after {
            changed_ids.push(pid);
        }
    }
    if changed_ids.is_empty() {
        return Ok(Vec::new());
    }

    let mut builder = sqlx::QueryBuilder::<sqlx::Sqlite>::new(format!(
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id IN ("
    ));
    let mut sep = builder.separated(", ");
    for id in &changed_ids {
        sep.push_bind(id);
    }
    sep.push_unseparated(")");
    let rows = builder
        .build_query_as::<PageSummaryRow>()
        .fetch_all(pool)
        .await?;
    Ok(rows.into_iter().map(PageSummary::from).collect())
}

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct RescheduleVirtualInput {
    pub rule_id: String,
    /// The rule-generated date being detached (YYYY-MM-DD), merged into the rule's exdates so
    /// the virtual occurrence stops rendering.
    pub original_date: String,
    pub scheduled_start: String,
    #[serde(default)]
    pub scheduled_end: Option<String>,
    pub timezone: String,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct RescheduleVirtualResult {
    /// The new standalone page this occurrence became. `null` when it was already pinned to its
    /// own time and simply moved.
    pub clone: Option<PageSummary>,
    /// The repeat's excluded dates after the move, for the caller to store.
    pub rule_exdates: Vec<String>,
}

/// Atomically re-times one occurrence of a series (drag or popover date pick).
///
/// Two arms, chosen by sync origin. A synced series keeps the occurrence in-series as a
/// `page_schedules` override row, moved in place when the provider already materialized it and
/// minted otherwise, because `original_date` lets a later re-link overwrite the row with the
/// provider's value. Cloning would leave the row to be re-mirrored and strand the clone beside
/// it: one occurrence, two blocks. Only an unlocked (detached) series gets here; an active
/// mirror is rejected before the transaction.
///
/// A native series has no upstream to reclaim the date, so the occurrence becomes an
/// independent page:
/// 1. Clones the head as an independent 'not_started' page
/// 2. Schedules the clone at the new time (page_schedules row + denorm)
/// 3. Merges the original date into the rule's exdates so the virtual disappears
///
/// One transaction, so a failure after the clone insert can't leave both the clone and the
/// unexcluded virtual on the calendar. An override row needs no exdate, since the head
/// derivation already excludes every materialized `original_date`.
pub async fn reschedule_virtual_occurrence_impl(
    pool: &sqlx::SqlitePool,
    data: RescheduleVirtualInput,
) -> AppResult<RescheduleVirtualResult> {
    // Locked on a synced series: rejected before the retry loop.
    crate::schedules::ensure_rule_row_unlocked(pool, &data.rule_id).await?;
    // Retried on BUSY_SNAPSHOT like completion.
    crate::tx::retry_on_busy(|| reschedule_virtual_occurrence_once(pool, &data)).await
}

/// The occurrence's own start, in the basis the reconciler stores `original_date` in:
/// source-zone wall-clock for a timed series, the bare date for an all-day one, as the
/// provider's `RECURRENCE-ID` carries. A user-authored override must agree, because the
/// reconciler replaces an override by exact `original_date` match; a day-only value against a
/// timed series would leave a provider move writing a second row. Only the render and
/// derivation layers day-key.
fn original_date_in_rule_basis(occurrence_date: &str, rule_start: &str) -> String {
    let day = occurrence_date.get(..10).unwrap_or(occurrence_date);
    match rule_start.split_once('T') {
        Some((_, time)) => format!("{day}T{time}"),
        None => day.to_string(),
    }
}

async fn reschedule_virtual_occurrence_once(
    pool: &sqlx::SqlitePool,
    data: &RescheduleVirtualInput,
) -> AppResult<RescheduleVirtualResult> {
    let now = now_iso();
    let clone_id = crate::fresh::id();
    let schedule_id = crate::fresh::id();

    let mut tx = pool.begin().await?;

    let (page_id, rule_start): (String, String) =
        sqlx::query_as("SELECT page_id, scheduled_start FROM page_recurrence_rules WHERE id = ?")
            .bind(&data.rule_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| {
                AppError::NotFound(format!("Recurrence rule not found: {}", data.rule_id))
            })?;

    // Rescheduling a trashed series must not resurrect its content as a visible page.
    // sql-ok: page_row_select is built from compile-time constants
    let head = sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(format!(
        "{} WHERE id = ? AND deleted_at IS NULL",
        page_row_select()
    )))
    .bind(&page_id)
    .fetch_optional(&mut *tx)
    .await?
    .map(Page::from)
    .ok_or_else(|| AppError::NotFound(format!("Page not found: {page_id}")))?;

    if head.sync_state.is_some() {
        // Day-keyed: a synced timed override stores a full wall-clock, the caller sends the day.
        let override_id: Option<String> = sqlx::query_scalar(
            "SELECT id FROM page_schedules
             WHERE rule_id = ?1 AND substr(original_date, 1, 10) = substr(?2, 1, 10)",
        )
        .bind(&data.rule_id)
        .bind(&data.original_date)
        .fetch_optional(&mut *tx)
        .await?;

        // The user just asserted a device-local time, so the row must stop claiming the source
        // zone or its reminder would resolve against the wrong offset. The provider's
        // `original_date` stays, which its re-link matches on.
        if let Some(override_id) = override_id {
            sqlx::query(
                "UPDATE page_schedules
                 SET scheduled_start = ?, scheduled_end = ?, timezone = NULL
                 WHERE id = ?",
            )
            .bind(&data.scheduled_start)
            .bind(&data.scheduled_end)
            .bind(&override_id)
            .execute(&mut *tx)
            .await?;
            crate::notification_log::clear_reminder_log_tx(&mut tx, &override_id).await?;
        } else {
            sqlx::query(
                "INSERT INTO page_schedules
                 (id, page_id, scheduled_start, scheduled_end, timezone, rule_id, original_date, status, created_at)
                 VALUES (?, ?, ?, ?, NULL, ?, ?, 'not_started', ?)",
            )
            .bind(&schedule_id)
            .bind(&page_id)
            .bind(&data.scheduled_start)
            .bind(&data.scheduled_end)
            .bind(&data.rule_id)
            .bind(original_date_in_rule_basis(&data.original_date, &rule_start))
            .bind(&now)
            .execute(&mut *tx)
            .await?;
        }

        // No exdate to merge; read the rule's current set for the caller.
        let rule_exdates =
            crate::schedules::merge_rule_exdates_tx(&mut tx, &data.rule_id, &[]).await?;
        crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &page_id).await?;
        tx.commit().await?;
        return Ok(RescheduleVirtualResult {
            clone: None,
            rule_exdates,
        });
    }

    insert_head_clone_tx(
        &mut tx,
        &head,
        CloneSpec {
            clone_id: &clone_id,
            status: "not_started",
            completed_at: None,
            scheduled_start: Some(&data.scheduled_start),
            scheduled_end: data.scheduled_end.as_deref(),
            timezone: Some(&data.timezone),
        },
        &now,
    )
    .await?;

    let rule_exdates = crate::schedules::merge_rule_exdates_tx(
        &mut tx,
        &data.rule_id,
        std::slice::from_ref(&data.original_date),
    )
    .await?;

    // The exclusion set grew, so re-derive the head, even when the moved occurrence is a
    // future virtual and the head is unaffected: the trigger surface must be exhaustive.
    crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &page_id).await?;

    tx.commit().await?;

    // Post-commit, so FTS triggers have fired.
    let clone_row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ?"
    )))
    .bind(&clone_id)
    .fetch_one(pool)
    .await?;

    Ok(RescheduleVirtualResult {
        clone: Some(PageSummary::from(clone_row)),
        rule_exdates,
    })
}

/// Fetches a page by id, trashed or not.
pub async fn get_page(pool: &sqlx::SqlitePool, id: &str) -> AppResult<Option<Page>> {
    let mut conn = pool.acquire().await?;
    get_page_in(&mut conn, id).await
}

/// [`get_page`] on a connection the caller holds, such as inside a transaction.
pub(crate) async fn get_page_in(
    conn: &mut sqlx::SqliteConnection,
    id: &str,
) -> AppResult<Option<Page>> {
    // sql-ok: page_row_select is built from compile-time constants
    let row = sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(format!(
        "{} WHERE id = ?",
        page_row_select()
    )))
    .bind(id)
    .fetch_optional(conn)
    .await?;
    Ok(row.map(Page::from))
}

#[path = "series_split.rs"]
mod series_split;
pub use series_split::*;

#[cfg(test)]
#[path = "pages_tests.rs"]
pub(crate) mod pages_tests;

#[cfg(test)]
#[path = "shadow_invariant_tests.rs"]
mod shadow_invariant_tests;

#[cfg(test)]
#[path = "pages_concurrency_tests.rs"]
mod pages_concurrency_tests;
