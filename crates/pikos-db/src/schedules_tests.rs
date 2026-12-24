use super::*;
use crate::pool::{insert_test_page, test_pool, TestPage};

/// Runs the denorm refresh on a connection, dropped before returning so the single-connection
/// pool stays free.
async fn refresh_denorm_at(pool: &sqlx::SqlitePool, page_id: &str, now: &str) {
    let mut conn = pool.acquire().await.unwrap();
    refresh_schedule_denorm_at(&mut conn, page_id, now)
        .await
        .unwrap();
}

async fn page_denorm(pool: &sqlx::SqlitePool, id: &str) -> (Option<String>, Option<String>) {
    let row: (Option<String>, Option<String>) =
        sqlx::query_as("SELECT scheduled_start, scheduled_end FROM pages WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await
            .unwrap();
    row
}

fn future_start() -> String {
    // 30 days ahead — comfortably "upcoming" regardless of test clock skew.
    let dt = chrono::Utc::now() + chrono::Duration::days(30);
    dt.format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn past_start() -> String {
    let dt = chrono::Utc::now() - chrono::Duration::days(30);
    dt.format("%Y-%m-%dT%H:%M:%S").to_string()
}

#[tokio::test]
async fn create_schedule_sets_page_denorm() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    let start = future_start();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: start.clone(),
            scheduled_end: Some(format!("{start}+01:00")),
            timezone: Some("UTC".into()),
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let (denorm_start, _) = page_denorm(&pool, "p1").await;
    assert_eq!(denorm_start.as_deref(), Some(start.as_str()));
}

#[tokio::test]
async fn earliest_upcoming_wins_denorm() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    let later = {
        let dt = chrono::Utc::now() + chrono::Duration::days(60);
        dt.format("%Y-%m-%dT%H:%M:%S").to_string()
    };
    let sooner = future_start();

    // Insert later first to prove ordering, not insert-order, drives denorm.
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: later.clone(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: sooner.clone(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let (denorm_start, _) = page_denorm(&pool, "p1").await;
    assert_eq!(denorm_start.as_deref(), Some(sooner.as_str()));
}

#[tokio::test]
async fn falls_back_to_past_when_no_upcoming() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    let past = past_start();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: past.clone(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let (denorm_start, _) = page_denorm(&pool, "p1").await;
    assert_eq!(
        denorm_start.as_deref(),
        Some(past.as_str()),
        "with no upcoming schedule, denorm should fall back to most-recent past"
    );
}

#[tokio::test]
async fn rule_id_rows_are_excluded_from_denorm() {
    // Override rows must not feed the denorm, which tracks explicit schedules only.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Recurring head"))
        .await
        .unwrap();

    let now = now_iso();
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, rrule_exdates, scheduled_start, timezone, created_at)
         VALUES ('rule1', 'p1', 'FREQ=DAILY', '[]', ?, 'UTC', ?)",
    )
    .bind(future_start())
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();

    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: future_start(),
            scheduled_end: None,
            timezone: Some("UTC".into()),
            rule_id: Some("rule1".into()),
            original_date: Some(future_start()),
        },
    )
    .await
    .unwrap();

    let (denorm_start, _) = page_denorm(&pool, "p1").await;
    assert!(
        denorm_start.is_none(),
        "rule_id-tagged row should not feed denorm, got {denorm_start:?}"
    );
}

#[tokio::test]
async fn all_day_today_outranks_future_timed_in_denorm() {
    // A bare date lex-compared against a timed "now" would classify an all-day event today as
    // past and let a future timed event win the denorm.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    for start in ["2026-05-28", "2026-05-29T09:00:00"] {
        create_page_schedule_impl(
            &pool,
            NewPageSchedule {
                page_id: "p1".into(),
                scheduled_start: start.into(),
                scheduled_end: None,
                timezone: None,
                rule_id: None,
                original_date: None,
            },
        )
        .await
        .unwrap();
    }

    refresh_denorm_at(&pool, "p1", "2026-05-28T12:00:00").await;
    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some("2026-05-28"),
        "today's all-day event should win over tomorrow's timed event"
    );
}

#[tokio::test]
async fn denorm_split_follows_the_passed_local_now() {
    // Classification tracks the local comparator passed in, not SQLite's UTC strftime('now').
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    for start in ["2026-05-28T09:00:00", "2026-05-28T17:00:00"] {
        create_page_schedule_impl(
            &pool,
            NewPageSchedule {
                page_id: "p1".into(),
                scheduled_start: start.into(),
                scheduled_end: None,
                timezone: None,
                rule_id: None,
                original_date: None,
            },
        )
        .await
        .unwrap();
    }

    refresh_denorm_at(&pool, "p1", "2026-05-28T12:00:00").await;
    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some("2026-05-28T17:00:00")
    );

    refresh_denorm_at(&pool, "p1", "2026-05-28T08:00:00").await;
    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some("2026-05-28T09:00:00")
    );

    // 20:00: both past; the earliest in the past bucket, 09:00, wins.
    refresh_denorm_at(&pool, "p1", "2026-05-28T20:00:00").await;
    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some("2026-05-28T09:00:00")
    );
}

#[tokio::test]
async fn list_page_schedules_excludes_trashed_page() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: future_start(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        list_page_schedules_impl(&pool, "p1").await.unwrap().len(),
        1
    );

    crate::pages::soft_delete_page_impl(&pool, "p1")
        .await
        .unwrap();
    assert!(
        list_page_schedules_impl(&pool, "p1")
            .await
            .unwrap()
            .is_empty(),
        "a trashed page's schedules must not leak via the per-page list"
    );
}

#[tokio::test]
async fn delete_schedule_clears_or_falls_back() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    let first = future_start();
    let s1 = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: first.clone(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let later = {
        let dt = chrono::Utc::now() + chrono::Duration::days(60);
        dt.format("%Y-%m-%dT%H:%M:%S").to_string()
    };
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: later.clone(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some(first.as_str())
    );

    delete_page_schedule_impl(&pool, s1.id.clone())
        .await
        .unwrap();
    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some(later.as_str())
    );

    let remaining_id: String =
        sqlx::query_scalar("SELECT id FROM page_schedules WHERE page_id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    delete_page_schedule_impl(&pool, remaining_id)
        .await
        .unwrap();
    let (denorm_start, denorm_end) = page_denorm(&pool, "p1").await;
    assert!(denorm_start.is_none() && denorm_end.is_none());
}

#[tokio::test]
async fn update_start_refreshes_denorm() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();

    let original = future_start();
    let s = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: original,
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let moved = {
        let dt = chrono::Utc::now() + chrono::Duration::days(90);
        dt.format("%Y-%m-%dT%H:%M:%S").to_string()
    };
    update_page_schedule_impl(
        &pool,
        s.id.clone(),
        PageScheduleUpdate {
            scheduled_start: Some(moved.clone()),
            scheduled_end: None,
            status: None,
        },
    )
    .await
    .unwrap();

    assert_eq!(
        page_denorm(&pool, "p1").await.0.as_deref(),
        Some(moved.as_str())
    );
}

#[tokio::test]
async fn an_update_sent_with_a_null_end_clears_the_end() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    let s = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-10-26".into(),
            scheduled_end: Some("2026-10-26".into()),
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let moved: PageScheduleUpdate = serde_json::from_value(serde_json::json!({
        "scheduledStart": "2026-10-27",
        "scheduledEnd": null,
    }))
    .unwrap();
    update_page_schedule_impl(&pool, s.id, moved).await.unwrap();

    assert_eq!(
        page_denorm(&pool, "p1").await,
        (Some("2026-10-27".to_string()), None)
    );
}

#[tokio::test]
async fn update_clears_reminder_log_when_start_changes() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    let s = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: future_start(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let now = now_iso();
    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at)
         VALUES ('n1', 'p1', ?1, 'reminder', ?2), ('n3', 'p1', ?1 || '#10', 'reminder', ?2)",
    )
    .bind(&s.id)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();
    // An unrelated overdue entry must not be cleared.
    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at)
         VALUES ('n2', 'p1', ?, 'overdue', ?)",
    )
    .bind(&s.id)
    .bind(&now)
    .execute(&pool)
    .await
    .unwrap();

    update_page_schedule_impl(
        &pool,
        s.id.clone(),
        PageScheduleUpdate {
            scheduled_start: Some(future_start()),
            scheduled_end: None,
            status: None,
        },
    )
    .await
    .unwrap();

    let reminders: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notification_log WHERE type = 'reminder'
         AND (schedule_id = ?1 OR schedule_id LIKE ?1 || '#%')",
    )
    .bind(&s.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    let overdues: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notification_log WHERE schedule_id = ? AND type = 'overdue'",
    )
    .bind(&s.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(reminders, 0, "reminder log not cleared");
    assert_eq!(overdues, 1, "overdue log incorrectly cleared");
}

#[tokio::test]
async fn moving_a_schedule_re_arms_a_fired_explicit_reminder() {
    // Uses the real dedup key: the scheduler logs whatever `due_*` returns, so a self-seeded key
    // can pass while the reminder never re-fires.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Task"))
        .await
        .unwrap();
    let s = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-05-25T09:10:00".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
         VALUES ('r1', 'p1', 10, '2026-05-01T00:00:00')",
    )
    .execute(&pool)
    .await
    .unwrap();

    let fired = crate::notification_log::due_explicit_reminders(
        &pool,
        &crate::notification_log::ReminderWindow::for_test(
            "2026-05-25T09:00:00".parse().unwrap(),
            "2026-05-25T09:00:00"
                .parse::<chrono::NaiveDateTime>()
                .unwrap()
                .and_utc(),
        ),
    )
    .await
    .unwrap();
    assert_eq!(fired.len(), 1);
    crate::notification_log::log_reminder_fired(
        &pool,
        &fired[0].page_id,
        &fired[0].schedule_id,
        "2026-05-25 09:00:00",
    )
    .await
    .unwrap();

    update_page_schedule_impl(
        &pool,
        s.id.clone(),
        PageScheduleUpdate {
            scheduled_start: Some("2026-05-25T11:10:00".into()),
            scheduled_end: None,
            status: None,
        },
    )
    .await
    .unwrap();

    let due = crate::notification_log::due_explicit_reminders(
        &pool,
        &crate::notification_log::ReminderWindow::for_test(
            "2026-05-25T11:00:00".parse().unwrap(),
            "2026-05-25T11:00:00"
                .parse::<chrono::NaiveDateTime>()
                .unwrap()
                .and_utc(),
        ),
    )
    .await
    .unwrap();
    assert_eq!(due.len(), 1, "moved event's reminder never re-armed");
    assert_eq!(due[0].schedule_id, fired[0].schedule_id);
}

fn new_rule(page_id: &str, scheduled_start: &str) -> NewRecurrenceRule {
    NewRecurrenceRule {
        page_id: page_id.into(),
        rrule: "FREQ=WEEKLY;BYDAY=MO".into(),
        rrule_exdates: vec![],
        scheduled_start: scheduled_start.into(),
        scheduled_end: None,
        timezone: "UTC".into(),
    }
}

#[tokio::test]
async fn list_page_schedules_returns_in_chronological_order() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "P1"))
        .await
        .unwrap();

    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-05-22T09:00:00".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-05-20T09:00:00".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let schedules = list_page_schedules_impl(&pool, "p1").await.unwrap();
    assert_eq!(schedules.len(), 2);
    assert_eq!(schedules[0].scheduled_start, "2026-05-20T09:00:00");
    assert_eq!(schedules[1].scheduled_start, "2026-05-22T09:00:00");
}

/// Inserts a bare recurrence rule (FK target for override rows).
async fn insert_test_rule(pool: &sqlx::SqlitePool, id: &str, page_id: &str) {
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, rrule_exdates, scheduled_start, timezone, created_at)
         VALUES (?, ?, 'FREQ=WEEKLY;BYDAY=MO', '[]', '2026-05-04T09:00:00', 'UTC', '2026-01-01T00:00:00')",
    )
    .bind(id)
    .bind(page_id)
    .execute(pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn list_page_schedules_for_rules_excludes_soft_deleted_pages() {
    let pool = test_pool().await;
    for id in ["alive", "dead"] {
        insert_test_page(&pool, TestPage::new(id, id))
            .await
            .unwrap();
        insert_test_rule(&pool, &format!("rule-{id}"), id).await;
        create_page_schedule_impl(
            &pool,
            NewPageSchedule {
                page_id: id.into(),
                scheduled_start: "2026-05-11T10:00:00".into(),
                scheduled_end: None,
                timezone: None,
                rule_id: Some(format!("rule-{id}")),
                original_date: Some("2026-05-11T09:00:00".into()),
            },
        )
        .await
        .unwrap();
    }

    sqlx::query("UPDATE pages SET deleted_at = datetime('now') WHERE id = 'dead'")
        .execute(&pool)
        .await
        .unwrap();

    let rows =
        list_page_schedules_for_rules_impl(&pool, &["rule-alive".into(), "rule-dead".into()])
            .await
            .unwrap();
    assert_eq!(
        rows.len(),
        1,
        "soft-deleted page's override must be filtered"
    );
    assert_eq!(rows[0].page_id, "alive");
}

#[tokio::test]
async fn list_page_schedules_for_rules_returns_moved_override_regardless_of_position() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "P1"))
        .await
        .unwrap();
    insert_test_rule(&pool, "rule-a", "p1").await;

    // Both overrides must return, even one moved months out, since the calendar excludes the
    // original slot. The plain block is filtered out.
    for (original, moved) in [
        ("2026-05-11T09:00:00", "2026-05-11T11:00:00"),
        ("2026-05-18T09:00:00", "2026-09-01T11:00:00"),
    ] {
        create_page_schedule_impl(
            &pool,
            NewPageSchedule {
                page_id: "p1".into(),
                scheduled_start: moved.into(),
                scheduled_end: None,
                timezone: None,
                rule_id: Some("rule-a".into()),
                original_date: Some(original.into()),
            },
        )
        .await
        .unwrap();
    }
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-05-04T10:00:00".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();

    let rows = list_page_schedules_for_rules_impl(&pool, &["rule-a".into()])
        .await
        .unwrap();
    let originals: Vec<_> = rows
        .iter()
        .filter_map(|r| r.original_date.clone())
        .collect();
    assert_eq!(originals, ["2026-05-11T09:00:00", "2026-05-18T09:00:00"]);
}

#[tokio::test]
async fn update_page_schedule_clears_end_when_null_passed() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "P1"))
        .await
        .unwrap();

    let s = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-05-21T09:00:00".into(),
            scheduled_end: Some("2026-05-21T10:00:00".into()),
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    assert_eq!(s.scheduled_end.as_deref(), Some("2026-05-21T10:00:00"));

    let updated = update_page_schedule_impl(
        &pool,
        s.id.clone(),
        PageScheduleUpdate {
            scheduled_end: Some(serde_json::Value::Null),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert!(
        updated.scheduled_end.is_none(),
        "Value::Null clears scheduled_end"
    );
}

#[tokio::test]
async fn create_and_get_recurrence_rule_round_trip() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Habit"))
        .await
        .unwrap();

    let created = create_recurrence_rule_impl(&pool, new_rule("p1", "2026-05-21"))
        .await
        .unwrap();
    assert_eq!(created.page_id, "p1");
    assert_eq!(created.rrule, "FREQ=WEEKLY;BYDAY=MO");
    assert_eq!(created.scheduled_start, "2026-05-21");

    let fetched = get_recurrence_rule_impl(&pool, "p1").await.unwrap();
    assert!(fetched.is_some());
    assert_eq!(fetched.unwrap().id, created.id);
}

#[tokio::test]
async fn update_recurrence_rule_applies_partial_changes() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Habit"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(&pool, new_rule("p1", "2026-05-21"))
        .await
        .unwrap();

    let updated = update_recurrence_rule_impl(
        &pool,
        rule.id.clone(),
        RecurrenceRuleUpdate {
            rrule: Some("FREQ=DAILY".into()),
            rrule_exdates: Some(vec!["2026-05-25".into()]),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    assert_eq!(updated.rrule, "FREQ=DAILY");
    assert_eq!(updated.rrule_exdates, vec!["2026-05-25".to_string()]);
    assert_eq!(updated.scheduled_start, "2026-05-21", "unchanged field");
}

#[tokio::test]
async fn delete_recurrence_rule_cascades_to_generated_schedules() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Habit"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(&pool, new_rule("p1", "2026-05-21"))
        .await
        .unwrap();
    for date in ["2026-05-21", "2026-05-28"] {
        create_page_schedule_impl(
            &pool,
            NewPageSchedule {
                page_id: "p1".into(),
                scheduled_start: format!("{date}T09:00:00"),
                scheduled_end: None,
                timezone: None,
                rule_id: Some(rule.id.clone()),
                original_date: Some(date.into()),
            },
        )
        .await
        .unwrap();
    }

    delete_recurrence_rule_impl(&pool, &rule.id).await.unwrap();

    let remaining_rules = list_recurrence_rules_impl(&pool).await.unwrap();
    assert_eq!(remaining_rules.len(), 0);

    let remaining_schedules: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM page_schedules WHERE rule_id = ?")
            .bind(&rule.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        remaining_schedules, 0,
        "page_schedules with this rule_id must cascade-delete"
    );
}

#[tokio::test]
async fn delete_recurrence_rule_keeps_the_date_of_a_page_created_repeating() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Yoga"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
            scheduled_end: Some("2099-03-16T08:00:00".into()),
            ..new_rule("p1", "2099-03-16T07:00:00")
        },
    )
    .await
    .unwrap();

    delete_recurrence_rule_impl(&pool, &rule.id).await.unwrap();

    assert_eq!(
        page_denorm(&pool, "p1").await,
        (
            Some("2099-03-16T07:00:00".into()),
            Some("2099-03-16T08:00:00".into())
        )
    );
    let schedules = list_page_schedules_impl(&pool, "p1").await.unwrap();
    assert_eq!(schedules.len(), 1);
    assert_eq!(schedules[0].scheduled_start, "2099-03-16T07:00:00");
    assert_eq!(schedules[0].rule_id, None);
}

#[tokio::test]
async fn stopping_a_repeat_again_re_arms_a_reminder_fired_for_the_date_it_left_before() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Yoga"))
        .await
        .unwrap();
    let first = create_recurrence_rule_impl(&pool, new_rule("p1", "2099-03-16T07:00:00"))
        .await
        .unwrap();
    delete_recurrence_rule_impl(&pool, &first.id).await.unwrap();
    let left = list_page_schedules_impl(&pool, "p1").await.unwrap();
    sqlx::query(
        "INSERT INTO notification_log (id, page_id, schedule_id, type, fired_at)
         VALUES ('n1', 'p1', ?, 'reminder', '2099-03-16T06:45:00Z')",
    )
    .bind(&left[0].id)
    .execute(&pool)
    .await
    .unwrap();
    delete_page_schedule_impl(&pool, left[0].id.clone())
        .await
        .unwrap();

    let second = create_recurrence_rule_impl(&pool, new_rule("p1", "2099-03-23T07:00:00"))
        .await
        .unwrap();
    delete_recurrence_rule_impl(&pool, &second.id)
        .await
        .unwrap();

    let fired: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM notification_log")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(fired, 0);
}

/// Dates a page on 2099-03-16, logs the reminder for that date as fired, sets the page repeating,
/// and returns the rule's id.
async fn reminded_once_then_set_repeating(pool: &sqlx::SqlitePool) -> String {
    insert_test_page(pool, TestPage::new("p1", "Yoga"))
        .await
        .unwrap();
    let own = create_page_schedule_impl(
        pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2099-03-16T07:00:00".into(),
            scheduled_end: None,
            timezone: None,
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    crate::notification_log::log_reminder_fired(pool, "p1", &own.id, "2099-03-16 07:00:00")
        .await
        .unwrap();

    create_recurrence_rule_impl(pool, new_rule("p1", "2099-03-16T07:00:00"))
        .await
        .unwrap()
        .id
}

async fn reminders_due_at(
    pool: &sqlx::SqlitePool,
    at: &str,
) -> Vec<crate::notification_log::DueReminder> {
    let at: chrono::NaiveDateTime = at.parse().unwrap();
    crate::notification_log::due_default_reminders(
        pool,
        0,
        &crate::notification_log::ReminderWindow::for_test(at, at.and_utc()),
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn stopping_a_repeat_reminds_for_the_date_it_had_reached() {
    let pool = test_pool().await;
    let rule_id = reminded_once_then_set_repeating(&pool).await;
    sqlx::query("UPDATE pages SET scheduled_start = '2099-03-23T07:00:00' WHERE id = 'p1'")
        .execute(&pool)
        .await
        .unwrap();

    delete_recurrence_rule_impl(&pool, &rule_id).await.unwrap();

    assert_eq!(
        reminders_due_at(&pool, "2099-03-23T07:00:00").await.len(),
        1
    );
}

#[tokio::test]
async fn stopping_a_repeat_that_never_moved_does_not_remind_twice() {
    let pool = test_pool().await;
    let rule_id = reminded_once_then_set_repeating(&pool).await;

    delete_recurrence_rule_impl(&pool, &rule_id).await.unwrap();

    assert_eq!(
        reminders_due_at(&pool, "2099-03-16T07:00:00").await.len(),
        0
    );
}

#[tokio::test]
async fn list_recurrence_rules_skips_soft_deleted_pages() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("alive", "Alive"))
        .await
        .unwrap();
    insert_test_page(&pool, TestPage::new("dead", "Dead"))
        .await
        .unwrap();
    create_recurrence_rule_impl(&pool, new_rule("alive", "2026-05-21"))
        .await
        .unwrap();
    create_recurrence_rule_impl(&pool, new_rule("dead", "2026-05-21"))
        .await
        .unwrap();

    sqlx::query("UPDATE pages SET deleted_at = datetime('now') WHERE id = 'dead'")
        .execute(&pool)
        .await
        .unwrap();

    let rules = list_recurrence_rules_impl(&pool).await.unwrap();
    assert_eq!(rules.len(), 1);
    assert_eq!(rules[0].page_id, "alive");
}

#[tokio::test]
async fn exdate_merge_ops_preserve_interleaved_writes() {
    // Skip A, another writer lands B inside the undo-toast window, undo A. The undo must remove
    // only A: restoring the array captured at skip time would erase B and resurrect its occurrence.
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("head", "Series"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-10".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();

    let after_skip = add_rule_exdates_impl(
        &pool,
        rule.id.clone(),
        vec!["2026-06-10".into(), "2026-06-10".into()],
    )
    .await
    .unwrap();
    assert_eq!(
        after_skip.rrule_exdates,
        vec!["2026-06-10".to_string()],
        "duplicate adds dedup"
    );

    add_rule_exdates_impl(&pool, rule.id.clone(), vec!["2026-06-11".into()])
        .await
        .unwrap();

    let after_undo = remove_rule_exdate_impl(&pool, rule.id.clone(), "2026-06-10".into())
        .await
        .unwrap();
    assert_eq!(
        after_undo.rrule_exdates,
        vec!["2026-06-11".to_string()],
        "undo removes only its own date — the interleaved exdate survives"
    );
}

#[tokio::test]
async fn exdate_ops_refuse_a_stored_list_that_is_not_json_rather_than_replace_it() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("head", "Series"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
            page_id: "head".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-06-10".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap();
    let damaged = "[\"2026-06-10\",";
    sqlx::query("UPDATE page_recurrence_rules SET rrule_exdates = ? WHERE id = ?")
        .bind(damaged)
        .bind(&rule.id)
        .execute(&pool)
        .await
        .unwrap();

    let add_err = add_rule_exdates_impl(&pool, rule.id.clone(), vec!["2026-06-11".into()])
        .await
        .unwrap_err();
    let remove_err = remove_rule_exdate_impl(&pool, rule.id.clone(), "2026-06-12".into())
        .await
        .unwrap_err();
    for err in [add_err, remove_err] {
        let AppError::Internal(why) = err else {
            panic!("expected Internal, got {err:?}");
        };
        assert!(
            why.contains(&rule.id) && why.contains("rrule_exdates"),
            "{why}"
        );
    }

    let stored: String =
        sqlx::query_scalar("SELECT rrule_exdates FROM page_recurrence_rules WHERE id = ?")
            .bind(&rule.id)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(stored, damaged, "the stored list is left for repair");
}

#[tokio::test]
async fn exdate_ops_error_on_missing_rule() {
    let pool = test_pool().await;
    let add_err = add_rule_exdates_impl(&pool, "missing".into(), vec!["2026-06-10".into()])
        .await
        .unwrap_err();
    assert!(matches!(add_err, AppError::NotFound(_)));
    let remove_err = remove_rule_exdate_impl(&pool, "missing".into(), "2026-06-10".into())
        .await
        .unwrap_err();
    assert!(matches!(remove_err, AppError::NotFound(_)));
}

async fn synced_page(pool: &sqlx::SqlitePool, id: &str) {
    insert_test_page(pool, TestPage::new(id, "Synced event"))
        .await
        .unwrap();
    crate::pool::insert_test_page_sync(pool, id, "active")
        .await
        .unwrap();
}

#[tokio::test]
async fn schedule_writers_reject_a_synced_page() {
    let pool = test_pool().await;
    synced_page(&pool, "p").await;

    let created = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p".into(),
            scheduled_start: "2026-07-01T09:00:00".into(),
            scheduled_end: None,
            timezone: Some("America/Los_Angeles".into()),
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap_err();
    assert!(
        matches!(created, AppError::Conflict(_)),
        "create_page_schedule locked"
    );
}

#[tokio::test]
async fn recurrence_writers_reject_a_synced_page() {
    let pool = test_pool().await;
    synced_page(&pool, "p").await;

    let created = create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
            page_id: "p".into(),
            rrule: "FREQ=DAILY".into(),
            rrule_exdates: vec![],
            scheduled_start: "2026-07-01T09:00:00".into(),
            scheduled_end: None,
            timezone: "America/Los_Angeles".into(),
        },
    )
    .await
    .unwrap_err();
    assert!(
        matches!(created, AppError::Conflict(_)),
        "create_recurrence_rule locked"
    );
}

#[tokio::test]
async fn update_and_delete_schedule_reject_when_page_becomes_synced() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Event"))
        .await
        .unwrap();
    let sched = create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p".into(),
            scheduled_start: "2026-07-01T09:00:00".into(),
            scheduled_end: None,
            timezone: Some("America/Los_Angeles".into()),
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    crate::pool::insert_test_page_sync(&pool, "p", "active")
        .await
        .unwrap();

    let updated = update_page_schedule_impl(
        &pool,
        sched.id.clone(),
        PageScheduleUpdate {
            scheduled_start: Some("2026-07-02T09:00:00".into()),
            scheduled_end: None,
            status: None,
        },
    )
    .await
    .unwrap_err();
    assert!(matches!(updated, AppError::Conflict(_)));

    let deleted = delete_page_schedule_impl(&pool, sched.id)
        .await
        .unwrap_err();
    assert!(matches!(deleted, AppError::Conflict(_)));
}

#[tokio::test]
async fn recurrence_mutation_and_skip_reject_when_page_is_synced() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p", "Recurring event"))
        .await
        .unwrap();
    let rule = create_recurrence_rule_impl(
        &pool,
        NewRecurrenceRule {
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
    crate::pool::insert_test_page_sync(&pool, "p", "active")
        .await
        .unwrap();

    let edit = update_recurrence_rule_impl(
        &pool,
        rule.id.clone(),
        RecurrenceRuleUpdate {
            rrule: Some("FREQ=DAILY".into()),
            ..Default::default()
        },
    )
    .await
    .unwrap_err();
    assert!(
        matches!(edit, AppError::Conflict(_)),
        "edit recurrence locked"
    );

    let skip = add_rule_exdates_impl(&pool, rule.id.clone(), vec!["2026-07-13".into()])
        .await
        .unwrap_err();
    assert!(
        matches!(skip, AppError::Conflict(_)),
        "skip occurrence locked"
    );

    let unskip = remove_rule_exdate_impl(&pool, rule.id.clone(), "2026-07-13".into())
        .await
        .unwrap_err();
    assert!(matches!(unskip, AppError::Conflict(_)), "undo-skip locked");

    let del = delete_recurrence_rule_impl(&pool, &rule.id)
        .await
        .unwrap_err();
    assert!(
        matches!(del, AppError::Conflict(_)),
        "delete recurrence locked"
    );
}

async fn order_start(pool: &sqlx::SqlitePool, page_id: &str) -> Option<String> {
    sqlx::query_scalar("SELECT order_start FROM pages WHERE id = ?")
        .bind(page_id)
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn order_start_reads_a_time_as_a_full_wall_clock_and_all_day_as_the_end_of_its_day() {
    let pool = test_pool().await;
    for (id, start) in [
        ("all-day", Some("2026-06-15")),
        ("minutes", Some("2026-06-15T09:30")),
        ("seconds", Some("2026-06-15T09:30:15")),
        ("midnight", Some("2026-06-15T00:00:00")),
        ("none", None),
    ] {
        let mut page = TestPage::new(id, id);
        page.scheduled_start = start;
        insert_test_page(&pool, page).await.unwrap();
    }
    assert_eq!(
        order_start(&pool, "all-day").await.as_deref(),
        Some("2026-06-15T24:00:00")
    );
    assert_eq!(
        order_start(&pool, "minutes").await.as_deref(),
        Some("2026-06-15T09:30:00")
    );
    assert_eq!(
        order_start(&pool, "seconds").await.as_deref(),
        Some("2026-06-15T09:30:15")
    );
    assert_eq!(
        order_start(&pool, "midnight").await.as_deref(),
        Some("2026-06-15T00:00:00")
    );
    assert_eq!(order_start(&pool, "none").await, None);
}

#[tokio::test]
async fn a_native_page_with_a_zone_on_its_schedule_floats() {
    let pool = test_pool().await;
    insert_test_page(&pool, TestPage::new("p1", "Take medication"))
        .await
        .unwrap();
    create_page_schedule_impl(
        &pool,
        NewPageSchedule {
            page_id: "p1".into(),
            scheduled_start: "2026-06-15T09:00:00".into(),
            scheduled_end: None,
            timezone: Some("America/New_York".into()),
            rule_id: None,
            original_date: None,
        },
    )
    .await
    .unwrap();
    let (absolute, instant): (bool, Option<String>) =
        sqlx::query_as("SELECT is_absolute, abs_start_utc FROM pages WHERE id = 'p1'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!((absolute, instant), (false, None));
    assert_eq!(
        order_start(&pool, "p1").await.as_deref(),
        Some("2026-06-15T09:00:00")
    );
}
