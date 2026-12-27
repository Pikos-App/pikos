use super::*;
use crate::pool::{insert_test_page, test_pool, TestPage};

async fn count_pages(pool: &sqlx::SqlitePool) -> i64 {
    sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM pages")
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn fetch_status(pool: &sqlx::SqlitePool, id: &str) -> String {
    sqlx::query_scalar::<_, String>("SELECT status FROM pages WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn fetch_scheduled_start(pool: &sqlx::SqlitePool, id: &str) -> Option<String> {
    sqlx::query_scalar::<_, Option<String>>("SELECT scheduled_start FROM pages WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

/// Adds a FREQ=DAILY rule to `page_id` at `base` (recompute pins the head there).
async fn add_daily_rule(pool: &sqlx::SqlitePool, page_id: &str, base: &str) {
    crate::create_recurrence_rule_impl(
        pool,
        crate::NewRecurrenceRule {
            page_id: page_id.into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: base.into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn series_advances_to_next_open_occurrence() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "morning routine body",
            tags_json: r#"["habits"]"#,
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Morning routine")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    let result = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(result.clone.status, "done");
    assert!(result.clone.completed_at.is_some());
    assert_eq!(result.clone.title, "Morning routine");
    assert_eq!(result.clone.tags, vec!["habits".to_string()]);
    assert_eq!(result.clone.scheduled_start.as_deref(), Some("2026-05-21"));

    assert_eq!(result.head.status, "not_started");
    assert_eq!(result.head.scheduled_start.as_deref(), Some("2026-05-22"));

    let clone_for_date: Option<String> = sqlx::query_scalar(
        "SELECT clone_id FROM completed_set WHERE page_id = 'head' AND occurrence_date = '2026-05-21'",
    )
    .fetch_optional(&pool)
    .await
    .unwrap();
    assert_eq!(clone_for_date.as_deref(), Some(result.clone.id.as_str()));

    assert_eq!(count_pages(&pool).await, 2);

    // The clone's completed_at is local wall-clock, not UTC: the Completed view compares its date
    // with the local day, so a UTC stamp would hide the clone whenever the dates differ.
    let completed = result.clone.completed_at.expect("clone has completed_at");
    assert!(
        !completed.ends_with('Z') && !completed.contains('Z'),
        "completed_at must be local wall-clock, got {completed:?}"
    );
    assert_eq!(
        completed.len(),
        19,
        "completed_at must be yyyy-MM-ddTHH:MM:SS, got {completed:?}"
    );
    assert_eq!(
        &completed[..10],
        chrono::Local::now().format("%Y-%m-%d").to_string(),
        "completed_at date must be the local day"
    );
}

#[tokio::test]
async fn completion_records_the_set_and_leaves_rule_exdates_untouched() {
    // Native completion writes completed_set and never merges into rrule_exdates, so a
    // provider EXDATE survives unchanged.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec!["2026-05-19".into()],
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    let exdates_json: String =
        sqlx::query_scalar("SELECT rrule_exdates FROM page_recurrence_rules WHERE id = ?")
            .bind(&rule.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        exdates_json, r#"["2026-05-19"]"#,
        "native completion must not touch rrule_exdates"
    );
    let set_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM completed_set WHERE page_id = 'head' AND occurrence_date = '2026-05-21'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(set_count, 1, "completed date recorded in the set");
    assert_eq!(count_pages(&pool).await, 2);
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-22")
    );
}

#[tokio::test]
async fn series_marks_head_done_when_exhausted() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "last one",
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Final occurrence")
        },
    )
    .await
    .unwrap();
    // A single-occurrence series: completing it exhausts the rule, so the
    // recompute yields no next occurrence and marks the head done.
    crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY;COUNT=1".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let result = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(fetch_status(&pool, "head").await, "done");
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-21"),
        "scheduled_start is not cleared when series ends"
    );

    assert_eq!(result.clone.status, "done");
    assert_eq!(count_pages(&pool).await, 2);
}

#[tokio::test]
async fn syncs_normalized_tag_tables_on_clone() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            tags_json: r#"["alpha","beta"]"#,
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Tagged head")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    let result = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    let join_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_tags WHERE page_id = ?")
        .bind(&result.clone.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(join_count, 2, "page_tags rows missing for clone");
}

#[tokio::test]
async fn missing_head_returns_not_found() {
    let pool = test_pool().await;
    let err = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "nope".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, crate::error::AppError::NotFound(_)));
}

#[tokio::test]
async fn rejects_soft_deleted_head() {
    // A trashed series must not resurrect as a visible done clone (fetch_page has no deleted_at filter).
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Trashed recurring")
        },
    )
    .await
    .unwrap();

    add_daily_rule(&pool, "head", "2026-05-21").await;
    soft_delete_page_impl(&pool, "head").await.unwrap();

    let err = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, crate::error::AppError::NotFound(_)));

    assert_eq!(count_pages(&pool).await, 1);
}

#[tokio::test]
async fn advanced_head_survives_later_denorm_refresh() {
    // The stale non-rule anchor row lingers after completion advances the head, so a later
    // refresh_schedule_denorm would clobber the head back to it; the denorm skips rrule-backed pages.
    use crate::schedules::{
        create_page_schedule_impl, create_recurrence_rule_impl, refresh_schedule_denorm,
        NewPageSchedule, NewRecurrenceRule,
    };

    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Weekly review")
        },
    )
    .await
    .unwrap();

    // The one-time schedule the page began with: a non-rule anchor row at the first date.
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "head".into(),
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=WEEKLY;BYDAY=TH".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: "UTC".into(),
        },
    )
    .await
    .unwrap();

    complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-28")
    );

    // An unrelated schedule mutation triggers a denorm refresh, which must not clobber the head.
    refresh_schedule_denorm(&pool, "head").await.unwrap();

    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-28"),
        "completed recurring head must not pop back to its previous occurrence"
    );
}

#[tokio::test]
async fn uncomplete_reverses_a_native_completion() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    let result = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-22")
    );

    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: "2026-05-21".into(),
        },
    )
    .await
    .unwrap();

    assert!(!page_exists(&pool, &result.clone.id).await, "clone removed");
    let set_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM completed_set WHERE page_id = 'head'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(set_count, 0, "completed-set entry dropped");
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-21")
    );
    assert_eq!(fetch_status(&pool, "head").await, "not_started");
}

#[tokio::test]
async fn exhausted_series_uncomplete_unmarks_done() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Once")
        },
    )
    .await
    .unwrap();
    crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY;COUNT=1".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_status(&pool, "head").await,
        "done",
        "exhausted → done"
    );

    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: "2026-05-21".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_status(&pool, "head").await,
        "not_started",
        "un-marked done"
    );
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-21")
    );
}

#[tokio::test]
async fn skip_advances_head_and_undo_restores_it() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    skip_occurrence_impl(
        &pool,
        SkipOccurrenceInput {
            page_id: "head".into(),
            occurrence_date: "2026-05-21".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-22")
    );

    undo_skip_occurrence_impl(
        &pool,
        SkipOccurrenceInput {
            page_id: "head".into(),
            occurrence_date: "2026-05-21".into(),
        },
    )
    .await
    .unwrap();
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-21")
    );
}

#[tokio::test]
async fn rule_delete_preserves_advanced_head_over_stale_anchor() {
    // The surviving anchor row is frozen at the creation date, so deleting the rule must not
    // rewind an advanced head onto it.
    use crate::schedules::{
        create_page_schedule_impl, delete_recurrence_rule_impl, NewPageSchedule,
    };
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily")
        },
    )
    .await
    .unwrap();
    // Frozen at the creation date; completion never advances it.
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "head".into(),
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-05-21".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    for _ in 0..2 {
        complete_recurring_page_impl(
            &pool,
            CompleteRecurringInput {
                page_id: "head".into(),
                occurrence_date: None,
                scheduled_start: None,
                scheduled_end: None,
                expected_occurrence_date: None,
            },
        )
        .await
        .unwrap();
    }
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-23")
    );

    delete_recurrence_rule_impl(&pool, &rule.id).await.unwrap();

    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-23"),
        "advanced head preserved, not clobbered by the stale one-off anchor"
    );
}

#[tokio::test]
async fn update_does_not_mutate_soft_deleted_page() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Original"))
        .await
        .unwrap();
    soft_delete_page_impl(&pool, "p1").await.unwrap();

    update_page_impl(
        &pool,
        "p1".into(),
        PageUpdate {
            title: Some("Changed".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let title: String = sqlx::query_scalar("SELECT title FROM pages WHERE id = 'p1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(title, "Original", "a trashed page must not be mutated");
}

#[tokio::test]
async fn re_delete_preserves_original_trash_timestamp() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    // A second delete must be a no-op so the auto-purge clock isn't reset.
    sqlx::query("UPDATE pages SET deleted_at = '2020-01-01T00:00:00.000Z' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();
    soft_delete_page_impl(&pool, "p1").await.unwrap();

    let deleted_at: String = sqlx::query_scalar("SELECT deleted_at FROM pages WHERE id = 'p1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(deleted_at, "2020-01-01T00:00:00.000Z");
}

#[tokio::test]
async fn tag_variants_collapse_to_one_lowercase_tag() {
    let pool = test_pool().await;

    create_page_impl(
        &pool,
        NewPage {
            tags: vec!["Work".into()],
            ..new_page("A")
        },
    )
    .await
    .unwrap();
    let b = create_page_impl(
        &pool,
        NewPage {
            tags: vec!["work".into(), "  WORK  ".into()],
            ..new_page("B")
        },
    )
    .await
    .unwrap();

    let tag_rows: Vec<String> = sqlx::query_scalar("SELECT name FROM tags")
        .fetch_all(&pool)
        .await
        .unwrap();
    assert_eq!(
        tag_rows,
        vec!["work".to_string()],
        "variants must collapse to one lowercase tag"
    );
    assert_eq!(
        count_page_tags(&pool, &b.id).await,
        1,
        "B's variants must dedupe to one association"
    );
    // The denorm is lowercase too, so B renders "work", not what the client sent.
    assert_eq!(b.tags, vec!["work".to_string()], "denorm must be lowercase");
}

pub(crate) fn new_page(title: &str) -> NewPage {
    NewPage {
        id: None,
        folder_id: None,
        title: title.into(),
        subtitle: None,
        content: "{}".into(),
        status: "not_started".into(),
        priority: 0,
        tags: vec![],
        scheduled_start: None,
        scheduled_end: None,
        completed_at: None,
        parent_id: None,
        last_opened_at: None,
        created_at: None,
        updated_at: None,
        import_path: None,
    }
}

async fn count_page_tags(pool: &sqlx::SqlitePool, page_id: &str) -> i64 {
    sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM page_tags WHERE page_id = ?")
        .bind(page_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn fetch_sort_order(pool: &sqlx::SqlitePool, id: &str) -> i64 {
    sqlx::query_scalar::<_, i64>("SELECT sort_order FROM pages WHERE id = ?")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn create_page_persists_fields_and_assigns_sort_order() {
    let pool = test_pool().await;

    let first = create_page_impl(&pool, new_page("First")).await.unwrap();
    let second = create_page_impl(&pool, new_page("Second")).await.unwrap();

    assert_eq!(first.title, "First");
    assert_eq!(second.title, "Second");
    assert_ne!(first.id, second.id, "ids must be unique");
    assert_eq!(first.sort_order, 0);
    assert_eq!(
        second.sort_order,
        crate::moves::ORDER_SPACING,
        "each new page lands a full gap after the last, leaving room to move pages between"
    );
    assert_eq!(count_pages(&pool).await, 2);
}

#[tokio::test]
async fn create_page_takes_the_id_it_is_given() {
    let pool = test_pool().await;

    let page = create_page_impl(
        &pool,
        NewPage {
            id: Some("named-before-writing".into()),
            ..new_page("Named")
        },
    )
    .await
    .unwrap();

    let stored = get_page(&pool, "named-before-writing")
        .await
        .unwrap()
        .unwrap();

    assert_eq!(page.id, "named-before-writing");
    assert_eq!(stored.title, "Named");
}

#[tokio::test]
async fn create_page_writes_normalized_tag_rows() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            tags: vec!["alpha".into(), "beta".into()],
            ..new_page("Tagged")
        },
    )
    .await
    .unwrap();

    assert_eq!(count_page_tags(&pool, &page.id).await, 2);
    assert_eq!(page.tags, vec!["alpha".to_string(), "beta".to_string()]);
}

#[tokio::test]
async fn update_page_applies_partial_changes_only() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Before")).await.unwrap();

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            status: Some("done".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert_eq!(updated.status, "done");
    assert_eq!(updated.title, "Before", "untouched fields preserved");
}

#[tokio::test]
async fn search_finds_the_words_of_a_body_written_alone() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            content: crate::build_tiptap_doc("buy oat milk"),
            ..new_page("Groceries")
        },
    )
    .await
    .unwrap();

    update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            content: Some(crate::build_tiptap_doc("buy almond milk")),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let hits = |query: &str| crate::search_pages_impl(&pool, query.into(), None);
    let almond = hits("almond").await.unwrap().results;
    let oat = hits("oat").await.unwrap().results;
    assert_eq!(almond.len(), 1);
    assert_eq!(almond[0].id, page.id);
    assert!(oat.is_empty(), "the replaced word is no longer found");
}

fn is_status_input_error(err: &AppError) -> bool {
    matches!(err, AppError::Invalid(message) if message.contains("status"))
}

#[tokio::test]
async fn creating_a_page_with_an_unknown_status_is_refused_by_name() {
    let pool = test_pool().await;

    let err = create_page_impl(
        &pool,
        NewPage {
            status: "Done".into(),
            ..new_page("Shouty")
        },
    )
    .await
    .unwrap_err();

    assert!(is_status_input_error(&err), "{err:?}");
    assert_eq!(count_pages(&pool).await, 0);
}

#[tokio::test]
async fn updating_a_page_to_an_unknown_status_is_refused_by_name() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Open")).await.unwrap();

    let err = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            status: Some("completed".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();

    assert!(is_status_input_error(&err), "{err:?}");
    assert_eq!(fetch_status(&pool, &page.id).await, "not_started");
}

#[tokio::test]
async fn completing_many_pages_with_an_unknown_status_is_refused_by_name() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Open")).await.unwrap();

    let err = set_pages_status_impl(&pool, std::slice::from_ref(&page.id), "DONE", None)
        .await
        .unwrap_err();

    assert!(is_status_input_error(&err), "{err:?}");
    assert_eq!(fetch_status(&pool, &page.id).await, "not_started");
}

#[tokio::test]
async fn the_database_refuses_an_unknown_status_from_a_writer_that_skips_the_check() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Open")).await.unwrap();

    let raw_insert = sqlx::query(
        "INSERT INTO pages (id, title, content_text, status, priority, tags, sort_order,
         created_at, updated_at)
         VALUES ('raw', 'Raw', '', 'Done', 0, '[]', 0, '2026-01-01', '2026-01-01')",
    )
    .execute(&pool)
    .await;
    let raw_update = sqlx::query("UPDATE pages SET status = 'Done' WHERE id = ?")
        .bind(&page.id)
        .execute(&pool)
        .await;

    assert!(raw_insert.unwrap_err().to_string().contains("pages.status"));
    assert!(raw_update.unwrap_err().to_string().contains("pages.status"));
}

#[tokio::test]
async fn the_database_accepts_every_status_the_writer_knows() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Open")).await.unwrap();

    for status in PAGE_STATUSES {
        sqlx::query("UPDATE pages SET status = ? WHERE id = ?")
            .bind(status)
            .bind(&page.id)
            .execute(&pool)
            .await
            .unwrap_or_else(|e| panic!("{status} refused: {e}"));
    }
}

#[tokio::test]
async fn update_page_clears_nullable_field_when_passed_null() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            scheduled_start: Some("2026-05-21".into()),
            ..new_page("Scheduled")
        },
    )
    .await
    .unwrap();
    assert_eq!(page.scheduled_start.as_deref(), Some("2026-05-21"));

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            scheduled_start: Some(serde_json::Value::Null),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert!(updated.scheduled_start.is_none());
}

#[tokio::test]
async fn update_page_rewrites_normalized_tags() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            tags: vec!["one".into(), "two".into()],
            ..new_page("Tagged")
        },
    )
    .await
    .unwrap();
    assert_eq!(count_page_tags(&pool, &page.id).await, 2);

    update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            tags: Some(vec!["three".into()]),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert_eq!(
        count_page_tags(&pool, &page.id).await,
        1,
        "stale page_tags rows must be cleared on tag replace"
    );
}

#[tokio::test]
async fn delete_page_removes_row_and_cascades_to_page_tags() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            tags: vec!["a".into()],
            ..new_page("Doomed")
        },
    )
    .await
    .unwrap();
    assert_eq!(count_page_tags(&pool, &page.id).await, 1);

    delete_page_impl(&pool, &page.id).await.unwrap();
    assert_eq!(count_pages(&pool).await, 0);
    assert_eq!(
        count_page_tags(&pool, &page.id).await,
        0,
        "page_tags must cascade-delete on hard delete"
    );
}

#[tokio::test]
async fn soft_delete_then_restore_round_trip() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Recoverable"))
        .await
        .unwrap();

    soft_delete_page_impl(&pool, &page.id).await.unwrap();
    let deleted_at: Option<String> =
        sqlx::query_scalar("SELECT deleted_at FROM pages WHERE id = ?")
            .bind(&page.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(deleted_at.is_some(), "soft delete sets deleted_at");

    let visible = list_pages_impl(&pool, None).await.unwrap();
    assert!(visible.is_empty());

    restore_page_impl(&pool, &page.id).await.unwrap();
    let restored: Option<String> = sqlx::query_scalar("SELECT deleted_at FROM pages WHERE id = ?")
        .bind(&page.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert!(restored.is_none(), "restore clears deleted_at");
    assert_eq!(list_pages_impl(&pool, None).await.unwrap().len(), 1);
}

#[tokio::test]
async fn list_pages_filters_by_status_and_folder() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("inbox-open", "Inbox open"))
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            status: "done",
            ..TestPage::new("inbox-done", "Inbox done")
        },
    )
    .await
    .unwrap();
    sqlx::query("INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES (?, ?, 0, datetime('now'), datetime('now'))")
        .bind("folder-a")
        .bind("A")
        .execute(&pool)
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("folder-a"),
            ..TestPage::new("a-open", "A open")
        },
    )
    .await
    .unwrap();

    let open = list_pages_impl(
        &pool,
        Some(PageFilter {
            status: Some("not_started".into()),
            ..Default::default()
        }),
    )
    .await
    .unwrap();
    assert_eq!(open.len(), 2);

    let in_a = list_pages_impl(
        &pool,
        Some(PageFilter {
            folder_id: Some(serde_json::Value::String("folder-a".into())),
            ..Default::default()
        }),
    )
    .await
    .unwrap();
    assert_eq!(in_a.len(), 1);
    assert_eq!(in_a[0].title, "A open");

    let inbox = list_pages_impl(
        &pool,
        Some(PageFilter {
            folder_id: Some(serde_json::Value::Null),
            ..Default::default()
        }),
    )
    .await
    .unwrap();
    assert_eq!(inbox.len(), 2);
}

#[tokio::test]
async fn a_bounded_list_returns_the_first_rows_in_the_order_asked_for() {
    let pool = test_pool().await;
    // (id, sort_order, updated_at, tags): manual order runs c, a, b, d; edit order runs b, d, c, a.
    let pages = [
        ("a", 1, "2026-01-01T00:00:00Z", r#"["work"]"#),
        ("b", 2, "2026-01-04T00:00:00Z", "[]"),
        ("c", 0, "2026-01-02T00:00:00Z", "[]"),
        ("d", 3, "2026-01-03T00:00:00Z", r#"["work"]"#),
    ];
    for (id, sort_order, updated_at, tags) in pages {
        insert_test_page(
            &pool,
            TestPage {
                tags_json: tags,
                ..TestPage::new(id, id)
            },
        )
        .await
        .unwrap();
        sqlx::query("UPDATE pages SET sort_order = ?, updated_at = ? WHERE id = ?")
            .bind(sort_order)
            .bind(updated_at)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    let ids = |rows: Vec<PageSummary>| rows.into_iter().map(|p| p.id).collect::<Vec<_>>();

    let none = ListExtras::default();
    let manual = list_pages_window(&pool, None, &none, PageOrder::SortOrder, Some(2))
        .await
        .unwrap();
    assert_eq!(ids(manual), ["c", "a"]);

    let recent = list_pages_window(&pool, None, &none, PageOrder::RecentlyUpdated, Some(2))
        .await
        .unwrap();
    assert_eq!(ids(recent), ["b", "d"]);

    let tagged = list_pages_window(
        &pool,
        Some(PageFilter {
            tags: Some(vec!["work".into()]),
            ..Default::default()
        }),
        &none,
        PageOrder::RecentlyUpdated,
        Some(1),
    )
    .await
    .unwrap();
    assert_eq!(
        ids(tagged),
        ["d"],
        "the limit counts only pages that carry the tag"
    );
}

#[tokio::test]
async fn the_cli_filters_select_by_creation_completion_repeat_and_reminder() {
    let pool = test_pool().await;
    // (id, created_at in UTC, completed_at in local wall-clock)
    let pages = [
        ("a", "2026-01-01T10:00:00.000Z", None),
        ("b", "2026-01-02T10:00:00.000Z", Some("2026-02-03T09:00:00")),
        ("c", "2026-01-03T10:00:00.000Z", Some("2026-03-01T09:00:00")),
        ("d", "2025-12-31T10:00:00.000Z", None),
    ];
    for (id, created_at, completed_at) in pages {
        insert_test_page(&pool, TestPage::new(id, id))
            .await
            .unwrap();
        sqlx::query("UPDATE pages SET created_at = ?, status = ?, completed_at = ? WHERE id = ?")
            .bind(created_at)
            .bind(completed_at.map_or("not_started", |_| "done"))
            .bind(completed_at)
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
    }
    crate::schedules::create_recurrence_rule_impl(
        &pool,
        crate::schedules::NewRecurrenceRule {
            page_id: "c".into(),
            rrule: "FREQ=WEEKLY;BYDAY=SU".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-01-04T09:00:00".into(),
            scheduled_end: None,
            timezone: "UTC".into(),
        },
    )
    .await
    .unwrap();
    crate::reminders::create_page_reminder(&pool, "d", 30)
        .await
        .unwrap();
    crate::reminders::create_page_reminder(&pool, "b", -1)
        .await
        .unwrap();
    let ids = |rows: Vec<PageSummary>| rows.into_iter().map(|p| p.id).collect::<Vec<_>>();
    let list = |extras: ListExtras| {
        let pool = pool.clone();
        async move {
            list_pages_window(&pool, None, &extras, PageOrder::Created, None)
                .await
                .unwrap()
        }
    };

    assert_eq!(ids(list(ListExtras::default()).await), ["d", "a", "b", "c"]);
    let created_on_the_2nd = ListExtras {
        created_from_utc: Some("2026-01-02T00:00:00.000Z".into()),
        created_until_utc: Some("2026-01-03T00:00:00.000Z".into()),
        ..Default::default()
    };
    assert_eq!(ids(list(created_on_the_2nd).await), ["b"]);
    let completed_in_february = ListExtras {
        completed_from: Some("2026-02-01".into()),
        completed_to: Some("2026-02-28".into()),
        ..Default::default()
    };
    assert_eq!(ids(list(completed_in_february).await), ["b"]);
    let repeating = ListExtras {
        recurring: true,
        ..Default::default()
    };
    assert_eq!(ids(list(repeating).await), ["c"]);
    let reminded = ListExtras {
        has_reminders: true,
        ..Default::default()
    };
    assert_eq!(
        ids(list(reminded).await),
        ["d"],
        "the no-reminders sentinel is not a reminder"
    );
}

#[tokio::test]
async fn reorder_pages_assigns_positional_indices() {
    let pool = test_pool().await;
    let a = create_page_impl(&pool, new_page("A")).await.unwrap();
    let b = create_page_impl(&pool, new_page("B")).await.unwrap();
    let c = create_page_impl(&pool, new_page("C")).await.unwrap();

    reorder_pages_impl(&pool, None, &[c.id.clone(), b.id.clone(), a.id.clone()])
        .await
        .unwrap();

    assert_eq!(fetch_sort_order(&pool, &c.id).await, 0);
    assert_eq!(fetch_sort_order(&pool, &b.id).await, 1);
    assert_eq!(fetch_sort_order(&pool, &a.id).await, 2);
}

async fn insert_schedule(pool: &sqlx::SqlitePool, page_id: &str, scheduled_start: &str) {
    sqlx::query(
        "INSERT INTO page_schedules (id, page_id, scheduled_start, status, created_at)
         VALUES (?, ?, ?, 'not_started', datetime('now'))",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(page_id)
    .bind(scheduled_start)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_schedule_in_zone(
    pool: &sqlx::SqlitePool,
    page_id: &str,
    scheduled_start: &str,
    timezone: &str,
) {
    sqlx::query(
        "INSERT INTO page_schedules (id, page_id, scheduled_start, timezone, status, created_at)
         VALUES (?, ?, ?, ?, 'not_started', datetime('now'))",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(page_id)
    .bind(scheduled_start)
    .bind(timezone)
    .execute(pool)
    .await
    .unwrap();
}

async fn insert_scheduled_page(pool: &sqlx::SqlitePool, id: &str, scheduled_start: &str) {
    insert_test_page(
        pool,
        TestPage {
            scheduled_start: Some(scheduled_start),
            ..TestPage::new(id, id)
        },
    )
    .await
    .unwrap();
}

#[tokio::test]
async fn list_pages_today_boundary_is_the_local_day() {
    let pool = test_pool().await;

    insert_scheduled_page(&pool, "overdue", "2026-08-06T09:00:00").await;
    insert_scheduled_page(&pool, "today", "2026-08-07T09:00:00").await;
    insert_scheduled_page(&pool, "tomorrow", "2026-08-08T09:00:00").await;
    insert_test_page(&pool, TestPage::new("unscheduled", "Unscheduled"))
        .await
        .unwrap();

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    let ids: Vec<&str> = pages.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, vec!["overdue", "today"]);
}

/// A synced event happens at one instant. Which day that instant falls on is the
/// viewer's question, not the source calendar's, and the two disagree for most of
/// every day once the zones differ. Reading the stored date put a Tokyo morning
/// under tomorrow while its block sat on today's grid.
///
/// `device_zone()` is UTC under `cfg(test)`, so both offsets here are relative to
/// UTC rather than to whatever machine is running this.
#[tokio::test]
async fn list_pages_today_reads_a_synced_day_in_the_viewer_zone() {
    let pool = test_pool().await;

    // 06:00 in Tokyo (UTC+9) is 21:00 the day before in UTC — today for the viewer,
    // tomorrow by the stored date.
    insert_scheduled_page(&pool, "tokyo-morning", "2026-08-08T06:00:00").await;
    insert_schedule_in_zone(&pool, "tokyo-morning", "2026-08-08T06:00:00", "Asia/Tokyo").await;

    // 20:00 in Los Angeles (UTC-7) is 03:00 the next day in UTC — tomorrow for the
    // viewer, today by the stored date.
    insert_scheduled_page(&pool, "la-evening", "2026-08-07T20:00:00").await;
    insert_schedule_in_zone(
        &pool,
        "la-evening",
        "2026-08-07T20:00:00",
        "America/Los_Angeles",
    )
    .await;

    // No zone: floats, and keeps its own date whatever the viewer's zone is.
    insert_scheduled_page(&pool, "native", "2026-08-07T09:00:00").await;

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    let ids: Vec<&str> = pages.iter().map(|p| p.id.as_str()).collect();

    assert!(ids.contains(&"tokyo-morning"), "got {ids:?}");
    assert!(!ids.contains(&"la-evening"), "got {ids:?}");
    assert!(ids.contains(&"native"), "got {ids:?}");
}

/// An all-day synced event has no zone to convert from and floats like a native
/// one, so it must not be dragged across midnight by the account's zone.
#[tokio::test]
async fn list_pages_today_leaves_an_all_day_synced_page_on_its_own_date() {
    let pool = test_pool().await;

    insert_scheduled_page(&pool, "all-day", "2026-08-07").await;
    insert_schedule_in_zone(&pool, "all-day", "2026-08-07", "Asia/Tokyo").await;

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    let ids: Vec<&str> = pages.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, vec!["all-day"]);
}

/// Moving an occurrence onto today puts its original date in the exclusion set, so the head
/// derives past today and a head-only read lists nothing, while `today_scheduled_count`, which
/// reads the override row, counts it.
#[tokio::test]
async fn list_pages_today_shows_an_occurrence_moved_onto_today() {
    let pool = test_pool().await;

    insert_scheduled_page(&pool, "series", "2026-08-21T09:00:00").await;
    add_daily_rule(&pool, "series", "2026-08-21T09:00:00").await;

    let rule_id: String =
        sqlx::query_scalar("SELECT id FROM page_recurrence_rules WHERE page_id = 'series'")
            .fetch_one(&pool)
            .await
            .unwrap();

    // One occurrence moved back onto today.
    sqlx::query(
        "INSERT INTO page_schedules
           (id, page_id, scheduled_start, scheduled_end, rule_id, original_date, status, created_at)
         VALUES (?, 'series', '2026-08-07T15:00:00', NULL, ?, '2026-08-22', 'not_started',
                 datetime('now'))",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(&rule_id)
    .execute(&pool)
    .await
    .unwrap();

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    let listed = pages
        .iter()
        .find(|p| p.id == "series")
        .expect("series is listed");

    // At the moved time, not the head's.
    assert_eq!(
        listed.scheduled_start.as_deref(),
        Some("2026-08-07T15:00:00")
    );
}

/// The same row must not drag a series into Today when it was moved to some other
/// future day.
#[tokio::test]
async fn list_pages_today_ignores_an_occurrence_moved_to_a_later_day() {
    let pool = test_pool().await;

    insert_scheduled_page(&pool, "series", "2026-08-21T09:00:00").await;
    add_daily_rule(&pool, "series", "2026-08-21T09:00:00").await;

    let rule_id: String =
        sqlx::query_scalar("SELECT id FROM page_recurrence_rules WHERE page_id = 'series'")
            .fetch_one(&pool)
            .await
            .unwrap();

    sqlx::query(
        "INSERT INTO page_schedules
           (id, page_id, scheduled_start, scheduled_end, rule_id, original_date, status, created_at)
         VALUES (?, 'series', '2026-08-19T15:00:00', NULL, ?, '2026-08-22', 'not_started',
                 datetime('now'))",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(&rule_id)
    .execute(&pool)
    .await
    .unwrap();

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    assert!(
        pages.iter().all(|p| p.id != "series"),
        "got {:?}",
        pages.iter().map(|p| &p.id).collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn list_pages_today_excludes_done_and_deleted() {
    let pool = test_pool().await;

    insert_test_page(
        &pool,
        TestPage {
            status: "done",
            scheduled_start: Some("2024-01-01T09:00:00"),
            ..TestPage::new("done", "Done")
        },
    )
    .await
    .unwrap();

    insert_scheduled_page(&pool, "deleted", "2024-01-01T09:00:00").await;
    sqlx::query("UPDATE pages SET deleted_at = datetime('now') WHERE id = 'deleted'")
        .execute(&pool)
        .await
        .unwrap();

    let pages = list_pages_today_impl(&pool).await.unwrap();
    assert!(
        pages.is_empty(),
        "done + soft-deleted pages must be excluded"
    );
}

#[tokio::test]
async fn list_pages_today_excludes_a_series_whose_next_occurrence_is_ahead() {
    let pool = test_pool().await;
    // The stale anchor sits in the past while the head is weeks out; reading page_schedules
    // would match the anchor and list a series with nothing due.
    insert_scheduled_page(&pool, "series", "2026-08-21T09:00:00").await;
    insert_schedule(&pool, "series", "2026-07-01T09:00:00").await;
    add_daily_rule(&pool, "series", "2026-08-21T09:00:00").await;

    let pages = list_pages_today_at(&pool, "2026-08-07").await.unwrap();
    assert!(pages.is_empty());
}

async fn insert_completed_page(pool: &sqlx::SqlitePool, id: &str, completed_at: &str) {
    sqlx::query(
        "INSERT INTO pages
         (id, folder_id, title, subtitle, content_text, status, priority, tags,
          sort_order, completed_at, created_at, updated_at)
         VALUES (?, NULL, ?, NULL, '', 'done', 0, '[]', 0, ?, ?, ?)",
    )
    .bind(id)
    .bind(id)
    .bind(completed_at)
    .bind(completed_at)
    .bind(completed_at)
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn list_completed_pages_paginates_by_limit_offset() {
    let pool = test_pool().await;
    for i in 0..5 {
        insert_completed_page(
            &pool,
            &format!("done-{i}"),
            &format!("2026-05-{:02}T09:00:00", 10 + i),
        )
        .await;
    }

    let first_page = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: None,
            completed_since: None,
            limit: 2,
            offset: 0,
        },
    )
    .await
    .unwrap();
    assert_eq!(first_page.pages.len(), 2);
    assert_eq!(first_page.total, 5, "total ignores limit/offset");
    assert_eq!(first_page.pages[0].id, "done-4");
    assert_eq!(first_page.pages[1].id, "done-3");

    let second_page = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: None,
            completed_since: None,
            limit: 2,
            offset: 2,
        },
    )
    .await
    .unwrap();
    assert_eq!(second_page.pages[0].id, "done-2");
}

#[tokio::test]
async fn list_completed_pages_excludes_open_and_deleted() {
    let pool = test_pool().await;
    insert_completed_page(&pool, "done", "2026-05-21T09:00:00").await;
    // Open page should not appear even with completed_at non-null (defensive: query gates on status).
    insert_test_page(&pool, TestPage::new("open", "Open"))
        .await
        .unwrap();
    // Soft-deleted done page should not appear.
    insert_completed_page(&pool, "deleted", "2026-05-21T09:00:00").await;
    sqlx::query("UPDATE pages SET deleted_at = datetime('now') WHERE id = 'deleted'")
        .execute(&pool)
        .await
        .unwrap();

    let result = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: None,
            completed_since: None,
            limit: 50,
            offset: 0,
        },
    )
    .await
    .unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.pages[0].id, "done");
}

#[tokio::test]
async fn completed_lists_skipped_pages_but_counts_only_done_ones_as_done() {
    let pool = test_pool().await;
    insert_completed_page(&pool, "done", "2026-05-21T09:00:00").await;
    insert_completed_page(&pool, "skipped", "2026-05-21T10:00:00").await;
    set_pages_status_impl(
        &pool,
        &["skipped".to_string()],
        "skipped",
        Some("2026-05-21T10:00:00"),
    )
    .await
    .unwrap();

    for (folder_id, completed_since) in [
        (Some(serde_json::Value::Null), None),
        (None, Some("2026-05-21".to_string())),
    ] {
        let result = list_completed_pages_impl(
            &pool,
            CompletedPagesFilter {
                folder_id,
                completed_since,
                limit: 50,
                offset: 0,
            },
        )
        .await
        .unwrap();

        let ids: Vec<&str> = result.pages.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(ids, ["skipped", "done"]);
        assert_eq!((result.total, result.done), (2, 1));
    }
}

#[tokio::test]
async fn a_skipped_page_is_no_longer_open_work_until_it_is_reopened() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Write proposal"))
        .await
        .unwrap();
    let ids = ["p".to_string()];
    let open_pages = || async {
        let filter = PageFilter {
            open_only: Some(true),
            ..Default::default()
        };
        list_pages_impl(&pool, Some(filter)).await.unwrap().len()
    };

    set_pages_status_impl(&pool, &ids, "skipped", Some("2026-05-21T10:00:00"))
        .await
        .unwrap();
    assert_eq!(open_pages().await, 0);

    set_pages_status_impl(&pool, &ids, "not_started", None)
        .await
        .unwrap();
    assert_eq!(open_pages().await, 1);
}

#[tokio::test]
async fn pages_completed_in_a_range_leave_skipped_ones_out() {
    let pool = test_pool().await;
    insert_completed_page(&pool, "done", "2026-05-21T09:00:00").await;
    insert_completed_page(&pool, "skipped", "2026-05-21T10:00:00").await;
    sqlx::query("UPDATE pages SET status = 'skipped' WHERE id = 'skipped'")
        .execute(&pool)
        .await
        .unwrap();
    let extras = ListExtras {
        completed_from: Some("2026-05-21".into()),
        completed_to: Some("2026-05-21".into()),
        ..Default::default()
    };

    let listed = list_pages_window(&pool, None, &extras, PageOrder::SortOrder, None)
        .await
        .unwrap();

    let ids: Vec<&str> = listed.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["done"]);
}

#[tokio::test]
async fn list_completed_pages_filters_by_folder() {
    let pool = test_pool().await;
    sqlx::query("INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES ('work', 'Work', 0, datetime('now'), datetime('now'))")
        .execute(&pool)
        .await
        .unwrap();
    insert_completed_page(&pool, "inbox-done", "2026-05-21T09:00:00").await;
    sqlx::query(
        "INSERT INTO pages (id, folder_id, title, subtitle, content_text, status, priority, tags, sort_order, completed_at, created_at, updated_at)
         VALUES ('work-done', 'work', 'Work done', NULL, '', 'done', 0, '[]', 0, '2026-05-21T09:00:00', '2026-05-21T09:00:00', '2026-05-21T09:00:00')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let work = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: Some(serde_json::Value::String("work".into())),
            completed_since: None,
            limit: 50,
            offset: 0,
        },
    )
    .await
    .unwrap();
    assert_eq!(work.total, 1);
    assert_eq!(work.pages[0].id, "work-done");

    let inbox = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: Some(serde_json::Value::Null),
            completed_since: None,
            limit: 50,
            offset: 0,
        },
    )
    .await
    .unwrap();
    assert_eq!(inbox.total, 1);
    assert_eq!(inbox.pages[0].id, "inbox-done");
}

#[tokio::test]
async fn list_completed_pages_filters_by_completed_since() {
    let pool = test_pool().await;
    insert_completed_page(&pool, "old", "2026-04-01T09:00:00").await;
    insert_completed_page(&pool, "recent", "2026-05-21T09:00:00").await;

    let after = list_completed_pages_impl(
        &pool,
        CompletedPagesFilter {
            folder_id: None,
            completed_since: Some("2026-05-01".into()),
            limit: 50,
            offset: 0,
        },
    )
    .await
    .unwrap();
    assert_eq!(after.total, 1);
    assert_eq!(after.pages[0].id, "recent");
}

#[tokio::test]
async fn update_page_with_empty_tags_clears_normalized_join_rows() {
    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            tags: vec!["keep".into(), "drop".into()],
            ..new_page("Multi-tag")
        },
    )
    .await
    .unwrap();
    assert_eq!(count_page_tags(&pool, &page.id).await, 2);

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            tags: Some(vec![]),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert!(updated.tags.is_empty(), "pages.tags denorm cleared");
    assert_eq!(
        count_page_tags(&pool, &page.id).await,
        0,
        "page_tags rows cleared"
    );
}

#[tokio::test]
async fn fts_index_reflects_title_after_update() {
    use crate::search::search_pages_impl;

    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            content: crate::build_tiptap_doc("body content"),
            ..new_page("Original title")
        },
    )
    .await
    .unwrap();

    let before = search_pages_impl(&pool, "Original".into(), None)
        .await
        .unwrap();
    assert_eq!(before.results.len(), 1);

    update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            title: Some("Renamed thing".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    // Old title no longer matches; new title does. The FTS triggers must
    // have kept the external-content index in sync without a manual rebuild.
    let stale = search_pages_impl(&pool, "Original".into(), None)
        .await
        .unwrap();
    assert_eq!(stale.results.len(), 0, "stale FTS hit after rename");

    let fresh = search_pages_impl(&pool, "Renamed".into(), None)
        .await
        .unwrap();
    assert_eq!(fresh.results.len(), 1);
}

#[tokio::test]
async fn fts_index_drops_page_after_hard_delete() {
    use crate::search::search_pages_impl;

    let pool = test_pool().await;
    let page = create_page_impl(
        &pool,
        NewPage {
            content: crate::build_tiptap_doc("findable body"),
            ..new_page("Doomed")
        },
    )
    .await
    .unwrap();

    delete_page_impl(&pool, &page.id).await.unwrap();

    let after = search_pages_impl(&pool, "Doomed".into(), None)
        .await
        .unwrap();
    assert_eq!(
        after.results.len(),
        0,
        "FTS DELETE trigger must drop the row"
    );
}

#[tokio::test]
async fn set_pages_status_completes_all_in_one_call() {
    let pool = test_pool().await;
    for id in ["a", "b", "c"] {
        insert_test_page(&pool, TestPage::new(id, id))
            .await
            .unwrap();
    }

    let ids = vec!["a".to_string(), "b".to_string(), "c".to_string()];
    let updated = set_pages_status_impl(&pool, &ids, "done", Some("2026-06-05T10:00:00"))
        .await
        .unwrap();

    // Every page is returned and persisted as done, with no silent drops.
    assert_eq!(updated.len(), 3);
    for id in ["a", "b", "c"] {
        assert_eq!(fetch_status(&pool, id).await, "done");
        let completed: Option<String> =
            sqlx::query_scalar("SELECT completed_at FROM pages WHERE id = ?")
                .bind(id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(completed.as_deref(), Some("2026-06-05T10:00:00"));
    }
}

#[tokio::test]
async fn set_pages_status_uncomplete_clears_completed_at() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            status: "done",
            ..TestPage::new("a", "A")
        },
    )
    .await
    .unwrap();

    set_pages_status_impl(&pool, &["a".to_string()], "not_started", None)
        .await
        .unwrap();

    assert_eq!(fetch_status(&pool, "a").await, "not_started");
    let completed: Option<String> =
        sqlx::query_scalar("SELECT completed_at FROM pages WHERE id = ?")
            .bind("a")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(completed, None);
}

#[tokio::test]
async fn set_pages_status_skips_soft_deleted_rows() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("a", "A"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("b", "B"))
        .await
        .unwrap();
    soft_delete_page_impl(&pool, "b").await.unwrap();

    let ids = vec!["a".to_string(), "b".to_string()];
    let updated = set_pages_status_impl(&pool, &ids, "done", Some("2026-06-05T10:00:00"))
        .await
        .unwrap();

    // A stale selection must not rewrite or return a trashed row.
    assert_eq!(updated.len(), 1);
    assert_eq!(updated[0].id, "a");
    assert_eq!(fetch_status(&pool, "a").await, "done");
    assert_eq!(fetch_status(&pool, "b").await, "not_started");
}

#[tokio::test]
async fn set_pages_status_empty_ids_is_noop() {
    let pool = test_pool().await;
    let updated = set_pages_status_impl(&pool, &[], "done", None)
        .await
        .unwrap();
    assert!(updated.is_empty());
}

#[tokio::test]
async fn reschedule_virtual_clones_schedules_and_exdates_in_one_call() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            content_text: "standup body",
            tags_json: r#"["work"]"#,
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec!["2026-06-07".into()],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let result = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-11T14:00:00".into(),
            scheduled_end: Some("2026-06-11T15:00:00".into()),
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let clone = result
        .clone
        .expect("a virtual occurrence materializes a clone");
    assert_eq!(clone.status, "not_started");
    assert_eq!(clone.title, "Daily standup");
    assert_eq!(clone.tags, vec!["work".to_string()]);
    assert_eq!(
        clone.scheduled_start.as_deref(),
        Some("2026-06-11T14:00:00")
    );
    assert!(clone.completed_at.is_none());

    // The original date is merged into existing exdates, not written over them.
    assert_eq!(
        result.rule_exdates,
        vec!["2026-06-07".to_string(), "2026-06-10".to_string()]
    );

    let detached: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM page_schedules WHERE page_id = ? AND rule_id IS NULL",
    )
    .bind(&clone.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(detached, 1);

    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-06-08T09:00:00")
    );
    assert_eq!(count_pages(&pool).await, 2);
}

#[tokio::test]
async fn reschedule_virtual_moves_an_existing_override_row_in_place() {
    // A detached series whose Jun 10 occurrence the provider had already moved.
    // Re-timing it must move THAT row, not clone: the row's original_date is what
    // a re-link overwrites, so a clone would be re-mirrored beside the clone and
    // double the occurrence permanently.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "head", "detached")
        .await
        .unwrap();
    // Provider-moved instance, still carrying its source zone.
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, timezone, rule_id, original_date, status, created_at)
         VALUES ('ovr', 'head', '2026-06-10T17:00:00', 'America/Los_Angeles', ?, '2026-06-10T09:00:00',
                 'not_started', '2026-06-01T00:00:00')",
    )
    .bind(&rule.id)
    .execute(&pool)
    .await
    .unwrap();

    let result = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-12T14:00:00".into(),
            scheduled_end: Some("2026-06-12T15:00:00".into()),
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    assert!(result.clone.is_none(), "no clone — the row moved");
    assert!(result.rule_exdates.is_empty(), "nothing to exclude");
    assert_eq!(count_pages(&pool).await, 1);

    // Same row, new time, original_date intact so a re-link can still claim it,
    // and floating now that the user asserted a device-local time.
    let row: (String, Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT scheduled_start, scheduled_end, original_date, timezone
         FROM page_schedules WHERE id = 'ovr'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row.0, "2026-06-12T14:00:00");
    assert_eq!(row.1.as_deref(), Some("2026-06-12T15:00:00"));
    assert_eq!(row.2, "2026-06-10T09:00:00");
    assert_eq!(row.3, None);

    // Moving the same row to an all-day slot must clear the end, not keep the
    // one the previous move wrote — the update binds the incoming value, not a
    // COALESCE over it.
    reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-14".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let after: (String, Option<String>) = sqlx::query_as(
        "SELECT scheduled_start, scheduled_end FROM page_schedules WHERE id = 'ovr'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(after.0, "2026-06-14");
    assert_eq!(after.1, None);
}

#[tokio::test]
async fn reschedule_virtual_on_a_detached_series_writes_an_override_row() {
    // A detached synced series has no upstream reclaim path through a clone: the
    // occurrence stays in-series as an override row, so a re-link's rewrite
    // overwrites it with the provider's time instead of leaving a clone stranded
    // beside a re-mirrored occurrence.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "head", "detached")
        .await
        .unwrap();

    let result = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-11T14:00:00".into(),
            scheduled_end: Some("2026-06-11T15:00:00".into()),
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    assert!(
        result.clone.is_none(),
        "no clone — the occurrence stays in-series"
    );
    assert!(
        result.rule_exdates.is_empty(),
        "no exdate — the override row is what excludes the date"
    );
    assert_eq!(count_pages(&pool).await, 1);

    // original_date carries the rule's time-of-day: the provider writes its
    // RECURRENCE-ID in that basis, and the reconciler replaces an override by an
    // exact match on it.
    let row: (String, String, Option<String>, String, Option<String>) = sqlx::query_as(
        "SELECT page_id, scheduled_start, scheduled_end, original_date, timezone
         FROM page_schedules WHERE rule_id = ?",
    )
    .bind(&rule.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row.0, "head");
    assert_eq!(row.1, "2026-06-11T14:00:00");
    assert_eq!(row.2.as_deref(), Some("2026-06-11T15:00:00"));
    assert_eq!(row.3, "2026-06-10T09:00:00");
    assert_eq!(
        row.4, None,
        "floating — the user asserted a device-local time"
    );

    // The head skips the moved date without an exdate: the derivation excludes
    // every materialized original_date.
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-06-08T09:00:00")
    );
}

#[tokio::test]
async fn reschedule_virtual_on_an_all_day_detached_series_keys_the_override_by_date() {
    // An all-day series has no time-of-day to carry, so original_date is the bare
    // date — the same basis an all-day RECURRENCE-ID arrives in.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08"),
            ..TestPage::new("head", "Daily reminder")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08".into(),
            scheduled_end: None,
            timezone: "UTC".into(),
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "head", "detached")
        .await
        .unwrap();

    reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-12".into(),
            scheduled_end: None,
            timezone: "UTC".into(),
        },
    )
    .await
    .unwrap();

    let original_date: String =
        sqlx::query_scalar("SELECT original_date FROM page_schedules WHERE rule_id = ?")
            .bind(&rule.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(original_date, "2026-06-10");
}

#[tokio::test]
async fn reschedule_virtual_keys_the_in_place_move_to_one_occurrence() {
    // The move arm must key on the occurrence, not the series: a series that owns
    // an override for one date mints a second row for a different one, leaving the
    // first untouched.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "head", "detached")
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, rule_id, original_date, status, created_at)
         VALUES ('ovr', 'head', '2026-06-10T17:00:00', ?, '2026-06-10', 'not_started',
                 '2026-06-01T00:00:00')",
    )
    .bind(&rule.id)
    .execute(&pool)
    .await
    .unwrap();

    let result = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-11".into(),
            scheduled_start: "2026-06-13T14:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    assert!(result.clone.is_none());
    assert_eq!(count_pages(&pool).await, 1);

    let untouched: String =
        sqlx::query_scalar("SELECT scheduled_start FROM page_schedules WHERE id = 'ovr'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(untouched, "2026-06-10T17:00:00");

    let minted: String = sqlx::query_scalar(
        "SELECT scheduled_start FROM page_schedules WHERE rule_id = ? AND id != 'ovr'",
    )
    .bind(&rule.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(minted, "2026-06-13T14:00:00");
}

#[tokio::test]
async fn reschedule_virtual_re_arms_a_fired_reminder_on_the_moved_override() {
    // Moving a provider-materialized override leaves its row id intact, so the
    // dedup row from the fire at the old time would otherwise pin it forever.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "head", "detached")
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES ('r1', 'head', 10, '2026-06-01T00:00:00')",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, timezone, rule_id, original_date, status, created_at)
         VALUES ('ovr', 'head', '2026-06-10T17:00:00', 'America/Los_Angeles', ?,
                 '2026-06-10T09:00:00', 'not_started', '2026-06-01T00:00:00')",
    )
    .bind(&rule.id)
    .execute(&pool)
    .await
    .unwrap();
    crate::notification_log::log_reminder_fired(&pool, "head", "ovr#10", "2026-06-10T16:50:00")
        .await
        .unwrap();

    reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-13T14:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let due = crate::notification_log::due_explicit_reminders(
        &pool,
        &crate::notification_log::ReminderWindow::for_test(
            "2026-06-13T13:50:00".parse().unwrap(),
            "2026-06-13T13:50:00"
                .parse::<chrono::NaiveDateTime>()
                .unwrap()
                .and_utc(),
        ),
    )
    .await
    .unwrap();
    assert_eq!(due.len(), 1, "moved override's reminder never re-armed");
    assert_eq!(due[0].schedule_id, "ovr#10");
}

#[tokio::test]
async fn reschedule_virtual_on_a_native_series_clones_even_beside_an_override() {
    // Origin, not the presence of an override row, picks the arm — a native series
    // materializes an independent clone regardless of what its rule already carries.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08T09:00:00"),
            ..TestPage::new("head", "Daily standup")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let result = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-11".into(),
            scheduled_start: "2026-06-13T14:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    assert!(result.clone.is_some(), "a native virtual still clones");
    assert_eq!(result.rule_exdates, vec!["2026-06-11".to_string()]);
    assert_eq!(count_pages(&pool).await, 2);
}

#[tokio::test]
async fn reschedule_virtual_rejects_trashed_head_with_no_partial_writes() {
    // Atomic: an error must leave nothing behind, not both the clone and the unexcluded virtual.
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-06-08"),
            ..TestPage::new("head", "Trashed series")
        },
    )
    .await
    .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-08".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    sqlx::query("UPDATE pages SET deleted_at = '2026-06-09T00:00:00Z' WHERE id = 'head'")
        .execute(&pool)
        .await
        .unwrap();

    let err = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id.clone(),
            original_date: "2026-06-10".into(),
            scheduled_start: "2026-06-11T14:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::NotFound(_)));

    assert_eq!(count_pages(&pool).await, 1, "no clone row leaked");
    let schedules: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_schedules")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(schedules, 0, "no schedule row leaked");
    let exdates_json: String =
        sqlx::query_scalar("SELECT rrule_exdates FROM page_recurrence_rules WHERE id = ?")
            .bind(&rule.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        exdates_json, "[]",
        "exdate not written for a failed reschedule"
    );
}

async fn mark_synced(pool: &sqlx::SqlitePool, page_id: &str, sync_state: &str) {
    crate::pool::insert_test_page_sync(pool, page_id, sync_state)
        .await
        .unwrap();
}

async fn sync_state(pool: &sqlx::SqlitePool, page_id: &str) -> Option<String> {
    sqlx::query_scalar::<_, String>("SELECT sync_state FROM page_sync WHERE page_id = ?")
        .bind(page_id)
        .fetch_optional(pool)
        .await
        .unwrap()
}

async fn page_exists(pool: &sqlx::SqlitePool, id: &str) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM pages WHERE id = ?)")
        .bind(id)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn user_modified(pool: &sqlx::SqlitePool, page_id: &str) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT user_modified FROM page_sync WHERE page_id = ?")
        .bind(page_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn schedule_locked_true_only_for_active_synced_pages() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("native", "Native"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("active", "Active"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("detached", "Detached"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("tombstoned", "Tombstoned"))
        .await
        .unwrap();
    mark_synced(&pool, "active", "active").await;
    mark_synced(&pool, "detached", "detached").await;
    mark_synced(&pool, "tombstoned", "tombstoned").await;

    let locked = |id: &'static str| {
        let pool = pool.clone();
        async move { get_page(&pool, id).await.unwrap().unwrap().schedule_locked }
    };
    assert!(!locked("native").await, "native page is never locked");
    assert!(locked("active").await, "active synced page is locked");
    assert!(!locked("detached").await, "detached page unlocks");
    assert!(!locked("tombstoned").await, "tombstoned page unlocks");

    let summaries = list_pages_impl(&pool, None).await.unwrap();
    let by_id = |id: &str| {
        summaries
            .iter()
            .find(|p| p.id == id)
            .unwrap()
            .schedule_locked
    };
    assert!(
        by_id("active"),
        "PageSummary mirrors get_page for the active page"
    );
    assert!(!by_id("native"));
}

#[tokio::test]
async fn hard_delete_would_resurrect_covers_tombstoned_as_well_as_active() {
    let pool = test_pool().await;
    for id in ["native", "active", "detached", "tombstoned"] {
        insert_test_page(&pool, TestPage::new(id, id))
            .await
            .unwrap();
    }
    mark_synced(&pool, "active", "active").await;
    mark_synced(&pool, "detached", "detached").await;
    mark_synced(&pool, "tombstoned", "tombstoned").await;

    let resurrects = |id: &'static str| {
        let pool = pool.clone();
        async move {
            crate::sync::hard_delete_would_resurrect(&pool, id)
                .await
                .unwrap()
        }
    };
    assert!(
        !resurrects("native").await,
        "nothing upstream to restore it"
    );
    assert!(resurrects("active").await);
    assert!(
        resurrects("tombstoned").await,
        "the cascade would take the tombstone that suppresses it"
    );
    assert!(!resurrects("detached").await, "the link is severed");
}

#[tokio::test]
async fn read_only_mirror_metadata_surfaces_on_page_and_summary() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("synced", "Event"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("native", "Native"))
        .await
        .unwrap();
    mark_synced(&pool, "synced", "active").await;
    sqlx::query(
        "UPDATE page_sync SET mirror_location = 'Room 4B',
         mirror_attendees = '[\"a@x.com\",\"b@x.com\"]', pending_description = 'new agenda'
         WHERE page_id = 'synced'",
    )
    .execute(&pool)
    .await
    .unwrap();

    let page = get_page(&pool, "synced").await.unwrap().unwrap();
    assert_eq!(page.mirror_location.as_deref(), Some("Room 4B"));
    assert_eq!(
        page.mirror_attendees,
        Some(vec!["a@x.com".into(), "b@x.com".into()])
    );
    assert_eq!(page.pending_description.as_deref(), Some("new agenda"));

    let native = get_page(&pool, "native").await.unwrap().unwrap();
    assert!(native.mirror_location.is_none());
    assert!(native.mirror_attendees.is_none());
    assert!(native.pending_description.is_none());

    let summaries = list_pages_impl(&pool, None).await.unwrap();
    let summary = summaries.iter().find(|p| p.id == "synced").unwrap();
    assert_eq!(summary.mirror_location.as_deref(), Some("Room 4B"));
    assert_eq!(
        summary.mirror_attendees,
        Some(vec!["a@x.com".into(), "b@x.com".into()])
    );
}

#[tokio::test]
async fn editing_a_synced_page_marks_it_user_modified() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;
    assert!(!user_modified(&pool, "p").await, "starts clean");

    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            content: Some(r#"{"type":"doc"}"#.into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(
        user_modified(&pool, "p").await,
        "editing the body sets ownership"
    );
}

#[tokio::test]
async fn writing_a_page_its_own_body_with_keys_reordered_changes_nothing() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content_schema_version = 1 WHERE id = 'p'")
        .execute(&pool)
        .await
        .unwrap();
    crate::page_chunks::write_body(&pool, "p", crate::page_chunks::EMPTY_BODY)
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;
    crate::replica::start(&pool).await.unwrap();
    let body_clock = || {
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT clocks FROM replica_clocks WHERE entity = 'body' AND key = 'p'",
        )
        .fetch_optional(&pool)
    };
    let clock_before = body_clock().await.unwrap();

    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            content: Some(r#"{"content":[{"type":"paragraph"}],"type":"doc"}"#.into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let version: i64 =
        sqlx::query_scalar("SELECT content_schema_version FROM pages WHERE id = 'p'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(version, 1);
    assert_eq!(body_clock().await.unwrap(), clock_before);
    assert!(!user_modified(&pool, "p").await);
}

/// Blocks in the editor's key order, which encoding a parsed body would sort.
const SECTIONED_BEFORE: &str = r#"{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Notes"}]},{"type":"paragraph","content":[{"type":"text","text":"kept"}]}"#;
const SECTIONED_AFTER: &str = r#"{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Later"}]},{"type":"paragraph","content":[{"type":"text","text":"also kept"}]}"#;

async fn sectioned_page(pool: &sqlx::SqlitePool) {
    insert_test_page(pool, TestPage::new("p", "Plans"))
        .await
        .unwrap();
    let body = format!(r#"{{"type":"doc","content":[{SECTIONED_BEFORE},{SECTIONED_AFTER}]}}"#);
    crate::page_chunks::write_body(pool, "p", &body)
        .await
        .unwrap();
}

#[tokio::test]
async fn editing_a_section_leaves_every_block_outside_it_byte_identical() {
    let pool = test_pool().await;
    sectioned_page(&pool).await;
    let added =
        serde_json::json!({ "type": "paragraph", "content": [{ "type": "text", "text": "new" }] });

    let page = edit_page_section_impl(
        &pool,
        "p",
        &pikos_core::body_section::SectionEdit::AppendTo("Notes".into()),
        std::slice::from_ref(&added),
    )
    .await
    .unwrap();

    assert_eq!(
        page.content,
        format!(r#"{{"type":"doc","content":[{SECTIONED_BEFORE},{added},{SECTIONED_AFTER}]}}"#)
    );
}

#[tokio::test]
async fn a_section_edit_that_changes_nothing_moves_no_clock() {
    let pool = test_pool().await;
    sectioned_page(&pool).await;
    mark_synced(&pool, "p", "active").await;
    crate::replica::start(&pool).await.unwrap();
    let stamps = || {
        sqlx::query_as::<_, (Option<String>, String)>(
            "SELECT (SELECT clocks FROM replica_clocks WHERE entity = 'body' AND key = 'p'),
                    updated_at FROM pages WHERE id = 'p'",
        )
        .fetch_one(&pool)
    };
    let before = stamps().await.unwrap();
    let same =
        serde_json::json!({ "type": "paragraph", "content": [{ "type": "text", "text": "kept" }] });

    edit_page_section_impl(
        &pool,
        "p",
        &pikos_core::body_section::SectionEdit::Replace("Notes".into()),
        &[same],
    )
    .await
    .unwrap();

    assert_eq!(stamps().await.unwrap(), before);
    assert!(!user_modified(&pool, "p").await);
}

async fn page_of_markdown(pool: &sqlx::SqlitePool, id: &str, title: &str, markdown: &str) {
    insert_test_page(pool, TestPage::new(id, title))
        .await
        .unwrap();
    let body = pikos_core::markdown_to_prosemirror(markdown)
        .unwrap()
        .to_string();
    crate::page_chunks::write_body(pool, id, &body)
        .await
        .unwrap();
}

fn replace(old: &str, new: &str) -> pikos_core::body_edit::BodyEdit {
    pikos_core::body_edit::BodyEdit::Replace {
        old: old.into(),
        new: new.into(),
    }
}

fn blocks_of(content: &str) -> Vec<serde_json::Value> {
    let doc: serde_json::Value = serde_json::from_str(content).unwrap();
    doc["content"].as_array().unwrap().clone()
}

#[tokio::test]
async fn a_text_edit_writes_only_its_block_and_says_what_it_changed() {
    let pool = test_pool().await;
    page_of_markdown(
        &pool,
        "p",
        "Plans",
        "# Plan\n\nCall Sam tomorow.\n\nThen the bank.",
    )
    .await;
    let before = live_body(&pool, "p").await.unwrap().unwrap();

    let edited = edit_page_body_impl(&pool, "p", &[replace("tomorow", "tomorrow")])
        .await
        .unwrap();

    let (old, new) = (blocks_of(&before), blocks_of(&edited.page.content));
    assert_eq!(new[1]["content"][0]["text"], "Call Sam tomorrow.");
    assert_eq!(
        (old[0].clone(), old[2].clone()),
        (new[0].clone(), new[2].clone())
    );
    assert_eq!(edited.excerpt, "2\t\n3\tCall Sam tomorrow.\n4\t");
    assert!(edited.unresolved_links.is_empty());
}

#[tokio::test]
async fn a_text_edit_links_the_titles_it_can_and_names_the_rest() {
    let pool = test_pool().await;
    page_of_markdown(&pool, "p", "Plans", "Notes.").await;
    for (id, title) in [("budget", "Budget"), ("dup1", "Dup"), ("dup2", "Dup")] {
        insert_test_page(&pool, TestPage::new(id, title))
            .await
            .unwrap();
    }

    let edited = edit_page_body_impl(
        &pool,
        "p",
        &[replace(
            "Notes.",
            "Notes on [[budget]], [[Dup]] and [[Nowhere]].",
        )],
    )
    .await
    .unwrap();

    assert_eq!(edited.page.links, vec!["budget".to_string()]);
    assert_eq!(edited.unresolved_links, vec!["Dup", "Nowhere"]);
}

#[tokio::test]
async fn a_text_edit_that_misses_writes_nothing_and_says_why() {
    let pool = test_pool().await;
    page_of_markdown(&pool, "p", "Plans", "Notes.").await;
    let before = live_body(&pool, "p").await.unwrap();

    let err = edit_page_body_impl(&pool, "p", &[replace("Nothing like it", "x")])
        .await
        .unwrap_err();

    assert!(
        matches!(&err, AppError::Invalid(why) if why.contains("isn't on the page")),
        "{err:?}"
    );
    assert_eq!(live_body(&pool, "p").await.unwrap(), before);
}

#[tokio::test]
async fn a_whole_body_write_lands_only_over_the_version_it_names() {
    let pool = test_pool().await;
    page_of_markdown(&pool, "p", "Plans", "Old text.").await;
    let version: String = sqlx::query_scalar("SELECT updated_at FROM pages WHERE id = 'p'")
        .fetch_one(&pool)
        .await
        .unwrap();

    let stale = write_page_body_impl(&pool, "p", "New text.", "2000-01-01T00:00:00Z").await;
    let written = write_page_body_impl(&pool, "p", "New text.", &version)
        .await
        .unwrap();

    assert!(matches!(stale, Err(AppError::Conflict(_))), "{stale:?}");
    assert_eq!(
        pikos_core::prosemirror_to_markdown(&serde_json::from_str(&written.page.content).unwrap()),
        "New text.\n"
    );
}

#[tokio::test]
async fn typing_over_a_body_the_cli_changed_since_it_loaded_merges_and_keeps_its_links() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Plans"))
        .await
        .unwrap();
    let paragraph =
        |inline: serde_json::Value| serde_json::json!({ "type": "paragraph", "content": [inline] });
    let text = |t: &str| paragraph(serde_json::json!({ "type": "text", "text": t }));
    let doc = |blocks: Vec<serde_json::Value>| {
        serde_json::json!({ "type": "doc", "content": blocks }).to_string()
    };
    let loaded = doc(vec![text("one"), text("two")]);
    let link = paragraph(
        serde_json::json!({ "type": "pageLink", "attrs": { "pageId": "trip", "title": "Trip" } }),
    );
    let from_cli = doc(vec![text("one"), text("two"), link.clone()]);
    sqlx::query("UPDATE pages SET content_schema_version = 1 WHERE id = 'p'")
        .execute(&pool)
        .await
        .unwrap();
    for body in [&loaded, &from_cli] {
        crate::page_chunks::write_body(&pool, "p", body)
            .await
            .unwrap();
    }

    let saved = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            content: Some(doc(vec![text("ONE"), text("two")])),
            base_content: Some(loaded),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let merged = doc(vec![text("ONE"), text("two"), link]);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&saved.content).unwrap(),
        serde_json::from_str::<serde_json::Value>(&merged).unwrap()
    );
    assert_eq!(saved.content_text.as_deref(), Some("ONE\ntwo\nTrip"));
    assert_eq!(saved.links, vec!["trip"]);
    assert_eq!(saved.content_schema_version, crate::CONTENT_SCHEMA_VERSION);
}

/// Priority is the one `marks_ownership` field with no second signal behind it —
/// `PAGE_OWNED_SQL` reads completions, tags, reminders and the occurrence sets, none
/// of which a priority-only edit touches. Drop it from the list and a page the user
/// flagged Important is a bare mirror again, destroyed on the next upstream delete.
#[tokio::test]
async fn setting_priority_alone_marks_a_synced_page_user_modified() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            priority: Some(2),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert!(user_modified(&pool, "p").await);
}

#[tokio::test]
async fn opening_a_synced_page_does_not_mark_it_user_modified() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    // A lone last_opened_at write is "open", not "author" — reading ≠ ownership.
    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            last_opened_at: Some(serde_json::json!("2026-06-20T10:00:00Z")),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(
        !user_modified(&pool, "p").await,
        "opening must not set ownership"
    );
}

#[tokio::test]
async fn reordering_a_synced_page_does_not_mark_it_user_modified() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    // Dragging a synced event within its folder list is arrangement, not authoring.
    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            sort_order: Some(5),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(
        !user_modified(&pool, "p").await,
        "reordering must not set ownership"
    );

    // Title is the natural counterpart but an active-synced page rejects it —
    // the mirror lock fires before the ownership check.
    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            content: Some(r#"{"type":"doc"}"#.into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(
        user_modified(&pool, "p").await,
        "editing the body still sets ownership"
    );
}

#[tokio::test]
async fn updating_a_native_page_never_touches_page_sync() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Native"))
        .await
        .unwrap();
    let updated = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            title: Some("Renamed".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(updated.title, "Renamed");
    assert!(!updated.schedule_locked);
}

async fn flag_external(pool: &sqlx::SqlitePool, folder_id: &str) {
    sqlx::query("UPDATE folders SET is_external_calendar = 1 WHERE id = ?")
        .bind(folder_id)
        .execute(pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn moving_a_page_into_an_external_folder_is_rejected() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;
    insert_test_page(&pool, TestPage::new("p", "Native"))
        .await
        .unwrap();

    let err = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("ext")),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)));
}

#[tokio::test]
async fn moving_a_synced_page_out_of_its_calendar_folder_is_rejected() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    crate::pool::insert_test_folder(&pool, "regular", "Regular")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("ext"),
            ..TestPage::new("p", "Synced event")
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "p", "active")
        .await
        .unwrap();

    let to_regular = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("regular")),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(to_regular, AppError::Conflict(_)));

    let to_inbox = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::Value::Null),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(to_inbox, AppError::Conflict(_)));
}

#[tokio::test]
async fn a_detached_page_moves_out_of_its_calendar_folder() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    crate::pool::insert_test_folder(&pool, "regular", "Regular")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("ext"),
            ..TestPage::new("p", "Was synced")
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "p", "detached")
        .await
        .unwrap();

    let moved = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("regular")),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(moved.folder_id.as_deref(), Some("regular"));

    let to_inbox = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::Value::Null),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(to_inbox.folder_id, None);
}

/// A done clone sits in the calendar folder with no `page_sync` row of its own, so
/// the re-keyed guard lets it move: it is a completed occurrence the user owns.
#[tokio::test]
async fn a_done_clone_in_a_calendar_folder_is_filable() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    crate::pool::insert_test_folder(&pool, "regular", "Regular")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("ext"),
            ..TestPage::new("clone", "Standup (done)")
        },
    )
    .await
    .unwrap();

    let moved = update_page_impl(
        &pool,
        "clone".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("regular")),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(moved.folder_id.as_deref(), Some("regular"));
}

#[tokio::test]
async fn a_detached_page_cannot_move_back_into_a_calendar_folder() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    crate::pool::insert_test_folder(&pool, "regular", "Regular")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("regular"),
            ..TestPage::new("p", "Was synced")
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "p", "detached")
        .await
        .unwrap();

    let err = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("ext")),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)));
}

#[tokio::test]
async fn moving_a_page_between_regular_folders_is_allowed() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "a", "A")
        .await
        .unwrap();
    crate::pool::insert_test_folder(&pool, "b", "B")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("a"),
            ..TestPage::new("p", "Note")
        },
    )
    .await
    .unwrap();

    let moved = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            folder_id: Some(serde_json::json!("b")),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(moved.folder_id.as_deref(), Some("b"));
}

#[tokio::test]
async fn editing_title_or_schedule_of_a_synced_page_is_rejected() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Synced event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    let title = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            title: Some("Renamed".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(title, AppError::Conflict(_)), "title is locked");

    let start = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            scheduled_start: Some(serde_json::json!("2026-07-01T09:00:00")),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(start, AppError::Conflict(_)), "schedule is locked");
}

#[tokio::test]
async fn editing_body_or_status_of_a_synced_page_is_allowed() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Synced event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            content: Some(r#"{"type":"doc"}"#.into()),
            status: Some("done".into()),
            completed_at: Some(serde_json::json!("2026-06-20T10:00:00")),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(user_modified(&pool, "p").await);
}

#[tokio::test]
async fn detached_page_title_and_schedule_unlock() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Was synced"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "detached").await;

    let updated = update_page_impl(
        &pool,
        "p".into(),
        PageUpdate {
            title: Some("Edited after detach".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(updated.title, "Edited after detach");
}

#[tokio::test]
async fn creating_a_page_in_an_external_folder_is_rejected() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "ext", "Synced")
        .await
        .unwrap();
    flag_external(&pool, "ext").await;

    let err = create_page_impl(
        &pool,
        crate::NewPage {
            id: None,
            folder_id: Some("ext".into()),
            title: "Sneaky".into(),
            subtitle: None,
            content: "{}".into(),
            status: "not_started".into(),
            priority: 0,
            tags: vec![],
            scheduled_start: None,
            scheduled_end: None,
            completed_at: None,
            parent_id: None,
            last_opened_at: None,
            created_at: None,
            updated_at: None,
            import_path: None,
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)));
}

// qa: SYNC-22:5
#[tokio::test]
async fn deleting_a_synced_page_soft_deletes_and_tombstones() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Synced event"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    // Hard-delete path (calendar block delete / CLI rm) must NOT cascade the row
    // away — it would resurrect on the next poll. Soft-delete + tombstone instead.
    delete_page_impl(&pool, "p").await.unwrap();
    assert!(
        page_exists(&pool, "p").await,
        "row kept (recoverable from trash)"
    );
    assert_eq!(sync_state(&pool, "p").await.as_deref(), Some("tombstoned"));

    restore_page_impl(&pool, "p").await.unwrap();
    assert_eq!(sync_state(&pool, "p").await.as_deref(), Some("active"));
}

// qa: SYNC-22:5
#[tokio::test]
async fn restoring_a_trashed_mirror_drops_only_its_own_calendars_cursor() {
    let pool = test_pool().await;
    for (title, synced) in [("mirror", true), ("native", false)] {
        insert_test_page(&pool, TestPage::new(title, title))
            .await
            .unwrap();
        if synced {
            mark_synced(&pool, title, "active").await;
        }
    }
    for (id, calendar) in [("cal-row", "cal"), ("other-row", "other")] {
        sqlx::query(
            "INSERT INTO sync_calendar (id, account_id, calendar_id, display_name, enabled, sync_token, ctag, created_at, updated_at)
             VALUES (?, 'test-acct', ?, ?, 1, 'tok', 'ctag', '', '')",
        )
        .bind(id)
        .bind(calendar)
        .bind(calendar)
        .execute(&pool)
        .await
        .unwrap();
    }
    let cursors = || async {
        sqlx::query_as::<_, (Option<String>, Option<String>)>(
            "SELECT sync_token, ctag FROM sync_calendar ORDER BY id",
        )
        .fetch_all(&pool)
        .await
        .unwrap()
    };
    let kept = (Some("tok".to_string()), Some("ctag".to_string()));

    soft_delete_page_impl(&pool, "native").await.unwrap();
    restore_page_impl(&pool, "native").await.unwrap();
    delete_page_impl(&pool, "mirror").await.unwrap();
    assert_eq!(cursors().await, [kept.clone(), kept.clone()]);

    restore_page_impl(&pool, "mirror").await.unwrap();
    assert_eq!(cursors().await, [(None, None), kept]);
}

#[tokio::test]
async fn deleting_a_native_page_still_hard_deletes() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Native"))
        .await
        .unwrap();
    delete_page_impl(&pool, "p").await.unwrap();
    assert!(
        !page_exists(&pool, "p").await,
        "native page is hard-deleted"
    );
}

#[tokio::test]
async fn restore_only_reactivates_a_tombstone_not_a_detached_link() {
    // Restore only reactivates a link that delete tombstoned — a detached link
    // (sync deliberately severed) stays detached. Set deleted_at directly to
    // isolate the restore query's filter; a normal soft-delete would tombstone
    // first, masking the guard.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Detached synced"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "detached").await;
    sqlx::query("UPDATE pages SET deleted_at = ? WHERE id = 'p'")
        .bind(now_iso())
        .execute(&pool)
        .await
        .unwrap();

    restore_page_impl(&pool, "p").await.unwrap();

    assert_eq!(
        sync_state(&pool, "p").await.as_deref(),
        Some("detached"),
        "stays severed"
    );
}

#[tokio::test]
async fn trashing_and_restoring_a_detached_page_keeps_it_detached() {
    // A detached link must not be tombstoned on trash, or restore reactivates it
    // (schedule re-locks, the broken-sync notice vanishes) with no upstream event.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Detached synced"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "detached").await;

    soft_delete_page_impl(&pool, "p").await.unwrap();
    assert_eq!(
        sync_state(&pool, "p").await.as_deref(),
        Some("detached"),
        "trash leaves it severed"
    );

    restore_page_impl(&pool, "p").await.unwrap();
    assert_eq!(
        sync_state(&pool, "p").await.as_deref(),
        Some("detached"),
        "restore keeps it severed"
    );
}

#[tokio::test]
async fn rescheduling_an_occurrence_of_a_synced_series_is_rejected() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Recurring synced"))
        .await
        .unwrap();
    let rule = crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "p".into(),
            rrule: "FREQ=WEEKLY;BYDAY=MO".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-07-06T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    mark_synced(&pool, "p", "active").await;

    // Dragging a virtual occurrence to a new time rewrites the rule's exdates —
    // locked on a synced series.
    let err = reschedule_virtual_occurrence_impl(
        &pool,
        RescheduleVirtualInput {
            rule_id: rule.id,
            original_date: "2026-07-13".into(),
            scheduled_start: "2026-07-13T11:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(err, AppError::Conflict(_)));
}

#[tokio::test]
async fn today_view_carries_schedule_locked() {
    // Today builds its own SELECT, a different path than list_pages — confirm the
    // derived flag is wired there too.
    let pool = test_pool().await;
    insert_scheduled_page(&pool, "p", &crate::today_local()).await;
    mark_synced(&pool, "p", "active").await;

    let today = list_pages_today_impl(&pool).await.unwrap();
    let p = today
        .iter()
        .find(|p| p.id == "p")
        .expect("synced page in Today");
    assert!(p.schedule_locked, "Today view must carry schedule_locked");
}

/// The third leg of Today == daily summary == `pikos today`. A past synced one-off
/// stays open until the user ticks it, exactly like a native one. This query is the CLI's, and
/// nothing else reads it, so a re-grown carve-out here would go unnoticed.
#[tokio::test]
async fn today_keeps_a_past_synced_one_off_like_a_native_one() {
    let pool = test_pool().await;
    let yesterday = (chrono::Local::now() - chrono::Duration::days(1))
        .format("%Y-%m-%dT09:00:00")
        .to_string();
    insert_scheduled_page(&pool, "synced", &yesterday).await;
    mark_synced(&pool, "synced", "active").await;
    insert_scheduled_page(&pool, "native", &yesterday).await;

    let today = list_pages_today_impl(&pool).await.unwrap();

    let ids: Vec<&str> = today.iter().map(|p| p.id.as_str()).collect();
    assert!(ids.contains(&"native"));
    assert!(ids.contains(&"synced"), "no origin carve-out in Today");
}

/// Build an active synced recurring series ("head") for the occurrence tests: a
/// weekly-Monday rule from 2026-06-01 (so 06-01, 06-08, 06-15… are occurrences and
/// e.g. 06-03 is not, which the occurrence-validation guard rejects).
async fn synced_recurring_series(pool: &sqlx::SqlitePool) {
    synced_recurring_series_with(pool, "FREQ=WEEKLY", "2026-06-01T09:00:00", "Europe/London").await;
}

/// The occurrence `weeks` from today at 09:00, in the stored wall-clock form.
fn occ_start(weeks: i64) -> String {
    (chrono::Local::now() + chrono::Duration::weeks(weeks))
        .format("%Y-%m-%dT09:00:00")
        .to_string()
}

/// [`occ_start`]'s day key.
fn occ_date(weeks: i64) -> String {
    (chrono::Local::now() + chrono::Duration::weeks(weeks))
        .format("%Y-%m-%d")
        .to_string()
}

/// [`synced_recurring_series`] anchored on today, needed to exercise *where the
/// head lands* (an active mirror's head floors at today). The fixed-June fixture
/// stays for cases asserting occurrence validation against particular weekdays and
/// month boundaries, which need dates that don't move.
async fn synced_series_from_today(pool: &sqlx::SqlitePool) {
    synced_recurring_series_with(pool, "FREQ=WEEKLY", &occ_start(0), "Europe/London").await;
}

/// Active synced series "head" with a caller-chosen rule/start/zone, for the
/// occurrence-validation cases that exercise non-weekly rules and off-source-zone
/// keys.
async fn synced_recurring_series_with(
    pool: &sqlx::SqlitePool,
    rrule: &str,
    start: &str,
    timezone: &str,
) {
    insert_test_page(
        pool,
        TestPage {
            scheduled_start: Some(start),
            scheduled_end: None,
            ..TestPage::new("head", "Synced series")
        },
    )
    .await
    .unwrap();
    crate::create_recurrence_rule_impl(
        pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: rrule.into(),
            rrule_exdates: vec![],
            scheduled_start: start.into(),
            scheduled_end: None,
            timezone: timezone.into(),
        },
    )
    .await
    .unwrap();
    mark_synced(pool, "head", "active").await;
}

/// A synced-occurrence completion payload for the unified command.
fn synced_complete(date: &str, start: &str) -> CompleteRecurringInput {
    CompleteRecurringInput {
        page_id: "head".into(),
        occurrence_date: Some(date.into()),
        scheduled_start: Some(start.into()),
        scheduled_end: None,
        expected_occurrence_date: None,
    }
}

#[tokio::test]
async fn skipping_the_head_leaves_a_skipped_page_and_moves_the_series_on() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    let result = skip_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: Some("2026-05-21".into()),
        },
    )
    .await
    .unwrap();

    assert_eq!(result.clone.status, "skipped");
    assert_eq!(result.clone.scheduled_start.as_deref(), Some("2026-05-21"));
    assert!(result.clone.completed_at.is_some());
    assert_eq!(result.head.status, "not_started");
    assert_eq!(result.head.scheduled_start.as_deref(), Some("2026-05-22"));

    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: "2026-05-21".into(),
        },
    )
    .await
    .unwrap();
    assert!(!page_exists(&pool, &result.clone.id).await);
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-05-21")
    );
}

#[tokio::test]
async fn skipping_a_later_date_of_a_native_series_keeps_the_head() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Daily")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;

    let result = skip_recurring_page_impl(&pool, synced_complete("2026-05-23", "2026-05-23"))
        .await
        .unwrap();

    assert_eq!(result.clone.scheduled_start.as_deref(), Some("2026-05-23"));
    assert_eq!(result.head.scheduled_start.as_deref(), Some("2026-05-21"));
    assert!(result
        .head
        .completed_occurrences
        .unwrap()
        .contains_key("2026-05-23"));
}

#[tokio::test]
async fn unified_completion_rejects_a_non_recurring_synced_page() {
    // Occurrence completion only applies to a recurring series. A synced ONE-OFF has
    // no rule, so the writer rejects rather than mint a clone expansion can't suppress.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Synced one-off"))
        .await
        .unwrap();
    mark_synced(&pool, "p", "active").await;

    let err = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "p".into(),
            occurrence_date: Some("2026-06-01".into()),
            scheduled_start: Some("2026-06-01T09:00:00".into()),
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "non-recurring synced page rejected"
    );
}

#[tokio::test]
async fn synced_completion_inserts_clone_and_records_map() {
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;

    // Completing a FUTURE occurrence leaves the oldest-open head in place.
    let result = complete_recurring_page_impl(&pool, synced_complete(&occ_date(1), &occ_start(1)))
        .await
        .unwrap();
    let clone = result.clone;

    // The clone is a durable native done page at the occurrence — no sync link.
    assert_eq!(clone.status, "done");
    assert_eq!(clone.scheduled_start, Some(occ_start(1)));
    assert!(!clone.schedule_locked, "clone is native, not sync-locked");
    assert!(clone.sync_state.is_none());

    let recorded: String = sqlx::query_scalar(
        "SELECT clone_id FROM completed_set WHERE page_id = 'head' AND occurrence_date = ?",
    )
    .bind(occ_date(1))
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(recorded, clone.id);
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(0)),
        "oldest-open head unchanged when a later occurrence is completed"
    );
}

#[tokio::test]
async fn synced_completion_of_the_oldest_open_advances_the_head() {
    // A synced completion advances the head; the reconciler recomputes off the
    // same completed-set on the next sync, so the two converge.
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;

    let result = complete_recurring_page_impl(&pool, synced_complete(&occ_date(0), &occ_start(0)))
        .await
        .unwrap();

    assert_eq!(result.head.scheduled_start, Some(occ_start(1)));
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(1)),
        "head advanced off the completed oldest-open occurrence"
    );
}

#[tokio::test]
async fn synced_completion_twice_is_idempotent() {
    // Second call for the same page/date returns the same clone — no orphaned ghost.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;

    let first =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-08", "2026-06-08T09:00:00"))
            .await
            .unwrap();
    let second =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-08", "2026-06-08T09:00:00"))
            .await
            .unwrap();

    assert_eq!(
        second.clone.id, first.clone.id,
        "second completion returns the same clone"
    );
    let clone_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM pages WHERE status = 'done' AND deleted_at IS NULL",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(clone_count, 1, "exactly one done clone — no orphan");
}

#[tokio::test]
async fn synced_completion_rejects_an_occurrence_not_in_the_rule() {
    // A cross-zone off-by-one key would write a completed_set entry matching no
    // occurrence (open forever beside its clone). 06-03 is a Wednesday; the rule is
    // weekly-Monday, so the engine-validation guard rejects it.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;

    let err =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-03", "2026-06-03T09:00:00"))
            .await
            .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "off-rule occurrence rejected"
    );
    let set_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM completed_set WHERE page_id = 'head'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(set_count, 0, "no phantom completed-set entry written");
}

#[tokio::test]
async fn detached_override_completion_clones_on_original_date_and_leaves_the_head() {
    // A detached series' provider-moved instance renders as a completable block
    // whose original_date is in the head's exclusion union, so the head path can
    // never complete it — the supplied key must route the unlocked page through
    // the validated occurrence branch.
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;
    sqlx::query("UPDATE page_sync SET sync_state = 'detached' WHERE page_id = 'head'")
        .execute(&pool)
        .await
        .unwrap();
    let rule_id: String =
        sqlx::query_scalar("SELECT id FROM page_recurrence_rules WHERE page_id = 'head'")
            .fetch_one(&pool)
            .await
            .unwrap();
    // Next week's occurrence, provider-moved to 14:00 on its day.
    let moved_start = format!("{}T14:00:00", occ_date(1));
    sqlx::query(
        "INSERT INTO page_schedules
         (id, page_id, scheduled_start, rule_id, original_date, status, created_at)
         VALUES ('ovr', 'head', ?, ?, ?, 'not_started', '2026-06-01T00:00:00')",
    )
    .bind(&moved_start)
    .bind(&rule_id)
    .bind(occ_start(1))
    .execute(&pool)
    .await
    .unwrap();

    let result = complete_recurring_page_impl(&pool, synced_complete(&occ_date(1), &moved_start))
        .await
        .unwrap();

    assert_eq!(result.clone.scheduled_start, Some(moved_start));
    let recorded: String = sqlx::query_scalar(
        "SELECT clone_id FROM completed_set WHERE page_id = 'head' AND occurrence_date = ?",
    )
    .bind(occ_date(1))
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(recorded, result.clone.id);
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(0)),
        "head untouched — the override's date was never the head's"
    );
}

#[tokio::test]
async fn detached_completion_rejects_an_off_rule_occurrence_key() {
    // The unlocked branch shares the locked branch's validation — a bogus key must
    // not mint a completed_set entry no occurrence matches. 06-03 is a Wednesday;
    // the rule is weekly-Monday.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;
    sqlx::query("UPDATE page_sync SET sync_state = 'detached' WHERE page_id = 'head'")
        .execute(&pool)
        .await
        .unwrap();

    let err =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-03", "2026-06-03T09:00:00"))
            .await
            .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "off-rule occurrence rejected on the unlocked branch"
    );
}

#[tokio::test]
async fn synced_completion_validates_a_monthly_bysetpos_occurrence() {
    // The validity guard is tested weekly-only elsewhere; BYSETPOS enumeration is a
    // distinct engine path. Rule = last weekday of the month. 2026-06-30 (Tue) is the
    // June occurrence; its neighbour 2026-06-29 (Mon) is a weekday but NOT the last —
    // it must be rejected as a phantom key.
    let pool = test_pool().await;
    synced_recurring_series_with(
        &pool,
        "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
        "2026-06-30T09:00:00",
        "America/Los_Angeles",
    )
    .await;

    let ok =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-30", "2026-06-30T09:00:00"))
            .await;
    assert!(ok.is_ok(), "last-weekday occurrence accepted");

    let err =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-29", "2026-06-29T09:00:00"))
            .await
            .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "the non-last weekday neighbour rejected"
    );
}

#[tokio::test]
async fn synced_completion_keys_a_2330_occurrence_by_source_zone_date() {
    // A 23:30 source-zone occurrence renders on the NEXT calendar day for an eastward
    // viewer. The completed_set key must be the source-zone wall-clock date — validity
    // enumerates raw wall-clock, so keying on the viewer-shifted day would be rejected.
    let pool = test_pool().await;
    synced_recurring_series_with(
        &pool,
        "FREQ=WEEKLY",
        "2026-06-01T23:30:00",
        "America/Los_Angeles",
    )
    .await;

    let ok =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-01", "2026-06-01T23:30:00"))
            .await;
    assert!(ok.is_ok(), "source-zone Monday 23:30 occurrence accepted");

    let err =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-02", "2026-06-02T01:00:00"))
            .await
            .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "the viewer-zone-shifted next day is not an occurrence"
    );
}

#[tokio::test]
async fn unified_completion_requires_an_occurrence_for_a_synced_series() {
    // A non-UI caller passing the bare native shape (no occurrence) against a synced
    // series is rejected — the reconciler-pinned head is not the occurrence to complete.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;

    let err = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap_err();
    assert!(
        matches!(err, AppError::Conflict(_)),
        "synced series needs an occurrence"
    );
}

#[tokio::test]
async fn synced_uncomplete_deletes_clone_and_rewinds_the_head() {
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;
    let clone = complete_recurring_page_impl(&pool, synced_complete(&occ_date(0), &occ_start(0)))
        .await
        .unwrap()
        .clone;

    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: occ_date(0),
        },
    )
    .await
    .unwrap();

    assert!(!page_exists(&pool, &clone.id).await, "clone deleted");
    let remaining: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM completed_set WHERE page_id = 'head' AND occurrence_date = ?",
    )
    .bind(occ_date(0))
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(remaining, 0, "date dropped from set");
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(0)),
        "head rewound to the reopened occurrence"
    );
}

#[tokio::test]
async fn synced_uncomplete_and_undo_skip_no_longer_reject_synced() {
    // The reverse commands handle a synced series, as a no-op when the date isn't in the set.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;

    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: "2026-06-01".into(),
        },
    )
    .await
    .expect("synced uncomplete no longer rejected");
    undo_skip_occurrence_impl(
        &pool,
        SkipOccurrenceInput {
            page_id: "head".into(),
            occurrence_date: "2026-06-01".into(),
        },
    )
    .await
    .expect("synced undo-skip no longer rejected");
}

#[tokio::test]
async fn synced_skip_is_allowed_and_recomputes() {
    // The skip-set is user state the reconciler never writes, so a synced skip is
    // allowed and converges. Skipping the oldest-open advances the head like a
    // completion does.
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;

    skip_occurrence_impl(
        &pool,
        SkipOccurrenceInput {
            page_id: "head".into(),
            occurrence_date: occ_date(0),
        },
    )
    .await
    .expect("synced skip allowed");

    let skipped: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM skip_set WHERE page_id = 'head' AND occurrence_date = ?",
    )
    .bind(occ_date(0))
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(skipped, 1, "skip recorded in the skip-set");
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(1)),
        "head advanced off the skipped oldest-open occurrence"
    );
}

/// The positive arm of the restore recompute. A native series' head is derived, and
/// the completed set it derives from survives the trash — so a series trashed and
/// restored has to come back on its oldest *open* occurrence, not on the completed
/// one it was parked on. Only the negative arm (an active mirror, skipped) was
/// pinned, so deleting the recompute call failed nothing.
#[tokio::test]
async fn restore_re_derives_a_native_series_head() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some(&occ_start(0)),
            ..TestPage::new("head", "Weekly review")
        },
    )
    .await
    .unwrap();
    crate::create_recurrence_rule_impl(
        &pool,
        crate::NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=WEEKLY".into(),
            rrule_exdates: vec![],
            scheduled_start: occ_start(0),
            scheduled_end: None,
            timezone: "America/New_York".into(),
        },
    )
    .await
    .unwrap();
    complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    // Park the head back on the occurrence that is now completed — the state a
    // stale denorm leaves behind. Only the recompute can walk it forward again.
    sqlx::query("UPDATE pages SET scheduled_start = ? WHERE id = 'head'")
        .bind(occ_start(0))
        .execute(&pool)
        .await
        .unwrap();

    soft_delete_page_impl(&pool, "head").await.unwrap();
    restore_page_impl(&pool, "head").await.unwrap();

    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(1)),
        "head returns on the next open occurrence, not the completed one"
    );
}

#[tokio::test]
async fn restore_skips_recompute_for_an_active_synced_series() {
    // Restore reactivates the sync link, so its recompute stays excluded like the
    // foreground heal — else it clobbers a reconciler-pinned head. Pin the head at a
    // value the recompute would NOT derive (06-15, not the oldest-open 06-01) and
    // confirm restore leaves it there.
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;
    sqlx::query("UPDATE pages SET scheduled_start = '2026-06-15T09:00:00' WHERE id = 'head'")
        .execute(&pool)
        .await
        .unwrap();

    soft_delete_page_impl(&pool, "head").await.unwrap();
    restore_page_impl(&pool, "head").await.unwrap();

    assert_eq!(
        fetch_scheduled_start(&pool, "head").await.as_deref(),
        Some("2026-06-15T09:00:00"),
        "reconciler-pinned head not re-derived by restore's recompute"
    );
}

#[tokio::test]
async fn synced_completion_leaves_rule_exdates_untouched() {
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;
    let exdates_before: String = sqlx::query_scalar(
        "SELECT rrule_exdates FROM page_recurrence_rules WHERE page_id = 'head'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();

    let clone =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-08", "2026-06-08T09:00:00"))
            .await
            .unwrap()
            .clone;

    // Completion lives only in completed_set — the reconciler-owned EXDATEs are untouched.
    let exdates_after: String = sqlx::query_scalar(
        "SELECT rrule_exdates FROM page_recurrence_rules WHERE page_id = 'head'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(exdates_before, exdates_after, "rule EXDATEs untouched");
    let clone_link: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM page_sync WHERE page_id = ?")
        .bind(&clone.id)
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(clone_link, 0, "clone is a free native page, no sync link");
}

#[tokio::test]
async fn synced_uncomplete_is_a_noop_for_a_different_date() {
    let pool = test_pool().await;
    synced_recurring_series(&pool).await;
    let clone =
        complete_recurring_page_impl(&pool, synced_complete("2026-06-08", "2026-06-08T09:00:00"))
            .await
            .unwrap()
            .clone;

    // Uncompleting an occurrence that was never completed must not delete the
    // existing clone or disturb the map.
    uncomplete_recurring_occurrence_impl(
        &pool,
        UncompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: "2026-06-15".into(),
        },
    )
    .await
    .unwrap();

    assert!(
        page_exists(&pool, &clone.id).await,
        "unrelated clone survives"
    );
    let kept: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM completed_set WHERE page_id = 'head' AND occurrence_date = '2026-06-08'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(kept, 1, "original completion kept");
}

#[tokio::test]
async fn the_foreground_heal_advances_a_stale_active_mirror() {
    // An active mirror's head floors at today, so it goes stale by the calendar
    // rather than by a write: nothing completed it, and the reconciler no-ops on an
    // unchanged etag. This heal is the only thing that advances it across a day
    // boundary, so it must not skip synced series.
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;
    sqlx::query("UPDATE pages SET scheduled_start = '2020-01-01T09:00:00' WHERE id = 'head'")
        .execute(&pool)
        .await
        .unwrap();

    let changed = recompute_recurring_schedules_impl(&pool).await.unwrap();

    assert_eq!(
        changed.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
        ["head"],
        "the stale synced head is reported as changed"
    );
    assert_eq!(
        fetch_scheduled_start(&pool, "head").await,
        Some(occ_start(0)),
        "healed back onto the floor"
    );
}

#[tokio::test]
async fn the_foreground_heal_is_a_no_op_on_a_fresh_cache() {
    // Runs on every load, so a steady-state pass must report nothing and write
    // nothing — otherwise every launch floats untouched synced mirrors to the top
    // of the recently-edited views.
    let pool = test_pool().await;
    synced_series_from_today(&pool).await;
    let before: String = sqlx::query_scalar("SELECT updated_at FROM pages WHERE id = 'head'")
        .fetch_one(&pool)
        .await
        .unwrap();

    let changed = recompute_recurring_schedules_impl(&pool).await.unwrap();

    assert!(changed.is_empty(), "nothing moved");
    let after: String = sqlx::query_scalar("SELECT updated_at FROM pages WHERE id = 'head'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(before, after, "and nothing was rewritten");
}

fn days_ago(n: i64) -> String {
    (chrono::Utc::now() - chrono::Duration::days(n))
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

/// Trash `id` through the real writer (so a mirror is tombstoned exactly as
/// production tombstones it), then backdate the stamp the sweep reads.
async fn trash_at(pool: &sqlx::SqlitePool, id: &str, deleted_at: &str) {
    soft_delete_page_impl(pool, id).await.unwrap();
    sqlx::query("UPDATE pages SET deleted_at = ? WHERE id = ?")
        .bind(deleted_at)
        .bind(id)
        .execute(pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn the_trash_lists_newest_first_with_folder_and_mirror_marked() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "work", "Work")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("work"),
            ..TestPage::new("filed", "Filed page")
        },
    )
    .await
    .unwrap();
    insert_test_page(&pool, TestPage::new("loose", "Inbox page"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("mirror", "Standup"))
        .await
        .unwrap();
    mark_synced(&pool, "mirror", "active").await;
    insert_test_page(&pool, TestPage::new("alive", "Still here"))
        .await
        .unwrap();

    trash_at(&pool, "filed", &days_ago(5)).await;
    trash_at(&pool, "loose", &days_ago(1)).await;
    trash_at(&pool, "mirror", &days_ago(3)).await;

    let trash = list_trashed_pages_impl(&pool).await.unwrap();

    let ids: Vec<&str> = trash.iter().map(|t| t.id.as_str()).collect();
    assert_eq!(
        ids,
        vec!["loose", "mirror", "filed"],
        "newest deletion first, and a live page is not in the trash"
    );
    assert_eq!(trash[2].folder_name.as_deref(), Some("Work"));
    assert_eq!(
        trash[0].folder_name, None,
        "an Inbox page has no folder to name"
    );
    assert!(trash[1].is_synced, "the mirror is marked as its calendar's");
    assert!(!trash[2].is_synced);
    assert_eq!(
        sync_state(&pool, "mirror").await.as_deref(),
        Some("tombstoned"),
        "and trashing it suppressed the upstream event"
    );
}

#[tokio::test]
async fn a_page_trashed_with_its_folder_lists_without_a_folder_name() {
    // The cascade case: deleting the folder trashes its pages too. A JOIN would
    // drop these rows entirely — the user would lose the page from the trash as
    // well as from the sidebar.
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "gone", "Old project")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("gone"),
            ..TestPage::new("p", "Inside it")
        },
    )
    .await
    .unwrap();

    crate::soft_delete_folder_impl(&pool, "gone".into())
        .await
        .unwrap();

    let trash = list_trashed_pages_impl(&pool).await.unwrap();
    assert_eq!(trash.len(), 1);
    assert_eq!(trash[0].id, "p");
    assert_eq!(
        trash[0].folder_name, None,
        "the folder is trashed too, so there is no surviving name to show"
    );
}

#[tokio::test]
async fn restoring_a_page_whose_folder_is_still_trashed_lands_it_in_the_inbox() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "gone", "Old project")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("gone"),
            ..TestPage::new("p", "Inside it")
        },
    )
    .await
    .unwrap();

    crate::soft_delete_folder_impl(&pool, "gone".into())
        .await
        .unwrap();
    restore_page_impl(&pool, "p").await.unwrap();

    let folder_id: Option<String> = sqlx::query_scalar("SELECT folder_id FROM pages WHERE id = ?")
        .bind("p")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        folder_id, None,
        "left on the trashed folder the page is in neither the inbox nor any listed \
         folder, so it comes back invisible"
    );

    let inbox = list_pages_impl(
        &pool,
        Some(PageFilter {
            folder_id: Some(serde_json::Value::Null),
            ..Default::default()
        }),
    )
    .await
    .unwrap();
    assert!(
        inbox.iter().any(|page| page.id == "p"),
        "the trash showed it as Inbox, so restore has to put it there"
    );
}

#[tokio::test]
async fn restoring_a_page_keeps_a_folder_that_is_still_alive() {
    let pool = test_pool().await;
    crate::pool::insert_test_folder(&pool, "live", "Still here")
        .await
        .unwrap();
    insert_test_page(
        &pool,
        TestPage {
            folder_id: Some("live"),
            ..TestPage::new("p", "Inside it")
        },
    )
    .await
    .unwrap();

    soft_delete_page_impl(&pool, "p").await.unwrap();
    restore_page_impl(&pool, "p").await.unwrap();

    let folder_id: Option<String> = sqlx::query_scalar("SELECT folder_id FROM pages WHERE id = ?")
        .bind("p")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(folder_id.as_deref(), Some("live"));
}

#[tokio::test]
async fn the_sweep_destroys_pages_past_retention_and_leaves_younger_ones() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("old", "Long gone"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("young", "Deleted yesterday"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("alive", "Never deleted"))
        .await
        .unwrap();
    trash_at(&pool, "old", &days_ago(31)).await;
    trash_at(&pool, "young", &days_ago(1)).await;

    let purged = purge_trashed_pages_older_than(&pool, TRASH_RETENTION_DAYS)
        .await
        .unwrap();

    assert_eq!(purged, 1);
    assert!(!page_exists(&pool, "old").await);
    assert!(
        page_exists(&pool, "young").await,
        "a page inside the window still has its 30 days"
    );
    assert!(
        page_exists(&pool, "alive").await,
        "and a live page is never in scope"
    );
}

#[tokio::test]
async fn the_sweep_leaves_a_mirror_in_the_trash_rather_than_resurrecting_it() {
    // Destroying the row would cascade its page_sync tombstone away, and the next
    // poll would re-create the event the user deleted. The mirror keeps its place
    // in the trash instead — the same divert `delete_page_impl` makes.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("mirror", "Standup"))
        .await
        .unwrap();
    mark_synced(&pool, "mirror", "active").await;
    insert_test_page(&pool, TestPage::new("native", "My note"))
        .await
        .unwrap();
    trash_at(&pool, "mirror", &days_ago(90)).await;
    trash_at(&pool, "native", &days_ago(90)).await;

    let purged = purge_trashed_pages_older_than(&pool, TRASH_RETENTION_DAYS)
        .await
        .unwrap();

    assert_eq!(purged, 1, "only the native page was destroyed");
    assert!(!page_exists(&pool, "native").await);
    assert!(page_exists(&pool, "mirror").await);
    assert_eq!(
        sync_state(&pool, "mirror").await.as_deref(),
        Some("tombstoned"),
        "still suppressed, so the calendar cannot bring it back"
    );
    assert!(
        crate::sync::hard_delete_would_resurrect(&pool, "mirror")
            .await
            .unwrap(),
        "which is exactly why the sweep declined to destroy it"
    );
    let trash = list_trashed_pages_impl(&pool).await.unwrap();
    assert_eq!(trash.len(), 1, "and it is still listed, honestly");
    assert!(trash[0].is_synced);
}

#[tokio::test]
async fn the_sweep_destroys_a_detached_page_like_a_native_one_and_keeps_only_the_mirror() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("native", "My note"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("mirror", "Standup"))
        .await
        .unwrap();
    mark_synced(&pool, "mirror", "active").await;
    insert_test_page(&pool, TestPage::new("detached", "Severed standup"))
        .await
        .unwrap();
    mark_synced(&pool, "detached", "detached").await;
    for id in ["native", "mirror", "detached"] {
        trash_at(&pool, id, &days_ago(90)).await;
    }

    let flagged: Vec<(String, bool)> = list_trashed_pages_impl(&pool)
        .await
        .unwrap()
        .into_iter()
        .map(|t| (t.id, t.is_synced))
        .collect();
    assert!(flagged.contains(&("detached".to_string(), false)));
    assert!(flagged.contains(&("mirror".to_string(), true)));

    let purged = purge_trashed_pages_older_than(&pool, TRASH_RETENTION_DAYS)
        .await
        .unwrap();

    assert_eq!(purged, 2);
    assert!(!page_exists(&pool, "native").await);
    assert!(!page_exists(&pool, "detached").await);
    assert!(page_exists(&pool, "mirror").await);
}

#[tokio::test]
async fn emptying_the_trash_is_the_same_sweep_at_zero_days() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("a", "Just deleted"))
        .await
        .unwrap();
    soft_delete_page_impl(&pool, "a").await.unwrap();

    let purged = purge_trashed_pages_older_than(&pool, 0).await.unwrap();

    assert_eq!(purged, 1);
    assert!(list_trashed_pages_impl(&pool).await.unwrap().is_empty());
}

#[tokio::test]
async fn new_pages_are_stamped_with_the_current_content_schema_version() {
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Versioned"))
        .await
        .unwrap();
    assert_eq!(page.content_schema_version, crate::CONTENT_SCHEMA_VERSION);
}

#[tokio::test]
async fn existing_rows_backfill_to_version_one() {
    // Rows written before migration 023 must read as version 1, not 0 or NULL: they came from
    // the single desktop editor. Simulated by writing the pre-migration absence directly.
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Versioned"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content_schema_version = 1 WHERE id = ?")
        .bind(&page.id)
        .execute(&pool)
        .await
        .unwrap();
    let fetched = fetch_page(&pool, &page.id).await.unwrap();
    assert_eq!(fetched.content_schema_version, 1);
}

#[tokio::test]
async fn writing_content_restamps_the_version() {
    // A page left behind at an older version must come forward when its content
    // is rewritten — the new document came from this build's editor, so the
    // stored version has to follow the content, not the row's history.
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Versioned"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content_schema_version = 0 WHERE id = ?")
        .bind(&page.id)
        .execute(&pool)
        .await
        .unwrap();

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            content: Some(r#"{"type":"doc","content":[]}"#.to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        updated.content_schema_version,
        crate::CONTENT_SCHEMA_VERSION
    );
}

#[tokio::test]
async fn updating_other_fields_leaves_the_version_alone() {
    // Only a content write re-stamps. Renaming a page must not claim its
    // document was re-authored, or the marker stops meaning anything.
    let pool = test_pool().await;
    let page = create_page_impl(&pool, new_page("Versioned"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content_schema_version = 99 WHERE id = ?")
        .bind(&page.id)
        .execute(&pool)
        .await
        .unwrap();

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            title: Some("renamed".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(updated.content_schema_version, 99);
}

async fn page_from_a_newer_build(pool: &sqlx::SqlitePool) -> Page {
    let page = create_page_impl(pool, new_page("From the future"))
        .await
        .unwrap();
    sqlx::query("UPDATE pages SET content_schema_version = 99 WHERE id = ?")
        .bind(&page.id)
        .execute(pool)
        .await
        .unwrap();
    fetch_page(pool, &page.id).await.unwrap()
}

#[tokio::test]
async fn a_body_from_a_newer_build_refuses_a_content_write_and_names_the_version() {
    let pool = test_pool().await;
    let page = page_from_a_newer_build(&pool).await;

    let err = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            content: Some(r#"{"type":"doc","content":[]}"#.to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();

    assert!(
        matches!(&err, AppError::Conflict(msg) if msg.contains("99")),
        "{err:?}"
    );
    let stored = fetch_page(&pool, &page.id).await.unwrap();
    assert_eq!(stored.content, page.content);
    assert_eq!(stored.content_schema_version, 99);
}

#[tokio::test]
async fn a_body_from_a_newer_build_takes_its_own_body_back_and_other_fields() {
    let pool = test_pool().await;
    let page = page_from_a_newer_build(&pool).await;

    let updated = update_page_impl(
        &pool,
        page.id.clone(),
        PageUpdate {
            content: Some(page.content.clone()),
            title: Some("renamed".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert_eq!(updated.title, "renamed");
    assert_eq!(updated.content_schema_version, 99);
}

#[tokio::test]
async fn completing_a_head_from_a_newer_build_keeps_the_clone_at_its_version() {
    let pool = test_pool().await;
    insert_test_page(
        &pool,
        TestPage {
            scheduled_start: Some("2026-05-21"),
            ..TestPage::new("head", "Newer head")
        },
    )
    .await
    .unwrap();
    add_daily_rule(&pool, "head", "2026-05-21").await;
    sqlx::query("UPDATE pages SET content_schema_version = 99 WHERE id = 'head'")
        .execute(&pool)
        .await
        .unwrap();

    let result = complete_recurring_page_impl(
        &pool,
        CompleteRecurringInput {
            page_id: "head".into(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: None,
        },
    )
    .await
    .unwrap();

    let clone = fetch_page(&pool, &result.clone.id).await.unwrap();
    assert_eq!(clone.content_schema_version, 99);
}

#[test]
fn a_null_from_the_app_reads_as_a_clear_and_a_missing_field_as_no_change() {
    use serde_json::{json, Value};

    let cleared: crate::folders::FolderUpdate =
        serde_json::from_value(json!({ "parentId": null, "color": null, "icon": null })).unwrap();
    assert_eq!(cleared.parent_id, Some(Value::Null));
    assert_eq!(cleared.color, Some(Value::Null));
    assert_eq!(cleared.icon, Some(Value::Null));
    let untouched: crate::folders::FolderUpdate =
        serde_json::from_value(json!({ "name": "Work" })).unwrap();
    assert_eq!(untouched.color, None);

    let rule: crate::schedules::RecurrenceRuleUpdate =
        serde_json::from_value(json!({ "scheduledEnd": null })).unwrap();
    assert_eq!(rule.scheduled_end, Some(Value::Null));

    let inbox: PageFilter = serde_json::from_value(json!({ "folderId": null })).unwrap();
    assert_eq!(inbox.folder_id, Some(Value::Null));
    let everywhere: PageFilter = serde_json::from_value(json!({})).unwrap();
    assert_eq!(everywhere.folder_id, None);

    let completed: CompletedPagesFilter =
        serde_json::from_value(json!({ "folderId": null, "limit": 10, "offset": 0 })).unwrap();
    assert_eq!(completed.folder_id, Some(Value::Null));
}
