use serde::Serialize;

use crate::error::AppResult;
use crate::pages::{list_pages_impl, PageFilter};

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct SearchResponse {
    pub results: Vec<SearchResult>,
    /// Number of completed pages matching the query (always counted, even when excluded).
    #[ts(type = "number")]
    pub completed_count: i64,
    /// The query matched more pages than the search scanned, so `completed_count` counts only the
    /// scanned ones and the real number may be higher.
    pub completed_count_capped: bool,
}

impl SearchResponse {
    fn empty() -> Self {
        Self {
            results: vec![],
            completed_count: 0,
            completed_count_capped: false,
        }
    }
}

/// How many of a query's matches search scores before ranking them.
///
/// An exact top twenty has to score every match, which costs time in proportion to the
/// workspace; scanning a fixed number of the newest keeps it flat. A query with no more
/// matches than the scan ranks exactly; past it, see [`search_pages_scan`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchScan {
    /// Score at most this many of the newest matches, and as many of the newest title matches.
    Newest(usize),
}

/// The scan the app searches with.
pub const DEFAULT_SEARCH_SCAN: SearchScan = SearchScan::Newest(2_000);

/// bm25() weights, in `pages_fts` column order: title, subtitle, text, tags, mirror_search_text.
///
/// The index holds a row per chunk of a page, each carrying the page's title, subtitle, tags and
/// calendar metadata (`044_search_index_per_chunk.sql`). A page scores by its best row,
/// so its best chunk with the title weighted: summing its rows would let a long page's many
/// mentions outrank a page titled with the query.
const BM25: &str = "bm25(pages_fts, 10.0, 5.0, 1.0, 3.0, 3.0)";
/// A row's id is its page's rowid shifted left [`SLOT_BITS`], plus the row's slot on the page.
/// `044_search_index_per_chunk.sql` writes the same numbers.
const SLOT_BITS: u32 = 20;
const SLOT_MASK: i64 = (1 << SLOT_BITS) - 1;
/// [`SearchRow`]'s columns. The capped query aliases its ranked rows as `pages` to reuse them.
const SEARCH_COLUMNS: &str = "pages.id, pages.title, pages.subtitle, pages.content_text,
     pages.status, pages.scheduled_start, pages.scheduled_end, pages.folder_id, pages.priority,
     pages.tags, pages.mirror_search_text,
     EXISTS(SELECT 1 FROM page_recurrence_rules WHERE page_recurrence_rules.page_id = pages.id)
         AS is_recurring,
     EXISTS(SELECT 1 FROM page_sync
         WHERE page_sync.page_id = pages.id AND page_sync.sync_state = 'active') AS schedule_locked";
/// The most results [`search_pages_impl`] returns, however many pages match.
pub const SEARCH_RESULT_LIMIT: usize = 20;

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct SearchResult {
    pub id: String,
    pub title: String,
    pub excerpt: String,
    #[ts(type = "'title' | 'content' | 'subtitle' | 'both'")]
    pub match_source: String,
    #[ts(type = "'not_started' | 'done' | 'skipped'")]
    pub status: String,
    pub subtitle: Option<String>,
    pub scheduled_date: Option<String>,
    pub scheduled_end: Option<String>,
    pub folder_id: Option<String>,
    #[ts(type = "0 | 1 | 2 | 3 | 4")]
    pub priority: i32,
    pub tags: Vec<String>,
    /// First ~80 characters of the body, shown when there's no other metadata to show.
    pub content_preview: String,
    pub is_recurring: bool,
    /// As `Page::schedule_locked`: a live calendar owns the page's date and title.
    pub schedule_locked: bool,
}

#[derive(Debug, sqlx::FromRow)]
struct SearchRow {
    id: String,
    title: String,
    subtitle: Option<String>,
    content_text: Option<String>,
    status: String,
    scheduled_start: Option<String>,
    scheduled_end: Option<String>,
    folder_id: Option<String>,
    priority: i32,
    tags: Option<String>,
    mirror_search_text: Option<String>,
    is_recurring: bool,
    schedule_locked: bool,
}

fn char_to_byte(s: &str, char_idx: usize) -> usize {
    s.char_indices()
        .nth(char_idx)
        .map(|(b, _)| b)
        .unwrap_or(s.len())
}

/// An excerpt centered on the first search token, with the leading title and subtitle
/// stripped so only body content shows.
fn build_excerpt(
    content_text: Option<&str>,
    title: &str,
    subtitle: Option<&str>,
    tokens: &[String],
) -> String {
    excerpt_around(
        &join_blocks(strip_title_subtitle(content_text, title, subtitle)),
        tokens,
    )
}

/// One block per line, rejoined so two of them do not read as one sentence.
///
/// `content_text` keeps line breaks, which HTML folds into a space, so a hit at the end of
/// one block ran into the next ("the alcove Order the desktop"). Blank lines are dropped,
/// or an empty paragraph leaves a separator with nothing beside it.
fn join_blocks(body: &str) -> String {
    body.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" \u{00B7} ")
}

/// A mirror's calendar-owned metadata as the excerpt, for a hit landing only there (the room
/// or an attendee). It fills `excerpt` rather than adding a `match_source` arm, so the
/// existing quote-and-highlight path renders it; an empty excerpt would show the page's
/// date, which names nothing the query asked for. The stored blob is newline-joined, so the
/// parts are rejoined for display.
fn build_mirror_excerpt(mirror_search_text: Option<&str>, tokens: &[String]) -> String {
    let Some(text) = mirror_search_text else {
        return String::new();
    };
    excerpt_around(&join_blocks(text), tokens)
}

/// Char index of the first whitespace at or after `target`.
fn whitespace_at_or_after(body: &str, target: usize) -> Option<usize> {
    let target_byte = char_to_byte(body, target);
    body[target_byte..]
        .find(char::is_whitespace)
        .map(|b| body[..target_byte + b].chars().count())
}

/// Char index of the last whitespace before `target`.
fn whitespace_before(body: &str, target: usize) -> Option<usize> {
    let target_byte = char_to_byte(body, target);
    body[..target_byte]
        .rfind(char::is_whitespace)
        .map(|b| body[..b].chars().count())
}

/// Windows `body` around the first occurrence of any token, snapped to word boundaries and
/// elided at both cut edges. Empty when no token is present. Indexing is char-based, so
/// multi-byte UTF-8 can't panic.
///
/// Each edge snaps outward to the edge of its word. Snapping inward starts the excerpt
/// mid-word, which looks like corrupted data, has no boundary to move to in a long unbroken
/// run such as a pasted URL, and on a body with one space could close the window past the
/// match. `max_chars` is therefore a target, not a bound.
fn excerpt_around(body: &str, tokens: &[String]) -> String {
    if body.is_empty() {
        return String::new();
    }

    let body_lower = body.to_lowercase();
    let match_char_pos = tokens
        .iter()
        .filter_map(|t| {
            let t_lower = t.to_lowercase();
            body_lower.find(&t_lower).map(|byte_pos| {
                // Convert byte offset in lowercased string to char offset
                body_lower[..byte_pos].chars().count()
            })
        })
        .min();

    let max_chars: usize = 120;
    let body_char_count = body.chars().count();

    match match_char_pos {
        Some(pos) => {
            let half = max_chars / 2;
            let start_char = if pos > half {
                whitespace_before(body, pos - half)
                    .map(|w| w + 1)
                    .unwrap_or(0)
            } else {
                0
            };
            let end_char = if pos + half < body_char_count {
                whitespace_at_or_after(body, pos + half).unwrap_or(body_char_count)
            } else {
                body_char_count
            };

            let start_byte = char_to_byte(body, start_char);
            let end_byte = char_to_byte(body, end_char);
            let slice = body[start_byte..end_byte].trim();
            let prefix = if start_char > 0 { "\u{2026}" } else { "" };
            let suffix = if end_char < body_char_count {
                "\u{2026}"
            } else {
                ""
            };
            format!("{prefix}{slice}{suffix}")
        }
        None => String::new(),
    }
}

/// The first ~80 chars of body content as a preview, broken at a word boundary.
fn build_content_preview(
    content_text: Option<&str>,
    title: &str,
    subtitle: Option<&str>,
) -> String {
    let body = strip_title_subtitle(content_text, title, subtitle);
    if body.is_empty() {
        return String::new();
    }

    let first_line = body.split('\n').next().unwrap_or(body).trim();
    let char_count = first_line.chars().count();
    if char_count <= 80 {
        first_line.to_string()
    } else {
        let truncate_byte = char_to_byte(first_line, 80);
        let truncated = &first_line[..truncate_byte];
        let end = truncated
            .rfind(char::is_whitespace)
            .unwrap_or(truncate_byte);
        format!("{}\u{2026}", first_line[..end].trim())
    }
}

fn strip_title_subtitle<'a>(
    content_text: Option<&'a str>,
    title: &str,
    subtitle: Option<&str>,
) -> &'a str {
    let raw = match content_text {
        Some(t) if !t.is_empty() => t,
        _ => return "",
    };

    let mut body = raw;
    let trimmed = body.trim_start();
    if let Some(rest) = strip_prefix_ci(trimmed, title) {
        body = rest.trim_start_matches('\n').trim_start();
    }
    if let Some(sub) = subtitle {
        let trimmed = body.trim_start();
        if let Some(rest) = strip_prefix_ci(trimmed, sub) {
            body = rest.trim_start_matches('\n').trim_start();
        }
    }
    body
}

/// The remainder if `text` starts with `prefix`, compared case-insensitively by char.
fn strip_prefix_ci<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
    let prefix_chars: usize = prefix.chars().count();
    let text_prefix: String = text.chars().take(prefix_chars).collect();
    if text_prefix.len() >= prefix.len() && text_prefix.eq_ignore_ascii_case(prefix) {
        // Advance past the matched prefix using the byte length of the chars we consumed
        let byte_len: usize = text
            .char_indices()
            .nth(prefix_chars)
            .map(|(b, _)| b)
            .unwrap_or(text.len());
        Some(&text[byte_len..])
    } else {
        None
    }
}

/// Split a query into runs of alphanumeric chars, every other character a separator.
///
/// FTS5's default `unicode61` tokenizer reproduced, as the index is the authority: "multi-color"
/// finds the same rows as "multi color". It also keeps FTS5 from reading `-` as NOT or a column
/// qualifier and `'` as a phrase delimiter. The highlighter mirrors it through `ftsTokens`;
/// both answer to `tests/fixtures/search-tokenization.json`.
pub fn fts_tokens(query: &str) -> Vec<String> {
    query
        .split_whitespace()
        .flat_map(|word| {
            word.split(|c: char| !c.is_alphanumeric())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
        })
        .collect()
}

/// Searches all FTS5 columns with bm25 weighting so title matches rank above content matches.
/// The last token matches as a prefix. Returns up to 20 results with plain text excerpts; the
/// frontend highlights.
pub async fn search_pages_impl(
    pool: &sqlx::SqlitePool,
    query: String,
    include_completed: Option<bool>,
) -> AppResult<SearchResponse> {
    search_pages_scan(pool, query, include_completed, DEFAULT_SEARCH_SCAN).await
}

/// [`search_pages_impl`] over only the pages `filter` allows, or every page without one. The index
/// is searched within them, so the results and the completed count are the closest and the count
/// among those pages.
pub async fn search_pages_filtered(
    pool: &sqlx::SqlitePool,
    query: &str,
    include_completed: bool,
    filter: Option<PageFilter>,
) -> AppResult<SearchResponse> {
    let Some(mut query) = Query::of(query, Terms::All) else {
        return Ok(SearchResponse::empty());
    };

    if filter.is_some() {
        let ids: Vec<String> = list_pages_impl(pool, filter)
            .await?
            .into_iter()
            .map(|page| page.id)
            .collect();
        query.allowed = Some(serde_json::json!(ids).to_string());
    }

    scan_matches(pool, &query, include_completed, DEFAULT_SEARCH_SCAN).await
}

/// [`search_pages_impl`] with the scan chosen by the caller.
///
/// Past the scan, two capped streams are scored: the newest matches, and the newest in the
/// title or subtitle. Their bm25 scores aren't comparable, since each query weighs terms by its
/// own match count, so the title stream ranks first and the rest follow. That is close to
/// exact, as a title hit weighs ten times a body hit. Scoring the capped candidates in one
/// query by rowid was rejected: FTS5 rebuilds the whole match list per candidate (35 s at
/// 200,000 pages). With completed pages excluded and most scanned matches done, fewer than
/// twenty come back though older open matches exist.
pub async fn search_pages_scan(
    pool: &sqlx::SqlitePool,
    query: String,
    include_completed: Option<bool>,
    scan: SearchScan,
) -> AppResult<SearchResponse> {
    let include_completed = include_completed.unwrap_or(false);
    let Some(query) = Query::of(&query, Terms::All) else {
        return Ok(SearchResponse::empty());
    };

    scan_matches(pool, &query, include_completed, scan).await
}

async fn scan_matches(
    pool: &sqlx::SqlitePool,
    query: &Query,
    include_completed: bool,
    scan: SearchScan,
) -> AppResult<SearchResponse> {
    let cap = match scan {
        SearchScan::Newest(n) if matches_more_than(pool, query, n).await? => i64::try_from(n).ok(),
        _ => None,
    };
    let (rows, completed_count) = ranked_search(pool, query, cap, include_completed).await?;

    let results = rows
        .into_iter()
        .map(|row| to_result(row, &query.tokens))
        .collect();

    Ok(SearchResponse {
        results,
        completed_count,
        completed_count_capped: cap.is_some(),
    })
}

/// Matches a page of [`search_page`] scores at most: the newest this many below its cursor.
pub const SEARCH_PAGE_WINDOW: i64 = 2_000;

/// Where a page of [`search_page`] starts: the window of matches older than `before`, past the
/// first `skip` results of it, with `before` 0 for the newest. Written as `before.skip`, which is
/// what a caller hands back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchCursor {
    pub before: i64,
    pub skip: usize,
}

impl SearchCursor {
    pub fn parse(text: &str) -> Option<Self> {
        let (before, skip) = text.split_once('.')?;
        Some(Self {
            before: before.parse().ok()?,
            skip: skip.parse().ok()?,
        })
    }
}

impl std::fmt::Display for SearchCursor {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}", self.before, self.skip)
    }
}

/// One page of [`search_page`]'s results, and where the next one starts.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub results: Vec<SearchResult>,
    /// Completed pages among the matches this page scored.
    pub completed_count: i64,
    /// Older matches exist past the ones this page scored.
    pub completed_count_capped: bool,
    /// Hand this back for the next page; absent once every match has been shown.
    pub next: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct WindowFacts {
    scored: i64,
    shown: i64,
    completed: i64,
    floor: Option<i64>,
}

/// Which of a query's words a page must contain.
///
/// The app always searches with [`Terms::All`], the way a search box narrows as you type.
/// [`Terms::Any`] exists for an assistant over the CLI, which tends to search a whole phrase
/// ("health doctor visits") where a person would type one word.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Terms {
    All,
    Any,
}

/// Searches a page at a time, for a caller wanting more than the first twenty: each page ranks
/// a window of the newest [`SEARCH_PAGE_WINDOW`] matches as the app does and shows `limit` of
/// them; the cursor walks that window, then the next older one. Scoring every match took 141 s
/// for a common word at 200,000 pages.
pub async fn search_page(
    pool: &sqlx::SqlitePool,
    query: &str,
    terms: Terms,
    include_completed: bool,
    limit: usize,
    cursor: Option<SearchCursor>,
) -> AppResult<SearchPage> {
    search_window(
        pool,
        query,
        terms,
        include_completed,
        limit,
        cursor,
        SEARCH_PAGE_WINDOW,
    )
    .await
}

/// [`search_page`] over windows of `window` matches.
async fn search_window(
    pool: &sqlx::SqlitePool,
    query: &str,
    terms: Terms,
    include_completed: bool,
    limit: usize,
    cursor: Option<SearchCursor>,
    window: i64,
) -> AppResult<SearchPage> {
    let Some(query) = Query::of(query, terms) else {
        return Ok(SearchPage {
            results: vec![],
            completed_count: 0,
            completed_count_capped: false,
            next: None,
        });
    };
    let at = cursor.unwrap_or(SearchCursor { before: 0, skip: 0 });
    let below = if at.before == 0 { i64::MAX } else { at.before };
    let (status_filter, done_last) = if include_completed {
        (
            "",
            "CASE WHEN pages.status <> 'not_started' THEN 1 ELSE 0 END,",
        )
    } else {
        ("AND pages.status = 'not_started'", "")
    };
    let spread = spread_cte(&query);
    let win = newest_cte(&query, "win", "?1", !query.words.is_empty());
    let window_sql = format!(
        "WITH {spread}, {win},
         titled AS MATERIALIZED (
             SELECT DISTINCT pages_fts.rowid >> {SLOT_BITS} AS r FROM pages_fts
             WHERE pages_fts MATCH ?2 AND pages_fts.rowid < ?4
               AND pages_fts.rowid >= (SELECT page FROM win_floor) << {SLOT_BITS}),
         matched AS (
             SELECT CASE WHEN win.r IN (SELECT r FROM titled) THEN 0 ELSE 1 END AS tier,
                    win.score, win.r, pages.*
             FROM win CROSS JOIN pages ON pages.rowid = win.r
             WHERE pages.deleted_at IS NULL)"
    );
    let rows_sql = format!(
        "{window_sql}
         SELECT {SEARCH_COLUMNS} FROM matched AS pages
         WHERE 1 {status_filter}
         ORDER BY pages.tier, pages.score, {done_last} pages.updated_at DESC
         LIMIT ?6 OFFSET ?7"
    );
    let bounds = Bounds {
        below,
        window,
        limit: i64::try_from(limit).unwrap_or(i64::MAX),
        offset: i64::try_from(at.skip).unwrap_or(i64::MAX),
    };
    let rows = query
        .bind(
            sqlx::query_as::<_, SearchRow>(sqlx::AssertSqlSafe(rows_sql.as_str())), // sql-ok: fragments are compile-time constants
            bounds,
        )
        .fetch_all(pool)
        .await?;
    let facts_sql = format!(
        "{window_sql}
         SELECT (SELECT COUNT(*) FROM win) AS scored,
                (SELECT COUNT(*) FROM matched AS pages WHERE 1 {status_filter}) AS shown,
                (SELECT COUNT(*) FROM matched WHERE status <> 'not_started') AS completed,
                (SELECT MIN(r) FROM win) AS floor"
    );
    let facts = query
        .bind(
            sqlx::query_as::<_, WindowFacts>(sqlx::AssertSqlSafe(facts_sql.as_str())), // sql-ok: fragments are compile-time constants
            Bounds {
                limit: 0,
                offset: 0,
                ..bounds
            },
        )
        .fetch_one(pool)
        .await?;

    let shown_through = at.skip + rows.len();
    let full = facts.scored >= window;
    let next = if i64::try_from(shown_through).unwrap_or(i64::MAX) < facts.shown {
        Some(SearchCursor {
            before: at.before,
            skip: shown_through,
        })
    } else {
        facts.floor.filter(|_| full).map(|floor| SearchCursor {
            before: floor,
            skip: 0,
        })
    };
    Ok(SearchPage {
        results: rows
            .into_iter()
            .map(|row| to_result(row, &query.tokens))
            .collect(),
        completed_count: facts.completed,
        completed_count_capped: full,
        next: next.map(|c| c.to_string()),
    })
}

/// A query as the index is searched with it. Every statement below binds the same parameters:
///
/// - `?1` the query, `?2` the query within the title or subtitle, `?8` any of its words;
/// - `?3` the page rowid matches sit below, and `?4` the index row they sit below;
/// - `?5` how many of the newest matched pages to score, `?6` and `?7` the rows shown;
/// - `?9` on, one word each, when a page's words can sit in different rows;
/// - last, the ids of the pages a filter allows, when there is one.
struct Query {
    tokens: Vec<String>,
    fts: String,
    titled: String,
    any: String,
    /// One query per word, for [`Terms::All`] of two words or more: one word, or any of several,
    /// is found within a row, but all of several can be spread over a long page's chunks.
    words: Vec<String>,
    /// The ids of the only pages to search, as a JSON array.
    allowed: Option<String>,
}

#[derive(Clone, Copy)]
struct Bounds {
    below: i64,
    window: i64,
    limit: i64,
    offset: i64,
}

impl Bounds {
    /// Every match, unshown.
    const ALL: Bounds = Bounds {
        below: i64::MAX,
        window: i64::MAX,
        limit: 0,
        offset: 0,
    };
}

impl Query {
    fn of(text: &str, terms: Terms) -> Option<Self> {
        let tokens = fts_tokens(text.trim());
        if tokens.is_empty() {
            return None;
        }

        let fts = fts_match(&tokens, terms);
        let is_spreadable = terms == Terms::All && tokens.len() > 1;
        let words = if is_spreadable {
            let last = tokens.len() - 1;
            tokens
                .iter()
                .enumerate()
                .map(|(i, t)| {
                    if i == last {
                        format!("{t}*")
                    } else {
                        t.clone()
                    }
                })
                .collect()
        } else {
            Vec::new()
        };
        Some(Self {
            titled: format!("{{title subtitle}}: ({fts})"),
            any: fts_match(&tokens, Terms::Any),
            fts,
            tokens,
            words,
            allowed: None,
        })
    }

    /// `allowed`: the pages a filter lets through, for [`Self::only_allowed`] to read. Empty, or
    /// ending in a comma so the next table can follow.
    fn allowed_cte(&self) -> String {
        if self.allowed.is_none() {
            return String::new();
        }

        format!(
            "allowed AS MATERIALIZED (
                 SELECT rowid AS page FROM pages WHERE id IN (SELECT value FROM json_each(?{}))),",
            9 + self.words.len()
        )
    }

    /// The condition keeping `page`, an SQL expression for a page's rowid, within the filter.
    fn only_allowed(&self, page: &str) -> String {
        if self.allowed.is_none() {
            return String::new();
        }

        format!("AND {page} IN (SELECT page FROM allowed)")
    }

    fn bind<'q, O>(
        &'q self,
        statement: sqlx::query::QueryAs<'q, sqlx::Sqlite, O, sqlx::sqlite::SqliteArguments>,
        bounds: Bounds,
    ) -> sqlx::query::QueryAs<'q, sqlx::Sqlite, O, sqlx::sqlite::SqliteArguments> {
        let below_row = bounds.below.checked_mul(1 << SLOT_BITS).unwrap_or(i64::MAX);
        let mut statement = statement
            .bind(&self.fts)
            .bind(&self.titled)
            .bind(bounds.below)
            .bind(below_row)
            .bind(bounds.window)
            .bind(bounds.limit)
            .bind(bounds.offset)
            .bind(&self.any);
        for word in &self.words {
            statement = statement.bind(word);
        }
        if let Some(allowed) = &self.allowed {
            statement = statement.bind(allowed);
        }
        statement
    }
}

/// The FTS5 query for `tokens`: each a term, the last a prefix, so a word still being typed matches.
fn fts_match(tokens: &[String], terms: Terms) -> String {
    tokens
        .iter()
        .enumerate()
        .map(|(i, t)| {
            if i == tokens.len() - 1 {
                format!("{t}*")
            } else {
                t.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(match terms {
            Terms::All => " ",
            Terms::Any => " OR ",
        })
}

/// `spread`: the long pages below `?3` holding every one of the query's words somewhere across their
/// rows, though maybe in no one row. Only a page with a chunk past the first slot can. Each word's
/// pages are read from the index once, as a set: looking a word up page by page made FTS5 expand
/// the prefix word across the whole index once a page, 730 ms for 500 long pages.
fn spread_cte(query: &Query) -> String {
    let words = query.words.len();
    if words == 0 {
        return "spread AS (SELECT NULL AS page WHERE 0)".to_string();
    }

    let checks: String = (0..words)
        .map(|i| {
            format!(
                "AND long.page IN (SELECT pages_fts.rowid >> {SLOT_BITS} FROM pages_fts
                                   WHERE pages_fts MATCH ?{})\n",
                9 + i
            )
        })
        .collect();
    format!(
        "spread AS MATERIALIZED (
             SELECT long.page AS page
             FROM (SELECT DISTINCT row >> {SLOT_BITS} AS page FROM search_rows
                   WHERE (row & {SLOT_MASK}) >= 2) AS long
             WHERE long.page < ?3 {only_allowed}
             {checks})",
        only_allowed = query.only_allowed("long.page")
    )
}

/// `{name}`: the newest `?5` pages matching `matching` below page `?3`, as `r` (the page's rowid)
/// and `score`. With `spread`, the pages `spread` found join them.
///
/// The pages are found newest first without scoring any, then every row of theirs that matches is
/// scored in one pass over their range of the index, as they lie together there. A page scores by
/// its best row. `spread` pages, matching in no one row, score by their best row holding any word.
fn newest_cte(query: &Query, name: &str, matching: &str, spread: bool) -> String {
    let only_allowed = query.only_allowed(&format!("(pages_fts.rowid >> {SLOT_BITS})"));
    let (with_spread, spread_scored) = if spread {
        (
            "UNION SELECT page FROM spread".to_string(),
            format!(
                "UNION ALL
                 SELECT page, (SELECT {BM25} FROM pages_fts WHERE pages_fts MATCH ?8
                     AND pages_fts.rowid BETWEEN spread.page << {SLOT_BITS}
                     AND (spread.page << {SLOT_BITS}) + {SLOT_MASK}
                     ORDER BY 1 LIMIT 1)
                 FROM spread
                 WHERE page >= (SELECT page FROM {name}_floor)
                   AND page NOT IN (SELECT page FROM {name}_rows)"
            ),
        )
    } else {
        (String::new(), String::new())
    };
    format!(
        "{name}_newest AS MATERIALIZED (
             SELECT DISTINCT pages_fts.rowid >> {SLOT_BITS} AS page FROM pages_fts
             WHERE pages_fts MATCH {matching} AND pages_fts.rowid < ?4 {only_allowed}
             ORDER BY pages_fts.rowid DESC LIMIT ?5),
         {name}_floor AS MATERIALIZED (
             SELECT MIN(page) AS page FROM (
                 SELECT page FROM {name}_newest {with_spread} ORDER BY page DESC LIMIT ?5)),
         {name}_rows AS MATERIALIZED (
             SELECT pages_fts.rowid >> {SLOT_BITS} AS page, {BM25} AS score FROM pages_fts
             WHERE pages_fts MATCH {matching} AND pages_fts.rowid < ?4
               AND pages_fts.rowid >= (SELECT page FROM {name}_floor) << {SLOT_BITS}
               {only_allowed}),
         {name} AS MATERIALIZED (
             SELECT page AS r, MIN(score) AS score FROM {name}_rows GROUP BY page
             {spread_scored})"
    )
}

/// A matched page as search shows it: an excerpt around the match and where the match was.
fn to_result(row: SearchRow, tokens: &[String]) -> SearchResult {
    let body_excerpt = build_excerpt(
        row.content_text.as_deref(),
        &row.title,
        row.subtitle.as_deref(),
        tokens,
    );
    let excerpt = if body_excerpt.is_empty() {
        build_mirror_excerpt(row.mirror_search_text.as_deref(), tokens)
    } else {
        body_excerpt
    };

    let title_lower = row.title.to_lowercase();
    let title_hit = tokens
        .iter()
        .any(|t| title_lower.contains(&t.to_lowercase()));
    let subtitle_hit = row
        .subtitle
        .as_deref()
        .map(|s| {
            let s_lower = s.to_lowercase();
            tokens.iter().any(|t| s_lower.contains(&t.to_lowercase()))
        })
        .unwrap_or(false);
    let content_hit = !excerpt.is_empty();
    let match_source = match (title_hit, subtitle_hit, content_hit) {
        (true, _, true) => "both",
        (true, _, false) => "title",
        (_, true, _) => "subtitle",
        _ => "content",
    }
    .to_string();

    let tags = crate::pages::stored_json(&row.id, "tags", row.tags.as_deref()).unwrap_or_default();

    let content_preview = build_content_preview(
        row.content_text.as_deref(),
        &row.title,
        row.subtitle.as_deref(),
    );

    SearchResult {
        id: row.id,
        title: row.title,
        excerpt,
        match_source,
        status: row.status,
        subtitle: row.subtitle,
        scheduled_date: row.scheduled_start,
        scheduled_end: row.scheduled_end,
        folder_id: row.folder_id,
        priority: row.priority,
        tags,
        content_preview,
        is_recurring: row.is_recurring,
        schedule_locked: row.schedule_locked,
    }
}

/// Whether `query` matches more than `n` pages, reading at most `n + 1` of them from the index and
/// scoring none.
async fn matches_more_than(pool: &sqlx::SqlitePool, query: &Query, n: usize) -> AppResult<bool> {
    let probe = i64::try_from(n).unwrap_or(i64::MAX - 1) + 1;
    let spread = spread_cte(query);
    let allowed = query.allowed_cte();
    let only_allowed = query.only_allowed(&format!("(pages_fts.rowid >> {SLOT_BITS})"));
    let sql = format!(
        "WITH {allowed} {spread}
         SELECT COUNT(*) FROM (
             SELECT page FROM (
                 SELECT DISTINCT pages_fts.rowid >> {SLOT_BITS} AS page FROM pages_fts
                 WHERE pages_fts MATCH ?1 {only_allowed} LIMIT ?5)
             UNION SELECT page FROM spread)"
    );
    let (found,): (i64,) = query
        .bind(
            sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str())), // sql-ok: fragments are compile-time constants
            Bounds {
                window: probe,
                ..Bounds::ALL
            },
        )
        .fetch_one(pool)
        .await?;
    Ok(found >= probe)
}

/// A ranked match, with the completed count the query computes once beside every row.
#[derive(Debug, sqlx::FromRow)]
struct RankedRow {
    #[sqlx(flatten)]
    row: SearchRow,
    completed_count: i64,
}

/// The ranking [`search_pages_scan`] describes, as one statement so each stream is built once: a
/// prefix term makes FTS5 assemble the whole match list before streaming it, most of the cost at
/// size. Uncapped, every match is scored as one stream. Completed pages sort after every open one
/// and are dropped here, so the count still arrives when no open page matched.
async fn ranked_search(
    pool: &sqlx::SqlitePool,
    query: &Query,
    cap: Option<i64>,
    include_completed: bool,
) -> AppResult<(Vec<SearchRow>, i64)> {
    let sql = ranked_sql(query, cap.is_some(), include_completed);
    let ranked = query
        .bind(
            sqlx::query_as::<_, RankedRow>(sqlx::AssertSqlSafe(sql.as_str())), // sql-ok: fragments are compile-time constants
            Bounds {
                window: cap.unwrap_or(i64::MAX),
                ..Bounds::ALL
            },
        )
        .fetch_all(pool)
        .await?;
    let completed = ranked.first().map_or(0, |r| r.completed_count);
    let rows = ranked
        .into_iter()
        .map(|r| r.row)
        .filter(|row| include_completed || row.status == "not_started")
        .collect();
    Ok((rows, completed))
}

/// [`ranked_search`]'s statement. The matches drive the join to their pages, and `CROSS JOIN`
/// fixes that order: without table statistics SQLite can start the completed count from the
/// closed pages and probe the search index once for each, 3 s at 500,000 pages.
fn ranked_sql(query: &Query, is_capped: bool, include_completed: bool) -> String {
    let (done_first, done_last) = if include_completed {
        (
            "",
            "CASE WHEN pages.status <> 'not_started' THEN 1 ELSE 0 END,",
        )
    } else {
        (
            "CASE WHEN pages.status <> 'not_started' THEN 1 ELSE 0 END,",
            "",
        )
    };
    let spread = spread_cte(query);
    let body = newest_cte(query, "body", "?1", !query.words.is_empty());
    let candidates = if is_capped {
        format!(
            "{titled},
             candidates AS (
                 SELECT r, 0 AS tier, score FROM titled
                 UNION ALL
                 SELECT r, 1 AS tier, score FROM body WHERE r NOT IN (SELECT r FROM titled))",
            titled = newest_cte(query, "titled", "?2", false)
        )
    } else {
        "candidates AS (SELECT r, 0 AS tier, score FROM body)".to_string()
    };
    let allowed = query.allowed_cte();
    format!(
        "WITH {allowed} {spread}, {body}, {candidates},
         live AS (
             SELECT candidates.tier, candidates.score, pages.*
             FROM candidates CROSS JOIN pages ON pages.rowid = candidates.r
             WHERE pages.deleted_at IS NULL)
         SELECT {SEARCH_COLUMNS},
                (SELECT COUNT(*) FROM live WHERE status <> 'not_started') AS completed_count
         FROM live AS pages
         ORDER BY {done_first} pages.tier, pages.score, {done_last} pages.updated_at DESC
         LIMIT {SEARCH_RESULT_LIMIT}"
    )
}

/// Builds the search index again from every page and chunk: what `044_search_index_per_chunk.sql`
/// built it with, for a workspace whose derived text or index definition has changed since.
pub(crate) async fn rebuild_index(pool: &sqlx::SqlitePool) -> AppResult<()> {
    let mut tx = pool.begin().await?;
    for statement in [
        "INSERT INTO pages_fts (pages_fts) VALUES ('delete-all')",
        "DELETE FROM search_rows",
        "INSERT INTO search_rows (page_id, chunk_id, row)
         SELECT id, '', rowid << 20 FROM pages",
        "INSERT INTO search_rows (page_id, chunk_id, row)
         SELECT c.page_id, c.chunk_id,
                (p.rowid << 20) + ROW_NUMBER() OVER (PARTITION BY c.page_id ORDER BY c.ord)
         FROM page_chunks AS c JOIN pages AS p ON p.id = c.page_id",
        "INSERT INTO pages_fts (rowid, title, subtitle, text, tags, mirror_search_text)
         SELECT s.row, p.title, p.subtitle, COALESCE(pikos_chunk_text(c.body), ''), p.tags,
                p.mirror_search_text
         FROM search_rows AS s JOIN pages AS p ON p.id = s.page_id
         LEFT JOIN page_chunks AS c ON c.page_id = s.page_id AND c.chunk_id = s.chunk_id",
    ] {
        sqlx::query(statement).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// How the search index's definition compares with the one it was last built from. The
/// definition is the full-text table's SQL and its triggers', which name the indexed columns and
/// the tokenizer, so a migration that changes either changes it.
pub(crate) enum IndexDefinition {
    Unchanged,
    /// Nothing recorded yet. Recorded without a rebuild, since every definition change before the
    /// record existed came with its own version bump.
    Unrecorded(String),
    Changed(String),
}

pub(crate) async fn index_definition(pool: &sqlx::SqlitePool) -> AppResult<IndexDefinition> {
    let parts: Vec<String> = sqlx::query_scalar(
        "SELECT sql FROM sqlite_master
         WHERE (type = 'table' AND name = 'pages_fts')
            OR (type = 'trigger' AND name GLOB 'pages_fts_*')
         ORDER BY type, name",
    )
    .fetch_all(pool)
    .await?;
    let current = parts.join("\n");

    let recorded: Option<String> =
        sqlx::query_scalar("SELECT definition FROM search_index_definition WHERE id = 1")
            .fetch_one(pool)
            .await?;

    Ok(match recorded {
        None => IndexDefinition::Unrecorded(current),
        Some(recorded) if recorded == current => IndexDefinition::Unchanged,
        Some(_) => IndexDefinition::Changed(current),
    })
}

pub(crate) async fn record_index_definition(
    pool: &sqlx::SqlitePool,
    definition: &str,
) -> AppResult<()> {
    sqlx::query("UPDATE search_index_definition SET definition = ? WHERE id = 1")
        .bind(definition)
        .execute(pool)
        .await?;

    Ok(())
}

#[cfg(test)]
#[path = "search_tests.rs"]
mod search_tests;
