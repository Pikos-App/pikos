//! Writes `tests/fixtures/workspaces/`: a small workspace as each shipped build left it, for
//! `shipped_workspaces_tests` to open. A release saves its own, on the commit it ships from:
//!
//!   PIKOS_SAVE_WORKSPACE_AS=0.7.0 cargo test -p pikos-db save_this_builds_workspace -- --ignored
//!
//! A build that syncs saves two devices, so it adds `PIKOS_SAVE_SYNCED=1`. For a version already
//! out, copy this file into a checkout of its tag and drop what that version hadn't got yet.

use std::path::{Path, PathBuf};

use serde_json::{from_value, json, Value};
use sqlx::SqlitePool;

use crate::replica::{apply, build};
use crate::*;

pub(crate) fn workspaces_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/workspaces")
}

/// Where each synced workspace's other device is, under the same file name.
pub(crate) fn other_devices_dir() -> PathBuf {
    workspaces_dir().join("other-device")
}

#[tokio::test]
#[ignore = "writes a fixture into the source tree, once per release"]
async fn save_this_builds_workspace() {
    let name = std::env::var("PIKOS_SAVE_WORKSPACE_AS").expect("PIKOS_SAVE_WORKSPACE_AS=<version>");
    let file = format!("{name}.sqlite");
    let work = std::env::temp_dir().join(format!("pkos_save_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&work).unwrap();

    let path = work.join("workspace.sqlite");
    let pool = open_pool(path.to_str().unwrap()).await.unwrap();
    fill(&pool).await;
    add_calendar(&pool).await;

    if std::env::var_os("PIKOS_SAVE_SYNCED").is_some() {
        let other = open_pool(work.join("other.sqlite").to_str().unwrap())
            .await
            .unwrap();
        edit_on_two_devices(&pool, &other).await;
        save(&other, &other_devices_dir().join(&file)).await;
    }
    save(&pool, &workspaces_dir().join(&file)).await;

    std::fs::remove_dir_all(&work).unwrap();
}

async fn save(pool: &SqlitePool, to: &Path) {
    std::fs::create_dir_all(to.parent().unwrap()).unwrap();
    let _ = std::fs::remove_file(to);
    let sql = format!("VACUUM INTO '{}'", to.display());
    sqlx::query(sqlx::AssertSqlSafe(sql.as_str()))
        .execute(pool)
        .await
        .unwrap();
}

fn doc(blocks: Vec<Value>) -> String {
    json!({ "type": "doc", "content": blocks }).to_string()
}

fn paragraph(text: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
}

fn image(path: &str) -> Value {
    json!({ "type": "image", "attrs": { "src": path, "alt": null, "title": null } })
}

async fn page(pool: &SqlitePool, title: &str, folder: Option<&str>, content: String) -> String {
    let new = json!({
        "title": title, "folderId": folder, "content": content,
        "status": "not_started", "priority": 0, "tags": [],
    });
    create_page_impl(pool, from_value(new).unwrap())
        .await
        .unwrap()
        .id
}

async fn update(pool: &SqlitePool, id: &str, changes: Value) {
    update_page_impl(pool, id.to_string(), from_value(changes).unwrap())
        .await
        .unwrap();
}

async fn schedule(
    pool: &SqlitePool,
    page: &str,
    start: &str,
    end: Option<&str>,
    zone: Option<&str>,
) -> String {
    let new = json!({
        "pageId": page, "scheduledStart": start, "scheduledEnd": end, "timezone": zone,
    });
    create_page_schedule_impl(pool, from_value(new).unwrap())
        .await
        .unwrap()
        .id
}

async fn folder(pool: &SqlitePool, name: &str, color: Option<&str>) -> String {
    let new = json!({ "name": name, "color": color });
    create_folder_impl(pool, from_value(new).unwrap())
        .await
        .unwrap()
        .id
}

/// Every kind of thing a person keeps, through the writers the apps call.
async fn fill(pool: &SqlitePool) {
    let work = folder(pool, "Work", Some("blue")).await;
    let old = folder(pool, "Archived", None).await;

    let plain = page(
        pool,
        "Weeknight pasta",
        Some(&work),
        doc(vec![paragraph("A note about tarragon and butter.")]),
    )
    .await;
    update(
        pool,
        &plain,
        json!({ "subtitle": "For four", "priority": 2, "tags": ["Food", "Weeknight"] }),
    )
    .await;

    let paragraphs = (0..300).map(|n| paragraph(&format!("Paragraph {n} of the long page.")));
    page(
        pool,
        "日本語 long notes",
        Some(&work),
        doc(paragraphs.collect()),
    )
    .await;

    let broken = json!({ "type": "paragraph", "content": [
        { "type": "text", "text": "saffron" },
        { "type": "hardBreak" },
        { "type": "text", "text": "rice" },
    ]});
    page(
        pool,
        "Holiday photos",
        None,
        doc(vec![
            broken,
            // Images were stored by their full path until pages began to store `assets/<file>`.
            image("/Volumes/Old Mac/Pikos/assets/3f2b8c1e-5d4a-4b6f-9e2d-7a1c0b9f8e6d.png"),
            image("assets/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jpg"),
        ]),
    )
    .await;

    let done = page(
        pool,
        "Ship the release",
        Some(&work),
        doc(vec![paragraph("Cut the tag.")]),
    )
    .await;
    set_pages_status_impl(pool, &[done], "done", Some("2026-07-03T18:00:00"))
        .await
        .unwrap();

    let trashed = page(
        pool,
        "Abandoned draft",
        Some(&old),
        doc(vec![paragraph("Never mind.")]),
    )
    .await;
    soft_delete_page_impl(pool, &trashed).await.unwrap();
    soft_delete_folder_impl(pool, old).await.unwrap();

    let timed = page(pool, "Dentist", None, "{}".into()).await;
    let slot = schedule(
        pool,
        &timed,
        "2026-07-10T09:00:00",
        Some("2026-07-10T09:45:00"),
        Some("America/New_York"),
    )
    .await;
    create_page_reminder(pool, &timed, 15).await.unwrap();
    create_page_reminder(pool, &timed, 1440).await.unwrap();
    log_reminder_fired(pool, &timed, &slot, "2026-07-10T08:45:00")
        .await
        .unwrap();
    log_daily_summary(pool, "2026-07-10T08:00:00")
        .await
        .unwrap();

    let days_off = page(pool, "Days off", None, "{}".into()).await;
    schedule(pool, &days_off, "2026-07-20", Some("2026-07-24"), None).await;

    add_repeat(pool, &work).await;

    create_focus_session(
        pool,
        &plain,
        "2026-07-01T09:00:00",
        "2026-07-01T09:25:00",
        1500,
    )
    .await
    .unwrap();
}

/// A weekly repeat with one occurrence done, one skipped and one moved to another time.
async fn add_repeat(pool: &SqlitePool, folder: &str) {
    let repeating = page(pool, "Standup", Some(folder), "{}".into()).await;
    schedule(
        pool,
        &repeating,
        "2026-07-06T09:00:00",
        Some("2026-07-06T09:15:00"),
        Some("Europe/London"),
    )
    .await;
    let rule = json!({
        "pageId": repeating, "rrule": "FREQ=WEEKLY;BYDAY=MO", "timezone": "Europe/London",
        "scheduledStart": "2026-07-06T09:00:00", "scheduledEnd": "2026-07-06T09:15:00",
    });
    let rule = create_recurrence_rule_impl(pool, from_value(rule).unwrap())
        .await
        .unwrap();

    complete_recurring_page_impl(pool, from_value(json!({ "pageId": repeating })).unwrap())
        .await
        .unwrap();
    let skipped = json!({ "pageId": repeating, "occurrenceDate": "2026-07-13" });
    skip_occurrence_impl(pool, from_value(skipped).unwrap())
        .await
        .unwrap();
    let moved = json!({
        "ruleId": rule.id, "originalDate": "2026-07-20", "timezone": "Europe/London",
        "scheduledStart": "2026-07-21T11:00:00", "scheduledEnd": "2026-07-21T11:15:00",
    });
    reschedule_virtual_occurrence_impl(pool, from_value(moved).unwrap())
        .await
        .unwrap();
}

/// A calendar with one event and one series, a day of it moved, as a sync of it leaves them.
async fn add_calendar(pool: &SqlitePool) {
    let account = insert_sync_account_impl(pool, "caldav", "Fastmail", "basic")
        .await
        .unwrap();
    upsert_sync_calendar_impl(pool, &account.id, "cal-1", "Family", Some("#33aa55"))
        .await
        .unwrap();
    let family = folder(pool, "Family", Some("green")).await;
    for sql in [
        "UPDATE folders SET is_external_calendar = 1 WHERE id = ?",
        "UPDATE sync_calendar SET enabled = 1, folder_id = ?",
    ] {
        sqlx::query(sql).bind(&family).execute(pool).await.unwrap();
    }

    let core = |id: &str, title: &str| EventCore {
        external_id: id.into(),
        ical_uid: format!("{id}@example.com"),
        etag: Some("1".into()),
        title: title.into(),
        description: Some("Bring a cake.\nParking is behind the hall.".into()),
        location: Some("Riverside Hall".into()),
        attendees: vec!["Sam".into()],
    };
    let at = |start: &str, end: &str| EventSchedule {
        start: start.into(),
        end: ExclusiveEnd::new(Some(end.into())),
        timezone: Some("Europe/London".into()),
    };
    let delta = SyncDelta {
        upserts: vec![
            UpsertItem::Event(EventUpsert {
                core: core("party", "Birthday party"),
                schedule: at("2026-07-18T15:00:00", "2026-07-18T18:00:00"),
                recurrence: None,
            }),
            UpsertItem::Event(EventUpsert {
                core: core("swim", "Swimming lesson"),
                schedule: at("2026-07-08T16:00:00", "2026-07-08T16:30:00"),
                recurrence: Some(Recurrence {
                    rrule: "FREQ=WEEKLY;BYDAY=WE".into(),
                    exdates: vec!["2026-07-22".into()],
                    overrides: vec![OccurrenceOverride {
                        original_date: "2026-07-15".into(),
                        schedule: at("2026-07-16T17:00:00", "2026-07-16T17:30:00"),
                    }],
                    fidelity: OccurrenceFidelity::Complete,
                }),
            }),
        ],
        ..Default::default()
    };
    let ctx = ReconcileContext {
        account_id: account.id,
        calendar_id: "cal-1".into(),
        provider: "caldav".into(),
        folder_id: family,
        window_start: chrono::NaiveDate::MIN,
    };
    reconcile(pool, &ctx, &delta).await.unwrap();
}

/// Two devices that had synced, then each changed while apart. `other` has uploaded its changes,
/// which its file keeps as `sent_records`; `pool` has neither fetched those nor sent its own.
async fn edit_on_two_devices(pool: &SqlitePool, other: &SqlitePool) {
    replica::start(pool).await.unwrap();
    replica::start(other).await.unwrap();
    let everything = upload(pool).await;
    let applied = apply::apply(other, &everything).await.unwrap();
    assert_eq!(
        applied.held, 0,
        "the other device can't take the first upload"
    );
    upload(other).await;

    let id = |title: &'static str| async move {
        sqlx::query_scalar::<_, String>("SELECT id FROM pages WHERE title = ?")
            .bind(title)
            .fetch_one(pool)
            .await
            .unwrap()
    };
    let (pasta, dentist, days_off) = (
        id("Weeknight pasta").await,
        id("Dentist").await,
        id("Days off").await,
    );

    update(pool, &pasta, json!({ "title": "Weeknight risotto" })).await;
    page(
        pool,
        "Written before the update",
        None,
        doc(vec![paragraph("Unsent.")]),
    )
    .await;

    update(other, &pasta, json!({ "subtitle": "For six" })).await;
    update(
        other,
        &dentist,
        json!({ "content": doc(vec![paragraph("Ask about the crown.")]) }),
    )
    .await;
    soft_delete_page_impl(other, &days_off).await.unwrap();
    let added = page(other, "Added on the other device", None, "{}".into()).await;
    schedule(other, &added, "2026-08-03T10:00:00", None, None).await;

    sqlx::query("CREATE TABLE sent_records (name TEXT, field TEXT, value)")
        .execute(other)
        .await
        .unwrap();
    for (name, fields) in upload(other).await {
        for (field, value) in fields {
            let insert = sqlx::query("INSERT INTO sent_records VALUES (?, ?, ?)")
                .bind(name.to_string())
                .bind(field);
            let insert = match value {
                pikos_replica::merge::Value::Null => insert.bind(None::<String>),
                pikos_replica::merge::Value::Integer(n) => insert.bind(n),
                pikos_replica::merge::Value::Real(n) => insert.bind(n),
                pikos_replica::merge::Value::Text(text) => insert.bind(text),
            };
            insert.execute(other).await.unwrap();
        }
    }
}

type Records = Vec<(pikos_replica::RecordName, pikos_replica::codec::FieldMap)>;

pub(crate) async fn upload(pool: &SqlitePool) -> Records {
    let names = build::pending(pool, 100_000).await.unwrap();
    let built = build::build(pool, &names).await.unwrap();
    let acked: Vec<_> = built.iter().map(|b| (b.name.clone(), b.clock)).collect();
    build::sent(pool, &acked).await.unwrap();

    built.into_iter().map(|b| (b.name, b.fields)).collect()
}
