use super::*;
use crate::pool::{insert_test_page, test_pool, TestPage};

async fn seed_pages(pool: &sqlx::SqlitePool) {
    for (id, title, subtitle, content_text, status, tags) in [
        (
            "p1",
            "Morning routine",
            None,
            "Coffee, journaling, exercise.",
            "not_started",
            "[]",
        ),
        (
            "p2",
            "Project notes",
            Some("morning sync"),
            "Discussed Q3 roadmap.",
            "not_started",
            "[]",
        ),
        (
            "p3",
            "Random journal",
            None,
            "Felt great this morning after a walk.",
            "not_started",
            "[]",
        ),
        (
            "p4",
            "Finished onboarding",
            None,
            "Closed the morning module last week.",
            "done",
            "[]",
        ),
        (
            "p5",
            "Deleted draft",
            None,
            "Should never appear in morning search.",
            "not_started",
            "[]",
        ),
        (
            "p6",
            "Multi-color palette",
            None,
            "Picking accent shades.",
            "not_started",
            "[]",
        ),
        (
            "p7",
            "Don't forget milk",
            None,
            "Grocery reminder.",
            "not_started",
            "[]",
        ),
        (
            "p8",
            "Tag-heavy",
            None,
            "Body has nothing relevant.",
            "not_started",
            r#"["mindfulness"]"#,
        ),
    ] {
        insert_test_page(
            pool,
            TestPage {
                id,
                title,
                subtitle,
                content_text,
                status,
                tags_json: tags,
                ..TestPage::new(id, title)
            },
        )
        .await
        .unwrap();
    }
    sqlx::query("UPDATE pages SET deleted_at = '2026-01-01T00:00:00Z' WHERE id = 'p5'")
        .execute(pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn title_match_outranks_content_match() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    let resp = search_pages_impl(&pool, "morning".into(), None)
        .await
        .unwrap();
    // A title match ranks above a body-only match.
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    let p1 = ids.iter().position(|&i| i == "p1").expect("p1 present");
    let p3 = ids.iter().position(|&i| i == "p3").expect("p3 present");
    assert!(
        p1 < p3,
        "title match (p1) should outrank body match (p3): {ids:?}"
    );
}

#[tokio::test]
async fn excludes_deleted_and_completed_by_default() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    let resp = search_pages_impl(&pool, "morning".into(), None)
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(!ids.contains(&"p5"), "soft-deleted page leaked: {ids:?}");
    assert!(!ids.contains(&"p4"), "completed page leaked: {ids:?}");
    assert_eq!(resp.completed_count, 1, "p4 is the only done match");
}

#[tokio::test]
async fn include_completed_returns_done_pages() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    let resp = search_pages_impl(&pool, "morning".into(), Some(true))
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(ids.contains(&"p4"), "completed page absent: {ids:?}");
    assert!(!ids.contains(&"p5"), "soft-deleted page leaked: {ids:?}");
    assert_eq!(resp.completed_count, 1);
}

#[tokio::test]
async fn a_hit_says_whether_its_page_repeats() {
    let pool = test_pool().await;
    seed_pages(&pool).await;
    sqlx::query(
        "INSERT INTO page_recurrence_rules (id, page_id, rrule, rrule_exdates, scheduled_start, timezone, created_at) \
         VALUES ('r1', 'p1', 'FREQ=WEEKLY', '[]', '2026-06-01T09:00:00', 'America/New_York', '2026-01-01')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let resp = search_pages_impl(&pool, "morning".into(), None)
        .await
        .unwrap();
    let repeats = |id: &str| {
        resp.results
            .iter()
            .find(|r| r.id == id)
            .map(|r| (r.is_recurring, r.schedule_locked))
    };

    assert_eq!(repeats("p1"), Some((true, false)));
    assert_eq!(repeats("p3"), Some((false, false)));
}

#[tokio::test]
async fn prefix_match_on_last_token() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    // The trailing `*` makes "morn" match "morning".
    let resp = search_pages_impl(&pool, "morn".into(), None).await.unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(ids.contains(&"p1"), "prefix match missed p1: {ids:?}");
}

#[tokio::test]
async fn hyphenated_query_does_not_crash() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    // FTS5 would read `-` as NOT or a column qualifier and error, so the tokenizer splits on it.
    let resp = search_pages_impl(&pool, "multi-color".into(), None)
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(ids.contains(&"p6"), "hyphen query missed p6: {ids:?}");
}

#[tokio::test]
async fn apostrophe_query_does_not_crash() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    // `'` in FTS5 syntax is a phrase delimiter — must be stripped.
    let resp = search_pages_impl(&pool, "don't".into(), None)
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(ids.contains(&"p7"), "apostrophe query missed p7: {ids:?}");
}

#[tokio::test]
async fn tag_match_returns_result() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    // "mindfulness" only appears in p8's tags JSON.
    let resp = search_pages_impl(&pool, "mindfulness".into(), None)
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert!(ids.contains(&"p8"), "tag match missed p8: {ids:?}");
}

#[tokio::test]
async fn a_metadata_only_hit_quotes_the_metadata() {
    let pool = test_pool().await;
    seed_pages(&pool).await;
    insert_test_page(&pool, TestPage::new("p9", "Standup"))
        .await
        .unwrap();
    sqlx::query(
        "UPDATE pages SET mirror_search_text = 'Weyland Room' || CHAR(10) || 'priya@example.com'
         WHERE id = 'p9'",
    )
    .execute(&pool)
    .await
    .unwrap();

    for query in ["weyland", "priya"] {
        let resp = search_pages_impl(&pool, query.into(), None).await.unwrap();
        let hit = resp
            .results
            .iter()
            .find(|r| r.id == "p9")
            .unwrap_or_else(|| panic!("{query} missed p9"));
        assert!(
            hit.excerpt.to_lowercase().contains(query),
            "{query} excerpt: {:?}",
            hit.excerpt
        );
        assert_eq!(
            hit.match_source, "content",
            "{query}: this label hides the excerpt"
        );
    }
}

#[tokio::test]
async fn a_body_hit_outranks_the_metadata_for_the_excerpt() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "moved to the annex",
            ..TestPage::new("p1", "Standup")
        },
    )
    .await
    .unwrap();
    sqlx::query("UPDATE pages SET mirror_search_text = 'Annex Room' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();

    let resp = search_pages_impl(&pool, "annex".into(), None)
        .await
        .unwrap();
    assert_eq!(resp.results[0].excerpt, "moved to the annex");
}

#[tokio::test]
async fn empty_query_returns_empty() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    let resp = search_pages_impl(&pool, "   ".into(), None).await.unwrap();
    assert!(resp.results.is_empty());
    assert_eq!(resp.completed_count, 0);
}

#[test]
fn build_excerpt_centers_on_match() {
    let body = "alpha beta gamma morning delta epsilon zeta";
    let out = build_excerpt(Some(body), "title", None, &["morning".into()]);
    assert!(out.contains("morning"), "{out:?}");
}

#[test]
fn build_excerpt_strips_title_and_subtitle() {
    // content_text often starts with title + subtitle (mirrors editor flow).
    let body = "My Page\nshort summary\nbody text with morning here";
    let out = build_excerpt(
        Some(body),
        "My Page",
        Some("short summary"),
        &["morning".into()],
    );
    assert!(!out.starts_with("My Page"), "title leaked: {out:?}");
    assert!(out.contains("morning"), "{out:?}");
}

/// Two blocks are two sentences, and HTML folds the newline between them into a space, reading as
/// one phrase nobody wrote.
#[test]
fn build_excerpt_joins_blocks_rather_than_running_them_together() {
    let body = "My Page\nMeasure the alcove\n\nOrder the desktop top";
    let out = build_excerpt(Some(body), "My Page", None, &["alcove".into()]);
    assert_eq!(out, "Measure the alcove \u{00B7} Order the desktop top");
}

/// A pasted URL has no whitespace, so the window's edge has no boundary to snap to, and cutting
/// there reads as corrupted data.
#[test]
fn build_excerpt_never_cuts_a_word_in_half() {
    // The hit sits far enough into the URL that the window's left edge lands inside it.
    let body = "My Page\nSee https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z/motorized-standing-desk";
    let out = build_excerpt(Some(body), "My Page", None, &["motorized".into()]);

    let first = out.trim_start_matches('\u{2026}');
    assert!(
        first.starts_with("https://"),
        "excerpt starts inside a word: {out:?}"
    );
}

/// The window must hold the match: snapping inward on a body with one space closes both edges
/// onto it.
#[test]
fn build_excerpt_keeps_the_match_when_the_body_has_one_space() {
    let body = "My Page\nSee ".to_string() + &"a".repeat(200) + "motorized" + &"b".repeat(200);
    let out = build_excerpt(Some(&body), "My Page", None, &["motorized".into()]);
    assert!(out.contains("motorized"), "{out:?}");
}

/// A mirror's metadata gets the same treatment, and it is the half a blank line tells apart:
/// replacing every newline would leave an empty block between two separators.
#[test]
fn build_mirror_excerpt_joins_blocks_rather_than_running_them_together() {
    let metadata = "Weyland Room  \n\n priya@example.com \nstandup";
    let out = build_mirror_excerpt(Some(metadata), &["priya".into()]);
    assert_eq!(
        out,
        "Weyland Room \u{00B7} priya@example.com \u{00B7} standup"
    );
}

#[test]
fn strip_prefix_ci_handles_multibyte() {
    // The char-based prefix strip must not panic on UTF-8.
    let stripped = strip_prefix_ci("Café au lait\nbody", "café");
    assert_eq!(stripped, Some(" au lait\nbody"));
}

#[tokio::test]
async fn a_query_within_the_scan_ranks_exactly() {
    let pool = test_pool().await;
    seed_pages(&pool).await;
    let ids = |resp: SearchResponse| resp.results.into_iter().map(|r| r.id).collect::<Vec<_>>();

    let scanned = search_pages_scan(&pool, "morning".into(), None, SearchScan::Newest(10))
        .await
        .unwrap();
    assert!(!scanned.completed_count_capped);
    let exact = search_pages_scan(
        &pool,
        "morning".into(),
        None,
        SearchScan::Newest(usize::MAX),
    )
    .await
    .unwrap();
    assert_eq!(ids(scanned), ids(exact));
}

#[tokio::test]
async fn past_the_scan_title_matches_lead_and_older_body_matches_drop() {
    let pool = test_pool().await;
    seed_pages(&pool).await;
    // "morning" matches p1 (title), p2 (subtitle), p3, p4 (done) and p5 (deleted) in the body,
    // inserted in that order. A scan of two reads p5 and p4 as the newest matches, and p2 and p1
    // as the newest title matches; p3 is older than the scan and has no title hit.
    let resp = search_pages_scan(&pool, "morning".into(), None, SearchScan::Newest(2))
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["p1", "p2"]);
    assert_eq!(resp.completed_count, 1);
    assert!(resp.completed_count_capped);

    let with_done = search_pages_scan(&pool, "morning".into(), Some(true), SearchScan::Newest(2))
        .await
        .unwrap();
    let ids: Vec<&str> = with_done.results.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["p1", "p2", "p4"]);
}

#[tokio::test]
async fn past_the_scan_only_the_pages_a_filter_allows_are_scanned() {
    let pool = test_pool().await;
    seed_pages(&pool).await;
    let mut query = Query::of("morning", Terms::All).unwrap();
    query.allowed = Some(r#"["p2", "p3"]"#.to_string());

    let resp = scan_matches(&pool, &query, false, SearchScan::Newest(1))
        .await
        .unwrap();
    let ids: Vec<&str> = resp.results.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["p2", "p3"]);
    assert_eq!(resp.completed_count, 0);
    assert!(resp.completed_count_capped);
}

#[tokio::test]
async fn the_index_drives_the_join_to_pages_without_statistics() {
    let pool = test_pool().await;
    sqlx::query("DELETE FROM sqlite_stat1")
        .execute(&pool)
        .await
        .ok();
    for (text, is_capped) in [("word", false), ("word", true), ("two words", true)] {
        let query = Query::of(text, Terms::All).unwrap();
        let sql = format!(
            "EXPLAIN QUERY PLAN {}",
            ranked_sql(&query, is_capped, false)
        );
        let plan: Vec<(i64, i64, i64, String)> = query
            .bind(
                sqlx::query_as(sqlx::AssertSqlSafe(sql.as_str())),
                Bounds::ALL,
            )
            .fetch_all(&pool)
            .await
            .unwrap();
        let reads_pages: Vec<&str> = plan
            .iter()
            .map(|step| step.3.as_str())
            .filter(|detail| detail.contains(" pages ") || detail.ends_with(" pages"))
            .collect();
        assert!(
            !reads_pages.is_empty()
                && reads_pages
                    .iter()
                    .all(|detail| detail.contains("INTEGER PRIMARY KEY (rowid=?)")),
            "{text}: pages is read other than by the matches' rowids: {plan:?}"
        );
    }
}

/// The index updates only when an indexed column is written, so the trigger names them. A column
/// added to the index and not to the trigger would stop updating search for edits to it alone.
#[tokio::test]
async fn the_index_update_trigger_names_every_indexed_column() {
    let pool = test_pool().await;
    // `text` is a chunk's, kept by the chunks' own triggers.
    let mut indexed: Vec<String> =
        sqlx::query_scalar("SELECT name FROM pragma_table_info('pages_fts') WHERE name != 'text'")
            .fetch_all(&pool)
            .await
            .unwrap();
    let sql: String =
        sqlx::query_scalar("SELECT sql FROM sqlite_master WHERE name = 'pages_fts_update'")
            .fetch_one(&pool)
            .await
            .unwrap();
    let list = sql
        .split("UPDATE OF")
        .nth(1)
        .and_then(|rest| rest.split(" ON pages").next())
        .expect("the trigger is narrowed to UPDATE OF its columns");
    let mut named: Vec<String> = list.split(',').map(|c| c.trim().to_string()).collect();
    indexed.sort();
    named.sort();
    assert_eq!(named, indexed);
}

async fn seed_matches(pool: &sqlx::SqlitePool, open: usize, done: usize) {
    for i in 0..open + done {
        let id = format!("m{i}");
        let title = if i == 1 {
            "Morning plan".to_string()
        } else {
            format!("Page {i}")
        };
        let mut page = TestPage::new(&id, &title);
        page.content_text = "an early morning";
        if i >= open {
            page.status = "done";
        }
        insert_test_page(pool, page).await.unwrap();
    }
}

async fn every_page(pool: &sqlx::SqlitePool, limit: usize, window: i64) -> Vec<Vec<String>> {
    let mut pages = Vec::new();
    let mut cursor = None;
    loop {
        let page = search_window(pool, "morning", Terms::All, false, limit, cursor, window)
            .await
            .unwrap();
        pages.push(page.results.into_iter().map(|r| r.id).collect());
        match page.next {
            Some(next) => cursor = SearchCursor::parse(&next),
            None => return pages,
        }
    }
}

#[tokio::test]
async fn search_pages_through_every_open_match_once_a_window_at_a_time() {
    let pool = test_pool().await;
    seed_matches(&pool, 7, 0).await;

    let pages = every_page(&pool, 2, 3).await;

    let mut seen: Vec<String> = pages.iter().flatten().cloned().collect();
    assert_eq!(seen.len(), 7, "pages: {pages:?}");
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), 7, "a match came twice: {pages:?}");
}

#[tokio::test]
async fn a_search_page_ranks_a_title_hit_first_in_its_window() {
    let pool = test_pool().await;
    seed_matches(&pool, 3, 0).await;

    let pages = every_page(&pool, 3, 3).await;

    assert_eq!(pages[0].first().map(String::as_str), Some("m1"));
}

#[tokio::test]
async fn a_search_page_leaves_done_matches_out_and_counts_them() {
    let pool = test_pool().await;
    seed_matches(&pool, 2, 2).await;

    let page = search_window(&pool, "morning", Terms::All, false, 20, None, 10)
        .await
        .unwrap();

    assert_eq!(page.results.len(), 2);
    assert_eq!(page.completed_count, 2);
    assert_eq!(page.next, None);
}

#[tokio::test]
async fn any_terms_finds_pages_holding_one_word_where_all_terms_finds_none() {
    let pool = test_pool().await;
    seed_pages(&pool).await;

    let all = search_page(&pool, "coffee roadmap", Terms::All, false, 20, None)
        .await
        .unwrap();
    let any = search_page(&pool, "coffee roadmap", Terms::Any, false, 20, None)
        .await
        .unwrap();

    assert!(all.results.is_empty());
    let mut ids: Vec<&str> = any.results.iter().map(|r| r.id.as_str()).collect();
    ids.sort_unstable();
    assert_eq!(ids, ["p1", "p2"]);
}

#[test]
fn a_search_cursor_reads_back_what_it_wrote_and_nothing_else() {
    let cursor = SearchCursor {
        before: 41,
        skip: 6,
    };
    assert_eq!(SearchCursor::parse(&cursor.to_string()), Some(cursor));
    assert_eq!(SearchCursor::parse("41"), None);
    assert_eq!(SearchCursor::parse("x.6"), None);
}

/// A paragraph a chunk closes on: past the 16 KB a chunk closes at, under the 32 KB it splits at.
fn chunk_paragraph(words: &str) -> serde_json::Value {
    let filler = "lorem ".repeat(3_000);
    serde_json::json!({
        "type": "paragraph",
        "content": [{ "type": "text", "text": format!("{words} {filler}") }]
    })
}

/// Saves page `id`, titled `title`, with a body of a chunk per entry of `chunks`, each holding that
/// entry's words. Fails unless the body really is that many chunks.
async fn long_page(pool: &sqlx::SqlitePool, id: &str, title: &str, chunks: &[&str]) {
    insert_test_page(pool, TestPage::new(id, title))
        .await
        .unwrap();
    let blocks: Vec<serde_json::Value> =
        chunks.iter().map(|words| chunk_paragraph(words)).collect();
    let body = serde_json::json!({ "type": "doc", "content": blocks }).to_string();
    crate::page_chunks::write_body(pool, id, &body)
        .await
        .unwrap();

    let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_chunks WHERE page_id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap();
    assert_eq!(
        stored,
        chunks.len() as i64,
        "{id} is not a chunk per paragraph"
    );
}

async fn found(pool: &sqlx::SqlitePool, query: &str) -> Vec<String> {
    let ranked = search_pages_impl(pool, query.into(), None).await.unwrap();
    let paged = search_page(pool, query, Terms::All, false, 20, None)
        .await
        .unwrap();
    let capped = search_pages_scan(pool, query.into(), None, SearchScan::Newest(1))
        .await
        .unwrap();
    let ids = |results: Vec<SearchResult>| {
        let mut ids: Vec<String> = results.into_iter().map(|r| r.id).collect();
        ids.sort();
        ids
    };
    let ranked = ids(ranked.results);
    assert_eq!(
        ids(paged.results),
        ranked,
        "{query}: a page of results disagrees"
    );
    if !capped.completed_count_capped {
        assert_eq!(
            ids(capped.results),
            ranked,
            "{query}: the capped search disagrees"
        );
    }
    ranked
}

/// A long page is stored a chunk at a time and indexed the same way, but it is still one page: a
/// word in its first chunk and one in its last find it together.
#[tokio::test]
async fn a_page_matches_when_each_word_is_in_a_different_chunk() {
    let pool = test_pool().await;
    long_page(&pool, "long", "Field notes", &["alpha", "middle", "omega"]).await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "alpha and omega on one line",
            ..TestPage::new("short", "Short")
        },
    )
    .await
    .unwrap();

    assert_eq!(found(&pool, "alpha omega").await, ["long", "short"]);
    assert_eq!(found(&pool, "omega alpha").await, ["long", "short"]);
    assert_eq!(found(&pool, "alpha middle omeg").await, ["long"]);
}

#[tokio::test]
async fn a_page_missing_one_word_does_not_match() {
    let pool = test_pool().await;
    long_page(&pool, "long", "Field notes", &["alpha", "middle", "omega"]).await;

    assert!(found(&pool, "alpha zebra").await.is_empty());
    assert!(found(&pool, "alpha middle zeb").await.is_empty());
    assert!(found(&pool, "zebra omega").await.is_empty());
}

/// The title, subtitle and tags are on the page as much as its body is, whether its body is one
/// chunk or many.
#[tokio::test]
async fn title_and_tag_words_count_toward_the_match() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "tomatoes along the fence",
            tags_json: r#"["allotment"]"#,
            ..TestPage::new("short", "Garden plan")
        },
    )
    .await
    .unwrap();
    long_page(
        &pool,
        "long",
        "Kitchen renovation",
        &["cabinets", "plumbing", "tiles"],
    )
    .await;
    sqlx::query(r#"UPDATE pages SET tags = '["budget"]', subtitle = 'spring' WHERE id = 'long'"#)
        .execute(&pool)
        .await
        .unwrap();

    assert_eq!(found(&pool, "garden tomatoes").await, ["short"]);
    assert_eq!(found(&pool, "allotment fence").await, ["short"]);
    assert_eq!(found(&pool, "kitchen tiles").await, ["long"]);
    assert_eq!(found(&pool, "budget cabinets tiles").await, ["long"]);
    assert_eq!(found(&pool, "spring plumb").await, ["long"]);
    assert!(found(&pool, "garden tiles").await.is_empty());
}

/// The ranking guard: a long page's many mentions must not outrank a page titled with the query, as
/// a sum over its chunks would let them.
#[tokio::test]
async fn a_page_titled_with_the_query_outranks_a_long_page_mentioning_it_often() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "agenda to follow",
            ..TestPage::new("titled", "Quarterly")
        },
    )
    .await
    .unwrap();
    let mentions = "quarterly ".repeat(40);
    long_page(&pool, "long", "Archive", &[mentions.as_str(); 12]).await;

    let ranked = search_pages_impl(&pool, "quarterly".into(), None)
        .await
        .unwrap();
    let ids: Vec<&str> = ranked.results.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["titled", "long"]);

    let paged = search_page(&pool, "quarterly", Terms::All, false, 20, None)
        .await
        .unwrap();
    let ids: Vec<&str> = paged.results.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(ids, ["titled", "long"]);
}

/// The index follows each kind of change to a page: a chunk typed into, the title renamed, the page
/// deleted.
#[tokio::test]
async fn the_index_follows_a_chunk_edit_a_rename_and_a_delete() {
    let pool = test_pool().await;
    long_page(&pool, "long", "Field notes", &["alpha", "middle", "omega"]).await;
    let rows = || async {
        sqlx::query_as::<_, (String, i64)>(
            "SELECT chunk_id, row FROM search_rows WHERE page_id = 'long' ORDER BY row",
        )
        .fetch_all(&pool)
        .await
        .unwrap()
    };
    let before = rows().await;
    assert_eq!(before.len(), 4, "the page's own row and one per chunk");

    let blocks: Vec<serde_json::Value> = ["alpha", "center", "omega"]
        .iter()
        .map(|words| chunk_paragraph(words))
        .collect();
    let body = serde_json::json!({ "type": "doc", "content": blocks }).to_string();
    crate::page_chunks::write_body(&pool, "long", &body)
        .await
        .unwrap();
    assert_eq!(rows().await, before, "an edit keeps every chunk's row");
    assert!(found(&pool, "middle").await.is_empty());
    assert_eq!(found(&pool, "center omega").await, ["long"]);

    sqlx::query("UPDATE pages SET title = 'Journal' WHERE id = 'long'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(found(&pool, "field").await.is_empty());
    assert_eq!(found(&pool, "journal center").await, ["long"]);

    sqlx::query("DELETE FROM pages WHERE id = 'long'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(rows().await.is_empty());
    assert!(found(&pool, "alpha").await.is_empty());
    sqlx::query("INSERT INTO pages_fts (pages_fts) VALUES ('integrity-check')")
        .execute(&pool)
        .await
        .unwrap();
}
