use crate::pool::{insert_test_page, test_pool, TestPage};
use crate::{AppError, NewRecurrenceRule, SplitSeriesInput};

async fn series(pool: &sqlx::SqlitePool, rrule: &str, start: &str) -> String {
    insert_test_page(
        pool,
        TestPage {
            content_text: "agenda",
            tags_json: r#"["work"]"#,
            scheduled_start: Some(start),
            ..TestPage::new("head", "Standup")
        },
    )
    .await
    .unwrap();

    crate::create_recurrence_rule_impl(
        pool,
        NewRecurrenceRule {
            page_id: "head".into(),
            rrule: rrule.into(),
            rrule_exdates: vec![],
            scheduled_start: start.into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap()
    .id
}

fn split_at(rule_id: &str, original_date: &str, start: &str) -> SplitSeriesInput {
    SplitSeriesInput {
        rule_id: rule_id.into(),
        original_date: original_date.into(),
        scheduled_start: start.into(),
        scheduled_end: None,
        timezone: "America/Los_Angeles".into(),
    }
}

async fn dates_held(pool: &sqlx::SqlitePool, table: &str, page_id: &str) -> Vec<String> {
    // sql-ok: the table name is a test constant
    sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT occurrence_date FROM {table} WHERE page_id = ? ORDER BY occurrence_date"
    )))
    .bind(page_id)
    .fetch_all(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn the_series_ends_the_day_before_and_a_copy_repeats_from_the_moved_date() {
    let pool = test_pool().await;
    let rule_id = series(&pool, "FREQ=DAILY", "2099-05-01T09:00:00").await;
    crate::create_page_reminder(&pool, "head", 10)
        .await
        .unwrap();

    let result = crate::split_series_impl(
        &pool,
        split_at(&rule_id, "2099-05-10", "2099-05-10T10:00:00"),
    )
    .await
    .unwrap();

    assert_eq!(result.ended_rule.rrule, "FREQ=DAILY;UNTIL=20990509T235959");
    assert_eq!(result.rest_rule.rrule, "FREQ=DAILY");
    assert_eq!(result.rest_rule.scheduled_start, "2099-05-10T10:00:00");
    assert_eq!(result.rest_rule.page_id, result.page.id);

    assert_eq!(result.page.title, "Standup");
    assert_eq!(result.page.tags, vec!["work".to_string()]);
    assert_eq!(result.page.status, "not_started");
    assert_eq!(
        result.page.scheduled_start.as_deref(),
        Some("2099-05-10T10:00:00")
    );

    let head = crate::get_page(&pool, "head").await.unwrap().unwrap();
    let copy = crate::get_page(&pool, &result.page.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(copy.content, head.content);
    assert_eq!(head.scheduled_start.as_deref(), Some("2099-05-01T09:00:00"));

    let reminders = crate::list_page_reminders(&pool, &result.page.id)
        .await
        .unwrap();
    assert_eq!(
        reminders
            .iter()
            .map(|r| r.minutes_before)
            .collect::<Vec<_>>(),
        vec![10]
    );
}

#[tokio::test]
async fn ticks_and_skips_from_the_split_on_follow_the_rest() {
    let pool = test_pool().await;
    let rule_id = series(&pool, "FREQ=DAILY", "2099-05-01").await;
    for (table, date) in [
        ("completed_set", "2099-05-03"),
        ("completed_set", "2099-05-12"),
        ("skip_set", "2099-05-11"),
    ] {
        let sql = match table {
            "completed_set" => {
                "INSERT INTO completed_set (page_id, occurrence_date, clone_id) VALUES ('head', ?, 'c')"
            }
            _ => "INSERT INTO skip_set (page_id, occurrence_date) VALUES ('head', ?)",
        };
        sqlx::query(sql).bind(date).execute(&pool).await.unwrap();
    }

    let result = crate::split_series_impl(&pool, split_at(&rule_id, "2099-05-10", "2099-05-10"))
        .await
        .unwrap();

    assert_eq!(
        dates_held(&pool, "completed_set", "head").await,
        ["2099-05-03"]
    );
    assert_eq!(
        dates_held(&pool, "completed_set", &result.page.id).await,
        ["2099-05-12"]
    );
    assert_eq!(
        dates_held(&pool, "skip_set", &result.page.id).await,
        ["2099-05-11"]
    );
}

#[tokio::test]
async fn a_weekly_series_moved_to_another_weekday_repeats_on_that_day() {
    let pool = test_pool().await;
    // 2099-06-01 is a Monday.
    let rule_id = series(&pool, "FREQ=WEEKLY;BYDAY=MO", "2099-06-01T09:00:00").await;

    let result = crate::split_series_impl(
        &pool,
        split_at(&rule_id, "2099-06-15", "2099-06-16T09:00:00"),
    )
    .await
    .unwrap();

    assert_eq!(
        result.ended_rule.rrule,
        "FREQ=WEEKLY;BYDAY=MO;UNTIL=20990614T235959"
    );
    assert_eq!(result.rest_rule.rrule, "FREQ=WEEKLY;INTERVAL=1;BYDAY=TU");
    assert_eq!(
        result.page.scheduled_start.as_deref(),
        Some("2099-06-16T09:00:00")
    );
}

#[tokio::test]
async fn a_date_moved_earlier_splits_where_it_lands() {
    let pool = test_pool().await;
    let rule_id = series(&pool, "FREQ=DAILY", "2099-05-01").await;

    let result = crate::split_series_impl(&pool, split_at(&rule_id, "2099-05-10", "2099-05-08"))
        .await
        .unwrap();

    assert_eq!(result.ended_rule.rrule, "FREQ=DAILY;UNTIL=20990507T235959");
}

#[tokio::test]
async fn the_first_date_is_left_to_all_dates() {
    let pool = test_pool().await;
    let rule_id = series(&pool, "FREQ=DAILY", "2099-05-01").await;

    let err = crate::split_series_impl(&pool, split_at(&rule_id, "2099-05-01", "2099-05-02"))
        .await
        .unwrap_err();

    assert!(matches!(err, AppError::Invalid(_)), "{err:?}");
}
