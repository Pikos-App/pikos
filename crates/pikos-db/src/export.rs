//! Getting a workspace's contents out of Pikos.
//!
//! Shared by desktop, CLI and phone, because the exports answer "what happens to my writing if
//! I stop using this". Where a file goes is the caller's question, so each export returns
//! content: CSV and `.ics` are one string each, and Markdown is a plan the caller writes (see
//! [`plan_markdown_export`]). [`write_markdown_export`] is that writing for a caller with the
//! workspace's images on disk beside it, which every caller is.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sqlx::Row;

use crate::error::{AppError, AppResult};
use crate::pool::AtStep;

/// The pages a user-facing export ships.
///
/// An un-actioned mirror is the calendar's copy of an event and none of the user's work, so
/// it stays out unless `include_synced` asks for it. Shared by every export so they agree on
/// what counts as the user's own.
pub async fn fetch_export_pages(
    pool: &sqlx::SqlitePool,
    columns: &str,
    include_synced: bool,
) -> AppResult<Vec<sqlx::sqlite::SqliteRow>> {
    let exclude_mirrors = if include_synced {
        String::new()
    } else {
        format!(" AND NOT {}", crate::unactioned_mirror_sql())
    };
    let sql = format!(
        "SELECT {columns} FROM pages p \
         WHERE p.deleted_at IS NULL{exclude_mirrors} ORDER BY p.sort_order"
    );
    Ok(sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .fetch_all(pool)
        .await?)
}

/// The stored path of an image node's file: `data-asset-path` where the editor set it, else a
/// `src` that is a path rather than a URL, which is all Markdown import writes.
fn stored_image_path(node: &serde_json::Value) -> Option<&str> {
    let attrs = node.get("attrs")?;
    let path = attrs
        .get("data-asset-path")
        .and_then(|p| p.as_str())
        .filter(|p| !p.is_empty())
        .or_else(|| attrs.get("src").and_then(|s| s.as_str()))?;
    let is_url = path.contains("://") || path.starts_with("data:") || path.starts_with("blob:");
    (!path.is_empty() && !is_url).then_some(path)
}

/// The stored asset path of every image in a document, in document order.
pub fn collect_asset_paths(node: &serde_json::Value, paths: &mut Vec<String>) {
    let node_type = node.get("type").and_then(|t| t.as_str()).unwrap_or("");
    if node_type == "image" {
        if let Some(path) = stored_image_path(node) {
            paths.push(path.to_string());
        }
    }
    if let Some(content) = node.get("content").and_then(|c| c.as_array()) {
        for child in content {
            collect_asset_paths(child, paths);
        }
    }
}

/// A page row's column, or an error naming the page and the column. A value that fails to
/// decode would otherwise go into the person's file as a blank, a page that seems to have no
/// title or no date.
pub(crate) fn column<'r, T>(
    row: &'r sqlx::sqlite::SqliteRow,
    page_id: &str,
    name: &str,
) -> AppResult<T>
where
    T: sqlx::Decode<'r, sqlx::Sqlite> + sqlx::Type<sqlx::Sqlite>,
{
    row.try_get(name).map_err(|e| {
        let source = match e {
            sqlx::Error::ColumnDecode { source, .. } => source,
            other => Box::new(other),
        };
        AppError::Db(sqlx::Error::ColumnDecode {
            index: format!("{name} of page {page_id}"),
            source,
        })
    })
}

/// The page id that names every other column's error. It names its own by the row's place in
/// the export, as there is nothing else to go by.
pub(crate) fn page_id(row: &sqlx::sqlite::SqliteRow, position: usize) -> AppResult<String> {
    column(row, &format!("#{} in export order", position + 1), "id")
}

/// A nullable text column, read as the `None` it actually is.
///
/// `row.try_get::<String, _>(col).ok()` looks like it does this and does not: sqlx decodes a
/// NULL into `Ok("")`, so every absent value arrives as `Some("")`, and an unfiled page lands
/// in `Uncategorized/` or an unscheduled one gets `scheduled_start: ""`.
fn nullable(row: &sqlx::sqlite::SqliteRow, page_id: &str, name: &str) -> AppResult<Option<String>> {
    Ok(column::<Option<String>>(row, page_id, name)?.filter(|value| !value.is_empty()))
}

/// One page, ready to be written once its assets are resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkdownPage {
    /// The page's id, which names it in a log line where its title can't go.
    pub id: String,
    /// Path relative to the export root, including the `.md` — `"Work/Notes.md"`
    /// for a filed page, `"Notes.md"` for one in the inbox.
    pub path: String,
    /// The page is inside a folder directory, which is what decides whether an
    /// asset reference needs a `../`.
    pub in_folder: bool,
    /// Frontmatter plus body, with asset references still as stored.
    pub contents: String,
    /// The stored asset paths this page's body refers to, in document order.
    pub assets: Vec<String>,
    /// Set when some or all of the stored body couldn't be read, holding the page's title.
    /// `contents` then has a damaged part as its stored text, or none of the page's words when the
    /// whole body doesn't parse.
    pub unreadable: Option<String>,
}

/// What a Markdown export couldn't write in full. Empty for a full export.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct ExportShortfall {
    /// The stored path of each image a page shows that isn't in the export.
    pub images: BTreeSet<String>,
    /// The titles of the pages with text that couldn't be read.
    pub pages: Vec<String>,
}

/// How many page titles [`ExportShortfall::sentence`] names before it counts the rest.
const NAMED_PAGES: usize = 5;

impl ExportShortfall {
    pub fn is_empty(&self) -> bool {
        self.images.is_empty() && self.pages.is_empty()
    }

    /// What was left out, as the Mac, the phone and the CLI all say it. None for a full export.
    pub fn sentence(&self) -> Option<String> {
        let images = match self.images.len() {
            0 => None,
            1 => Some(
                "1 image isn’t in the export, because it isn’t on this device or couldn’t be copied."
                    .to_string(),
            ),
            n => Some(format!(
                "{n} images aren’t in the export, because they aren’t on this device or couldn’t be copied."
            )),
        };
        let pages = match self.pages.len() {
            0 => None,
            1 => Some(format!(
                "Some of the text of {} couldn’t be read, so its file isn’t complete.",
                self.named_pages()
            )),
            _ => Some(format!(
                "Some of the text of {} couldn’t be read, so their files aren’t complete.",
                self.named_pages()
            )),
        };

        let parts: Vec<String> = images.into_iter().chain(pages).collect();
        (!parts.is_empty()).then(|| parts.join(" "))
    }

    fn named_pages(&self) -> String {
        let mut names: Vec<String> = self
            .pages
            .iter()
            .take(NAMED_PAGES)
            .map(|title| match title.as_str() {
                "" => "“Untitled”".to_string(),
                title => format!("“{title}”"),
            })
            .collect();
        match self.pages.len().saturating_sub(NAMED_PAGES) {
            0 => {}
            1 => names.push("1 more page".to_string()),
            more => names.push(format!("{more} more pages")),
        }

        let last = names.pop().unwrap_or_default();
        if names.is_empty() {
            last
        } else {
            format!("{} and {last}", names.join(", "))
        }
    }
}

/// What [`write_markdown_export`] wrote, and what it couldn't.
#[derive(Debug)]
pub struct MarkdownExport {
    pub pages: usize,
    pub images: usize,
    pub shortfall: ExportShortfall,
}

/// An export the desktop wrote, as its window reads it.
#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct ExportedFile {
    pub path: String,
    /// What it is missing, in words. None for a full export.
    pub shortfall: Option<String>,
}

/// Every page a Markdown export writes, in export order.
///
/// A plan rather than finished files because copying an asset out of the workspace belongs to
/// the platform and can fail (source deleted, disk full, sandbox). A page whose asset didn't
/// arrive must keep its original reference, and only the caller knows which happened.
///
/// Call [`render_markdown_page`] with whatever was actually copied.
pub type MarkdownPlan = Vec<MarkdownPage>;

pub async fn plan_markdown_export(
    pool: &sqlx::SqlitePool,
    include_synced: bool,
) -> AppResult<MarkdownPlan> {
    let folder_names: HashMap<String, String> =
        sqlx::query_as::<_, (String, String)>("SELECT id, name FROM folders ORDER BY sort_order")
            .fetch_all(pool)
            .await
            .at_step("reading the folders")?
            .into_iter()
            .collect();

    let rows = fetch_export_pages(pool, &markdown_columns(), include_synced)
        .await
        .at_step("reading the pages")?;

    let mut titles: HashMap<String, String> = HashMap::new();
    for (position, row) in rows.iter().enumerate() {
        let id = page_id(row, position)?;
        let title: String = column(row, &id, "title")?;
        titles.insert(id, title);
    }

    let rrules = repeat_rules(pool, None).await?;
    let reminders = reminder_cells(pool, None).await?;

    let mut claimed = HashSet::new();
    let mut plan = Vec::with_capacity(rows.len());
    for (position, row) in rows.iter().enumerate() {
        let id = page_id(row, position)?;
        // A folder id with no folder behind it is not an error worth failing an
        // export over; the page still has to land somewhere a person can find.
        let directory = nullable(row, &id, "folder_id")?.map(|folder| {
            folder_names
                .get(&folder)
                .map(|n| sanitize_filename(n))
                .unwrap_or_else(|| "Uncategorized".to_string())
        });
        let mut page = markdown_page(
            row,
            &id,
            directory,
            &titles,
            rrules.get(&id).map(String::as_str),
            reminders.get(&id).map(String::as_str),
        )?;
        page.path = unclaimed_path(&page.path, &mut claimed);
        plan.push(page);
    }
    Ok(plan)
}

/// `path`, or `<stem> 2.md` and up when an earlier page took it, as the one-page export names a
/// file that is already there.
///
/// A repeating page's done copies, untitled pages and imported duplicates share a title, and
/// without this each was written over the last. `claimed` holds lowercased paths because the
/// macOS and iOS file systems ignore case, so `Notes.md` and `notes.md` are one file there.
fn unclaimed_path(path: &str, claimed: &mut HashSet<String>) -> String {
    let stem = path.strip_suffix(".md").unwrap_or(path);
    let free = std::iter::once(path.to_string())
        .chain((2..).map(|n| format!("{stem} {n}.md")))
        .find(|candidate| !claimed.contains(&candidate.to_lowercase()))
        .expect("an unbounded range always finds a free name");

    claimed.insert(free.to_lowercase());
    free
}

/// One page as a Markdown file of its own, at the root of wherever it is written.
///
/// A folder is the workspace export's directory, so a page shared alone carries none. Any page
/// not in the trash exports, mirrors included, since asking for one page by name is explicit.
pub async fn plan_markdown_page(
    pool: &sqlx::SqlitePool,
    page_id: &str,
) -> AppResult<Option<MarkdownPage>> {
    let columns = markdown_columns();
    let sql = format!("SELECT {columns} FROM pages p WHERE p.id = ? AND p.deleted_at IS NULL");
    let Some(row) = sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .bind(page_id)
        .fetch_optional(pool)
        .await
        .at_step("reading the page")?
    else {
        return Ok(None);
    };

    let content: String = column(&row, page_id, "body")?;
    // An unparseable body is logged once, by `markdown_page`.
    let titles = match serde_json::from_str::<serde_json::Value>(&content) {
        Ok(doc) => crate::page_links::target_titles(pool, &doc)
            .await
            .at_step("reading the titles of the pages it links to")?,
        Err(_) => HashMap::new(),
    };

    let rrules = repeat_rules(pool, Some(page_id)).await?;
    let reminders = reminder_cells(pool, Some(page_id)).await?;

    Ok(Some(markdown_page(
        &row,
        page_id,
        None,
        &titles,
        rrules.get(page_id).map(String::as_str),
        reminders.get(page_id).map(String::as_str),
    )?))
}

fn markdown_columns() -> String {
    let body = crate::page_chunks::body_sql("p.id");
    format!(
        "id, folder_id, title, subtitle, {body} AS body, status, priority, tags, \
         scheduled_start, scheduled_end, completed_at, created_at, updated_at"
    )
}

fn markdown_page(
    row: &sqlx::sqlite::SqliteRow,
    id: &str,
    directory: Option<String>,
    titles: &HashMap<String, String>,
    repeat: Option<&str>,
    reminder: Option<&str>,
) -> AppResult<MarkdownPage> {
    let title: String = column(row, id, "title")?;
    let subtitle = nullable(row, id, "subtitle")?;
    let content: String = column(row, id, "body")?;
    let status: String = column(row, id, "status")?;
    let priority: i64 = column(row, id, "priority")?;
    let tags: String = column(row, id, "tags")?;
    let scheduled_start = nullable(row, id, "scheduled_start")?;
    let scheduled_end = nullable(row, id, "scheduled_end")?;
    let completed_at = nullable(row, id, "completed_at")?;
    let created_at: String = column(row, id, "created_at")?;
    let updated_at: String = column(row, id, "updated_at")?;

    let mut assets = Vec::new();
    let mut unreadable = None;
    if !content.is_empty() && content != "{}" {
        match serde_json::from_str::<serde_json::Value>(&content) {
            Ok(doc) => {
                collect_asset_paths(&doc, &mut assets);
                if pikos_core::chunks::has_unreadable_part(&doc) {
                    log::warn!(
                        "export_markdown_body_damaged page={id}: a part of the page that can't be read exports as its stored text"
                    );
                    unreadable = Some(title.clone());
                }
            }
            Err(e) => {
                log::warn!(
                    "export_markdown_body_unparseable page={id} {}: the page exports with its frontmatter only",
                    AppError::from(e).log_summary()
                );
                unreadable = Some(title.clone());
            }
        }
    }

    let filename = if title.is_empty() {
        "Untitled".to_string()
    } else {
        sanitize_filename(&title)
    };

    let frontmatter = build_frontmatter(&Frontmatter {
        title: &title,
        subtitle: subtitle.as_deref(),
        status: &status,
        priority,
        tags: &tags,
        scheduled_start: scheduled_start.as_deref(),
        scheduled_end: scheduled_end.as_deref(),
        repeat,
        reminder,
        completed_at: completed_at.as_deref(),
        created_at: &created_at,
        updated_at: &updated_at,
    });

    Ok(MarkdownPage {
        id: id.to_string(),
        path: match &directory {
            Some(dir) => format!("{dir}/{filename}.md"),
            None => format!("{filename}.md"),
        },
        in_folder: directory.is_some(),
        contents: format!("{frontmatter}{}", markdown_body(&content, titles)),
        assets,
        unreadable,
    })
}

/// A page's final text, with every asset that was actually copied pointed at its
/// place in the export.
///
/// `copied` maps a stored asset path to its path relative to the export root
/// (`"assets/1234.png"`). An asset missing from the map keeps its stored reference. Only a
/// link target is rewritten, so a path that also appears in a page's text is left as written.
pub fn render_markdown_page(page: &MarkdownPage, copied: &HashMap<String, String>) -> String {
    let mut body = page.contents.clone();
    for (source, relative) in copied {
        // A page inside a folder directory is one level down from `assets/`.
        let reference = if page.in_folder {
            format!("../{relative}")
        } else {
            relative.clone()
        };
        body = body.replace(&format!("]({source})"), &format!("]({reference})"));
    }
    body
}

/// The Markdown export written into `base_dir`, with images copied from `assets_dir`.
pub async fn write_markdown_export(
    pool: &sqlx::SqlitePool,
    base_dir: &Path,
    assets_dir: &Path,
    include_synced: bool,
) -> AppResult<MarkdownExport> {
    let plan = plan_markdown_export(pool, include_synced).await?;
    std::fs::create_dir_all(base_dir)
        .map_err(|e| AppError::io_at("creating the export folder", base_dir, e))?;

    let mut copied = HashMap::new();
    let mut shortfall = ExportShortfall::default();
    for page in &plan {
        copy_page_assets(page, assets_dir, base_dir, &mut copied, &mut shortfall)?;
        shortfall.pages.extend(page.unreadable.clone());

        // The file and its folder are named after the page and its folder, so the error names the
        // export folder and the page's id instead.
        let destination = base_dir.join(&page.path);
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                let doing = format!("creating the folder for page {} in", page.id);
                AppError::io_at(&doing, base_dir, e)
            })?;
        }
        std::fs::write(&destination, render_markdown_page(page, &copied))
            .map_err(|e| AppError::io_at(&format!("writing page {} into", page.id), base_dir, e))?;
    }

    Ok(MarkdownExport {
        pages: plan.len(),
        images: copied.len(),
        shortfall,
    })
}

/// One page written into `dir`.
///
/// A page with no images is a lone `<title>.md`, the file a chat app takes. One
/// with images needs them beside it, so it becomes a `<title>/` directory holding
/// the `.md` and an `assets/` folder, the workspace export's layout. Neither
/// replaces an earlier export of the same page: the name takes the first free
/// numeral, as Finder does. Returns the `.md` and what it is missing.
pub async fn write_page_markdown(
    pool: &sqlx::SqlitePool,
    page_id: &str,
    dir: &Path,
    assets_dir: &Path,
) -> AppResult<(PathBuf, ExportShortfall)> {
    let page = plan_markdown_page(pool, page_id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("page {page_id}")))?;
    let stem = page.path.trim_end_matches(".md");

    let has_images = page
        .assets
        .iter()
        .any(|stored| crate::assets::resolve_asset_path(assets_dir, stored).exists());
    let (base_dir, file) = if has_images {
        let base_dir = unused_path(dir, stem, "");
        (base_dir.clone(), base_dir.join(&page.path))
    } else {
        (dir.to_path_buf(), unused_path(dir, stem, ".md"))
    };

    // Both paths carry the page's title, so the errors name the folder they sit in and the id.
    std::fs::create_dir_all(&base_dir).map_err(|e| {
        AppError::io_at(
            &format!("creating the folder for page {page_id} in"),
            dir,
            e,
        )
    })?;
    let mut copied = HashMap::new();
    let mut shortfall = ExportShortfall::default();
    copy_page_assets(&page, assets_dir, &base_dir, &mut copied, &mut shortfall)?;
    shortfall.pages.extend(page.unreadable.clone());
    std::fs::write(&file, render_markdown_page(&page, &copied))
        .map_err(|e| AppError::io_at(&format!("writing page {page_id} into"), dir, e))?;

    Ok((file, shortfall))
}

/// `dir/<stem><ext>`, or `dir/<stem> 2<ext>` and up when that is taken.
fn unused_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}{ext}"));
    if !first.exists() {
        return first;
    }

    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|candidate| !candidate.exists())
        .expect("an unbounded range always finds a free name")
}

/// Copies a page's images into `base_dir/assets/`, recording each that arrived in `copied` as
/// stored path to path relative to `base_dir`, and each that didn't in `shortfall`.
fn copy_page_assets(
    page: &MarkdownPage,
    assets_dir: &Path,
    base_dir: &Path,
    copied: &mut HashMap<String, String>,
    shortfall: &mut ExportShortfall,
) -> AppResult<()> {
    for stored in &page.assets {
        if copied.contains_key(stored) {
            continue;
        }

        // Only a name Pikos gave the file is logged; any other stored path is the person's.
        let image = crate::assets::pikos_file_name(stored).unwrap_or("(not a Pikos image)");
        let source = crate::assets::resolve_asset_path(assets_dir, stored);
        if !source.exists() {
            log::warn!(
                "export_markdown_image_missing page={} image={image}: the page keeps its reference",
                page.id
            );
            shortfall.images.insert(stored.clone());
            continue;
        }

        let assets_out = base_dir.join("assets");
        std::fs::create_dir_all(&assets_out)
            .map_err(|e| AppError::io_at("creating the export's images folder", &assets_out, e))?;
        let filename = source
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("asset.bin")
            .to_string();
        if let Err(e) = std::fs::copy(&source, assets_out.join(&filename)) {
            log::warn!(
                "export_markdown_copy_asset_failed page={} image={image} kind={:?}: the page keeps its reference",
                page.id,
                e.kind()
            );
            shortfall.images.insert(stored.clone());
            continue;
        }
        copied.insert(stored.clone(), format!("assets/{filename}"));
    }

    Ok(())
}

pub fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            _ => c,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

/// What [`build_frontmatter`] writes about a page.
pub struct Frontmatter<'a> {
    pub title: &'a str,
    pub subtitle: Option<&'a str>,
    pub status: &'a str,
    pub priority: i64,
    /// A JSON array, as stored.
    pub tags: &'a str,
    pub scheduled_start: Option<&'a str>,
    pub scheduled_end: Option<&'a str>,
    /// The repeat rule, bare.
    pub repeat: Option<&'a str>,
    /// As [`reminder_cells`] spells them.
    pub reminder: Option<&'a str>,
    pub completed_at: Option<&'a str>,
    pub created_at: &'a str,
    pub updated_at: &'a str,
}

/// Build a Markdown page's YAML frontmatter block. Default status (`not_started`), zero
/// priority and anything the page hasn't got are omitted. Always ends with the `---\n\n`
/// separator so the caller can concatenate the body directly.
pub fn build_frontmatter(page: &Frontmatter) -> String {
    let mut frontmatter = String::from("---\n");
    frontmatter.push_str(&format!("title: {}\n", yaml_quoted(page.title)));
    if let Some(subtitle) = page.subtitle {
        frontmatter.push_str(&format!("subtitle: {}\n", yaml_quoted(subtitle)));
    }
    if page.status != "not_started" {
        frontmatter.push_str(&format!("status: {}\n", page.status));
    }
    if page.priority != 0 {
        frontmatter.push_str(&format!("priority: {}\n", page.priority));
    }
    if let Ok(tag_list) = serde_json::from_str::<Vec<String>>(page.tags) {
        if !tag_list.is_empty() {
            frontmatter.push_str("tags:\n");
            for tag in &tag_list {
                frontmatter.push_str(&format!("  - {}\n", yaml_quoted(tag)));
            }
        }
    }
    if let Some(start) = page.scheduled_start {
        frontmatter.push_str(&format!("scheduled_start: \"{}\"\n", start));
    }
    if let Some(end) = page.scheduled_end {
        frontmatter.push_str(&format!("scheduled_end: \"{}\"\n", end));
    }
    if let Some(repeat) = page.repeat {
        frontmatter.push_str(&format!("repeat: {}\n", yaml_quoted(repeat)));
    }
    if let Some(reminder) = page.reminder {
        frontmatter.push_str(&format!("reminder: \"{}\"\n", reminder));
    }
    if let Some(completed) = page.completed_at {
        frontmatter.push_str(&format!("completed: \"{}\"\n", completed));
    }
    frontmatter.push_str(&format!("created: \"{}\"\n", page.created_at));
    frontmatter.push_str(&format!("updated: \"{}\"\n", page.updated_at));
    frontmatter.push_str("---\n\n");
    frontmatter
}

/// `s` as a double-quoted YAML scalar, where a backslash starts an escape and so has to be
/// escaped itself, before the rest are. A subtitle can hold a line break, which the importer
/// reads one line at a time.
fn yaml_quoted(s: &str) -> String {
    let escaped = s
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!("\"{escaped}\"")
}

/// Convert a page's stored ProseMirror JSON `content` to a Markdown body, naming each linked
/// page by its title in `titles` where it has one.
/// Empty (`""`), empty-doc (`"{}"`), and unparseable content all yield an
/// empty string so a page always produces a valid (frontmatter-only) file.
pub fn markdown_body(content: &str, titles: &HashMap<String, String>) -> String {
    if content.is_empty() || content == "{}" {
        return String::new();
    }
    match serde_json::from_str::<serde_json::Value>(content) {
        Ok(mut doc) => {
            pikos_core::page_links::refresh_link_titles(&mut doc, &|id| titles.get(id).cloned());
            pikos_core::prosemirror_to_markdown(&doc)
        }
        Err(_) => String::new(),
    }
}

/// One reminder offset in the ISO-8601 duration form the importer's `parseDurationToMinutes`
/// reads: a leading `-` means "before the start", and `PT0S` is at-start. Minutes are the only
/// unit emitted, matching `page_reminders`, so no hour or day rounding loses anything.
fn reminder_duration(minutes_before: i64) -> String {
    if minutes_before == 0 {
        "PT0S".to_string()
    } else {
        format!("-PT{minutes_before}M")
    }
}

/// Each page's repeat rule, or `only_page`'s alone. Stored bare, as the importer wants it.
async fn repeat_rules(
    pool: &sqlx::SqlitePool,
    only_page: Option<&str>,
) -> AppResult<HashMap<String, String>> {
    let rules = sqlx::query_as::<_, (String, String)>(
        "SELECT page_id, rrule FROM page_recurrence_rules WHERE ?1 IS NULL OR page_id = ?1",
    )
    .bind(only_page)
    .fetch_all(pool)
    .await
    .at_step("reading the repeat rules")?;

    Ok(rules.into_iter().collect())
}

/// Each page's reminders, or `only_page`'s alone, soonest first and joined by `;`: the importer
/// splits on `,` too, but that would put a CSV cell in quotes.
///
/// The negative sentinels, no reminders and the day before, have no ISO-8601 duration, so a page
/// with one exports none and imports with the global default, the nearest match.
async fn reminder_cells(
    pool: &sqlx::SqlitePool,
    only_page: Option<&str>,
) -> AppResult<HashMap<String, String>> {
    let reminders = sqlx::query_as::<_, (String, i64)>(
        "SELECT page_id, minutes_before FROM page_reminders \
         WHERE minutes_before >= 0 AND (?1 IS NULL OR page_id = ?1) ORDER BY minutes_before ASC",
    )
    .bind(only_page)
    .fetch_all(pool)
    .await
    .at_step("reading the reminders")?;

    let mut durations: HashMap<String, Vec<String>> = HashMap::new();
    for (page_id, minutes_before) in reminders {
        durations
            .entry(page_id)
            .or_default()
            .push(reminder_duration(minutes_before));
    }

    Ok(durations
        .into_iter()
        .map(|(page_id, each)| (page_id, each.join(";")))
        .collect())
}

fn csv_field(s: &str) -> String {
    if s.contains(',') || s.contains('\n') || s.contains('"') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// The CSV body: header plus one row per non-deleted page.
///
/// Column names match the importer's header heuristics so the output round-trips, `Repeat` and
/// `Reminder` included.
pub async fn build_export_csv(pool: &sqlx::SqlitePool, include_synced: bool) -> AppResult<String> {
    let folder_names: HashMap<String, String> =
        sqlx::query_as::<_, (String, String)>("SELECT id, name FROM folders ORDER BY sort_order")
            .fetch_all(pool)
            .await
            .at_step("reading the folders")?
            .into_iter()
            .collect();

    let rrules = repeat_rules(pool, None).await?;
    let reminders = reminder_cells(pool, None).await?;

    let pages = fetch_export_pages(
        pool,
        "id, folder_id, title, subtitle, content_text, status, priority, tags, \
         scheduled_start, scheduled_end, created_at, updated_at, completed_at",
        include_synced,
    )
    .await
    .at_step("reading the pages")?;

    let mut out = String::new();
    out.push_str("Title,Subtitle,Content,Folder,Status,Priority,Tags,Start Date,End Date,Repeat,Reminder,Created At,Updated At,Completed At\n");

    for (position, row) in pages.iter().enumerate() {
        let id = page_id(row, position)?;
        let title: String = column(row, &id, "title")?;
        let subtitle = nullable(row, &id, "subtitle")?;
        let content_text: String = column(row, &id, "content_text")?;
        let status: String = column(row, &id, "status")?;
        let priority: i64 = column(row, &id, "priority")?;
        let tags: String = column(row, &id, "tags")?;
        let scheduled_start = nullable(row, &id, "scheduled_start")?;
        let scheduled_end = nullable(row, &id, "scheduled_end")?;
        let created_at: String = column(row, &id, "created_at")?;
        let updated_at: String = column(row, &id, "updated_at")?;
        let completed_at = nullable(row, &id, "completed_at")?;
        let folder_id = nullable(row, &id, "folder_id")?;

        let folder_name = folder_id
            .as_deref()
            .and_then(|fid| folder_names.get(fid))
            .cloned()
            .unwrap_or_default();

        let tag_str = serde_json::from_str::<Vec<String>>(&tags)
            .map(|list| list.join(", "))
            .unwrap_or_default();

        let repeat = rrules.get(&id).map_or("", String::as_str);
        let reminder = reminders.get(&id).map_or("", String::as_str);

        let fields = [
            csv_field(&title),
            csv_field(subtitle.as_deref().unwrap_or("")),
            csv_field(&content_text),
            csv_field(&folder_name),
            csv_field(&status),
            priority.to_string(),
            csv_field(&tag_str),
            csv_field(scheduled_start.as_deref().unwrap_or("")),
            csv_field(scheduled_end.as_deref().unwrap_or("")),
            csv_field(repeat),
            csv_field(reminder),
            csv_field(&created_at),
            csv_field(&updated_at),
            csv_field(completed_at.as_deref().unwrap_or("")),
        ];
        out.push_str(&fields.join(","));
        out.push('\n');
    }

    Ok(out)
}

/// Copy the whole database to `destination`, consistently.
///
/// `VACUUM INTO` rather than a file copy: in WAL mode a byte copy of the main file can miss
/// recent commits or refuse to open. This takes a read lock and writes one file.
///
/// The copy carries everything, trash and sync bookkeeping included. Credentials live in the
/// OS keychain and are not in it.
pub async fn backup_to(pool: &sqlx::SqlitePool, destination: &str) -> AppResult<()> {
    // SQLite rejects a bound parameter for the target, so the path goes in as a literal with
    // the quote doubled; refusing such a path would fail on a name every platform allows.
    let sql = format!("VACUUM INTO '{}'", destination.replace('\'', "''")); // sql-ok: quote-escaped literal; VACUUM INTO takes no bound parameter
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .execute(pool)
        .await?;
    Ok(())
}

/// Empty the workspace: every page, folder, schedule, rule, focus session, tag, held
/// sync record and calendar link.
///
/// Ordered rather than relying on cascades, so a caller's logged counts are each table's own
/// and a later foreign key can't change what a reset means.
///
/// `sync_account` goes last and takes `sync_calendar` and `page_sync` with it: a disconnect
/// keeps those dormant to re-link pages, but a reset has deleted the pages.
///
/// `tags` and `replica_pen` are listed because no cascade reaches them: a tag outlives its
/// pages, and a held record is a whole incoming page, text and all.
///
/// The keychain is untouched. A caller that wants credentials gone disconnects the accounts
/// first; the two stay separate so one that can't reach the server can still wipe local data.
pub async fn reset_workspace(pool: &sqlx::SqlitePool) -> AppResult<()> {
    // Captured, these deletes would wipe every device the workspace syncs to.
    crate::replica::forget(pool).await?;
    for table in [
        "focus_sessions",
        "page_schedules",
        "page_recurrence_rules",
        "pages",
        "folders",
        "tag_counts",
        "tags",
        "replica_pen",
        "replica_detached",
        "sync_account",
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM {table}"))) // sql-ok: table is a literal from the list above
            .execute(pool)
            .await?;
    }
    crate::changes::new_epoch(pool).await
}

#[cfg(test)]
#[path = "export_tests.rs"]
mod tests;
