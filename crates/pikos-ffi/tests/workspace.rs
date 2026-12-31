//! Tests for the workspace binding: the translation layer, where this crate can be wrong. The
//! tri-state folder fields become enums, not-found is a distinct error, and the read-only handle is
//! read-only. Storage behaviour is tested in `pikos-db`.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test code: a panic is how a test fails"
)]

use pikos_ffi::workspace::FocusOutcome;
use pikos_ffi::workspace::{
    list_snapshots, move_repeat, place_on_repeat, read_repeat, repeat_label,
    restore_damaged_workspace, write_repeat, CompletedScope, FolderAssignment, FolderScope,
    NewPage, PageEdit, PageQuery, PageRepeat, ReadOnlyWorkspace, Repeat, RepeatEnds, RepeatFreq,
    RepeatLabel, SnapshotKind, Workspace, WorkspaceError,
};
use pikos_ffi::{CalendarEntry, Occurrence};

/// A workspace in a fresh temporary file, not `:memory:`, because the read-only handle opens the same path a second time.
struct TempWorkspace {
    path: String,
}

impl TempWorkspace {
    fn new() -> Self {
        let path = std::env::temp_dir()
            .join(format!("pikos-ffi-{}.db", unique_suffix()))
            .to_string_lossy()
            .into_owned();
        TempWorkspace { path }
    }
}

impl Drop for TempWorkspace {
    fn drop(&mut self) {
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", self.path));
        }
    }
}

/// Enough uniqueness for a temp filename without pulling in a uuid dependency.
fn unique_suffix() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock is after the epoch")
        .as_nanos();
    format!("{nanos}-{:?}", std::thread::current().id()).replace(['(', ')', ' '], "")
}

fn new_page(title: &str) -> NewPage {
    NewPage {
        title: title.to_string(),
        subtitle: None,
        folder_id: None,
        content: None,
        tags: None,
        scheduled_start: None,
        scheduled_end: None,
    }
}

/// The two ways a workspace's migrations can disagree with the build are told apart, because the
/// app answers them differently: one can never be opened as it stands, the other wants an update.
#[tokio::test]
async fn a_workspace_from_another_build_says_so_rather_than_failing_to_open() {
    let tmp = TempWorkspace::new();
    drop(Workspace::open(tmp.path.clone()).await.unwrap());
    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    sqlx::query("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = 13")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    assert!(matches!(
        Workspace::open(tmp.path.clone()).await,
        Err(WorkspaceError::MadeByAnotherBuild { .. })
    ));

    let newer = TempWorkspace::new();
    drop(Workspace::open(newer.path.clone()).await.unwrap());
    let pool = pikos_db::open_pool(&newer.path).await.unwrap();
    sqlx::query(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) \
         VALUES (9999, 'from a newer build', 1, x'00', 0)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pool.close().await;
    assert!(matches!(
        Workspace::open(newer.path.clone()).await,
        Err(WorkspaceError::TooNew)
    ));
}

#[tokio::test]
async fn opens_creates_and_reads_back_a_page() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let created = ws.create_page(new_page("First")).await.unwrap();
    assert_eq!(created.title, "First");
    // The stamp reflects the writer, not the column default.
    assert_eq!(created.content_schema_version, ws.content_schema_version());

    let fetched = ws.get_page(created.id.clone()).await.unwrap();
    assert_eq!(fetched.id, created.id);
    assert_eq!(fetched.title, "First");
}

#[tokio::test]
async fn a_missing_page_is_not_found_rather_than_a_failure() {
    // A widget or deep link can hold a since-deleted id; the caller must tell that from a broken database.
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    match ws.get_page("does-not-exist".to_string()).await {
        Err(WorkspaceError::NotFound { entity, id }) => {
            assert_eq!(entity, "page");
            assert_eq!(id, "does-not-exist");
        }
        other => panic!("expected NotFound, got {other:?}"),
    }
}

#[tokio::test]
async fn editing_content_restamps_the_schema_version() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Doc")).await.unwrap();
    let body = r#"{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Edited"}]}]}"#;

    let updated = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                content: Some(body.to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();

    assert_eq!(updated.content, body);
    assert_eq!(updated.content_schema_version, ws.content_schema_version());
}

#[tokio::test]
async fn folder_scope_distinguishes_inbox_from_any() {
    // Collapsing absent and null (any vs inbox) is the bug this enum prevents.
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    // Both an unfiled and a filed page, or Any and Inbox agree even when collapsed.
    ws.create_page(new_page("Inbox page")).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let mut filed = new_page("Filed page");
    filed.folder_id = Some(folder.id.clone());
    ws.create_page(filed).await.unwrap();

    let any = ws
        .list_pages(PageQuery {
            folder: Some(FolderScope::Any),
            ..Default::default()
        })
        .await
        .unwrap();
    let inbox = ws
        .list_pages(PageQuery {
            folder: Some(FolderScope::Inbox),
            ..Default::default()
        })
        .await
        .unwrap();
    let in_folder = ws
        .list_pages(PageQuery {
            folder: Some(FolderScope::Folder {
                id: folder.id.clone(),
            }),
            ..Default::default()
        })
        .await
        .unwrap();
    let elsewhere = ws
        .list_pages(PageQuery {
            folder: Some(FolderScope::Folder {
                id: "no-such-folder".to_string(),
            }),
            ..Default::default()
        })
        .await
        .unwrap();

    assert_eq!(any.len(), 2, "Any spans the inbox and every folder");
    assert_eq!(inbox.len(), 1, "Inbox is only the unfiled page");
    assert_eq!(inbox[0].title, "Inbox page");
    assert_eq!(in_folder.len(), 1);
    assert_eq!(in_folder[0].title, "Filed page");
    assert_eq!(elsewhere.len(), 0);
}

#[tokio::test]
async fn assigning_a_folder_round_trips_and_clears() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let work = ws.create_folder("Work".to_string(), None).await.unwrap();
    let archive = ws.create_folder("Archive".to_string(), None).await.unwrap();

    // Starts unfiled, so "clear it" differs from "leave it alone" and each step changes something.
    let page = ws.create_page(new_page("Filed")).await.unwrap();
    assert_eq!(page.folder_id, None);

    let filed = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                folder: Some(FolderAssignment::Folder {
                    id: work.id.clone(),
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(filed.folder_id, Some(work.id.clone()));

    // An absent folder must leave the page where it is, not move it.
    let renamed = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                title: Some("Renamed".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(renamed.title, "Renamed");
    assert_eq!(
        renamed.folder_id,
        Some(work.id.clone()),
        "an absent folder must leave the page filed"
    );

    let moved = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                folder: Some(FolderAssignment::Folder {
                    id: archive.id.clone(),
                }),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(moved.folder_id, Some(archive.id));

    // Clearing must differ from "leave alone", the listing filter's tri-state in reverse.
    let cleared = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                folder: Some(FolderAssignment::Inbox),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(cleared.folder_id, None, "Inbox must clear the folder");
}

#[tokio::test]
async fn a_subtitle_is_set_on_create_left_alone_by_other_edits_and_cleared_by_an_empty_string() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            subtitle: Some("Price is $379".to_string()),
            ..new_page("Order the frame")
        })
        .await
        .unwrap();
    assert_eq!(page.subtitle.as_deref(), Some("Price is $379"));

    let renamed = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                title: Some("Order the desk frame".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(renamed.subtitle.as_deref(), Some("Price is $379"));

    let edited = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                subtitle: Some("  Free shipping  ".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(edited.subtitle.as_deref(), Some("Free shipping"));

    let cleared = ws
        .update_page(
            page.id.clone(),
            PageEdit {
                subtitle: Some(" ".to_string()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(cleared.subtitle, None);

    let listed = ws.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(listed[0].subtitle, None);
}

#[tokio::test]
async fn trashed_pages_leave_the_listing_and_come_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Temporary")).await.unwrap();

    ws.trash_page(page.id.clone()).await.unwrap();
    assert_eq!(ws.list_pages(PageQuery::default()).await.unwrap().len(), 0);
    assert!(ws.get_page(page.id.clone()).await.unwrap().is_trashed);

    ws.restore_page(page.id.clone()).await.unwrap();
    assert_eq!(ws.list_pages(PageQuery::default()).await.unwrap().len(), 1);
    assert!(!ws.get_page(page.id.clone()).await.unwrap().is_trashed);
}

#[tokio::test]
async fn a_trashed_page_is_deleted_forever_alone_and_emptying_takes_the_rest() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let first = ws.create_page(new_page("First")).await.unwrap();
    let second = ws.create_page(new_page("Second")).await.unwrap();
    let third = ws.create_page(new_page("Third")).await.unwrap();
    for id in [&first.id, &second.id, &third.id] {
        ws.trash_page(id.clone()).await.unwrap();
    }

    ws.delete_trashed_page(first.id.clone()).await.unwrap();
    let left: Vec<String> = ws
        .list_trashed_pages()
        .await
        .unwrap()
        .into_iter()
        .map(|t| t.id)
        .collect();
    assert_eq!(left.len(), 2);
    assert!(!left.contains(&first.id));

    assert_eq!(ws.empty_trash().await.unwrap(), 2);
    assert!(ws.list_trashed_pages().await.unwrap().is_empty());
    ws.restore_page(second.id.clone()).await.unwrap();
    assert!(ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn search_finds_a_page_by_its_body() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Notes")).await.unwrap();
    ws.update_page(
        page.id.clone(),
        PageEdit {
            content: Some(pikos_db::build_tiptap_doc("the quick brown fox")),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let hits = ws
        .search("brown".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].page_id, page.id);
}

#[tokio::test]
async fn search_respects_its_limit() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    for i in 0..5 {
        let page = ws
            .create_page(new_page(&format!("Page {i}")))
            .await
            .unwrap();
        ws.update_page(
            page.id,
            PageEdit {
                content: Some(pikos_db::build_tiptap_doc("shared keyword")),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    }
    assert_eq!(
        ws.search("keyword".to_string(), false, 2)
            .await
            .unwrap()
            .hits
            .len(),
        2
    );
}

#[tokio::test]
async fn a_read_only_handle_sees_the_same_data() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    ws.create_page(new_page("Visible to widgets"))
        .await
        .unwrap();

    let reader = ws.read_only();
    let pages = reader.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].title, "Visible to widgets");
}

#[tokio::test]
async fn a_read_only_workspace_refuses_to_create_a_database() {
    // A widget that silently creates an empty workspace looks like vanished notes; it must fail.
    let tmp = TempWorkspace::new();
    match ReadOnlyWorkspace::open_existing(tmp.path.clone()).await {
        Err(WorkspaceError::Open { detail, .. }) => assert!(detail.contains("no workspace")),
        other => panic!("expected an Open error, got {other:?}"),
    }
    assert!(
        !std::path::Path::new(&tmp.path).exists(),
        "the failed open must not have left a file behind"
    );
}

#[tokio::test]
async fn a_read_only_open_refuses_a_workspace_one_migration_behind_and_leaves_it_unmigrated() {
    let tmp = TempWorkspace::new();
    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    sqlx::query(
        "DELETE FROM _sqlx_migrations WHERE version = (SELECT MAX(version) FROM _sqlx_migrations)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pikos_db::close_pool(&pool).await;
    let before = pikos_db::migration_versions(&tmp.path).await.unwrap();

    let opened = ReadOnlyWorkspace::open_existing(tmp.path.clone()).await;

    assert!(
        matches!(opened, Err(WorkspaceError::Refused { .. })),
        "{opened:?}"
    );
    assert_eq!(
        pikos_db::migration_versions(&tmp.path).await.unwrap(),
        before
    );
}

#[tokio::test]
async fn a_read_only_handle_lists_folders() {
    // The Shortcuts folder picker reads through this, since a writable handle would be a second writer.
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    ws.create_folder("Work".to_string(), None).await.unwrap();
    ws.create_folder("Home".to_string(), None).await.unwrap();

    let reader = ReadOnlyWorkspace::open_existing(tmp.path.clone())
        .await
        .unwrap();
    let names: Vec<String> = reader
        .list_folders()
        .await
        .unwrap()
        .into_iter()
        .map(|f| f.name)
        .collect();
    assert_eq!(names.len(), 2);
    assert!(names.contains(&"Work".to_string()));
    assert!(names.contains(&"Home".to_string()));
}

#[tokio::test]
async fn opening_a_workspace_twice_shares_its_contents() {
    // The app and an extension open the same path; WAL permits it, and this pins that.
    let tmp = TempWorkspace::new();
    let writer = Workspace::open(tmp.path.clone()).await.unwrap();
    writer.create_page(new_page("From the app")).await.unwrap();

    let reader = ReadOnlyWorkspace::open_existing(tmp.path.clone())
        .await
        .unwrap();
    let pages = reader.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(pages.len(), 1);
}

#[tokio::test]
async fn a_created_date_survives_a_later_reschedule() {
    // `pages.scheduled_start` copies the earliest `page_schedules` row, recomputed on schedule changes.
    // A date written straight onto the page reads back until a later date triggers that recomputation,
    // so the earlier one must win.
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let created = ws
        .create_page(NewPage {
            title: "Dentist".to_string(),
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Dentist")
        })
        .await
        .unwrap();
    assert_eq!(
        created.scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00")
    );

    ws.schedule_page(created.id.clone(), "2099-03-20T09:00:00".to_string(), None)
        .await
        .unwrap();

    let refetched = ws.get_page(created.id.clone()).await.unwrap();
    assert_eq!(
        refetched.scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00"),
        "the earliest date should still be the page's, so the original must have a schedule row"
    );
}

#[tokio::test]
async fn a_recurring_page_starts_on_a_day_its_rule_allows() {
    // A M/W/F rule anchored to a Sunday must not leave the head on the Sunday, a stray first run outside the series.
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let created = ws.create_page(new_page("Run")).await.unwrap();
    ws.set_recurrence(
        created.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO,WE,FR".to_string(),
        // 2099-03-15 is a Sunday.
        "2099-03-15T07:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let refetched = ws.get_page(created.id.clone()).await.unwrap();
    assert_eq!(
        refetched.scheduled_start.as_deref(),
        Some("2099-03-16T07:00:00"),
        "the head should have moved to the Monday"
    );
}

#[tokio::test]
async fn a_quick_add_line_becomes_a_page_with_everything_it_named() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let pages = ws
        .create_from_quick_add(
            "call the plumber #home !urgent tomorrow at 3pm".to_string(),
            "2099-03-15T12:00:00".to_string(),
            None,
            "UTC".to_string(),
            None,
        )
        .await
        .unwrap();

    assert_eq!(pages.len(), 1);
    let page = &pages[0];
    assert_eq!(page.title, "call the plumber");
    assert_eq!(page.tags, ["home"]);
    assert_eq!(page.priority, 1);
    assert_eq!(page.scheduled_start.as_deref(), Some("2099-03-16T15:00:00"));
}

#[tokio::test]
async fn a_quick_add_line_naming_days_becomes_one_page_each() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let pages = ws
        .create_from_quick_add(
            "run m/w/f at 7am".to_string(),
            "2099-03-15T12:00:00".to_string(),
            None,
            "UTC".to_string(),
            None,
        )
        .await
        .unwrap();

    let starts: Vec<_> = pages
        .iter()
        .map(|page| page.scheduled_start.as_deref().unwrap_or_default())
        .collect();
    assert_eq!(
        starts,
        [
            "2099-03-16T07:00:00",
            "2099-03-18T07:00:00",
            "2099-03-20T07:00:00"
        ]
    );
    assert!(pages.iter().all(|page| page.title == "run"));
}

#[tokio::test]
async fn what_was_written_beside_a_quick_add_line_is_on_every_page_it_makes() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let body = pikos_db::build_tiptap_doc("Bring water");

    for line in ["run m/w/f at 7am", "run tomorrow", "run every day"] {
        let pages = ws
            .create_from_quick_add(
                format!("{line} // the line's own note"),
                "2099-03-15T12:00:00".to_string(),
                None,
                "UTC".to_string(),
                Some(body.clone()),
            )
            .await
            .unwrap();

        assert!(!pages.is_empty(), "{line}");
        for page in pages {
            assert!(page.content.contains("Bring water"), "{line}");
            assert!(!page.content.contains("the line's own note"), "{line}");
        }
    }
}

#[tokio::test]
async fn a_quick_add_line_that_fails_partway_leaves_no_page_behind() {
    let refusals = [
        (
            "a later day",
            "BEFORE INSERT ON page_schedules WHEN NEW.scheduled_start LIKE '2099-03-20%'",
        ),
        ("a reminder", "BEFORE INSERT ON page_reminders"),
    ];

    for (refused, refusal) in refusals {
        let tmp = TempWorkspace::new();
        let ws = Workspace::open(tmp.path.clone()).await.unwrap();
        refuse_writes(&tmp.path, refusal).await;

        let result = ws
            .create_from_quick_add(
                "run m/w/f at 7am remind me 10 minutes before".to_string(),
                "2099-03-15T12:00:00".to_string(),
                None,
                "UTC".to_string(),
                None,
            )
            .await;

        assert!(result.is_err(), "{refused} is refused");
        let pages = ws.list_pages(PageQuery::default()).await.unwrap();
        assert!(pages.is_empty(), "{refused}: trying again would add twice");
    }
}

#[tokio::test]
async fn several_pages_are_created_together_or_not_at_all() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let on = |day: &str| NewPage {
        scheduled_start: Some(day.to_string()),
        ..new_page("Run")
    };

    let created = ws
        .create_pages(vec![on("2099-03-16"), on("2099-03-18")])
        .await
        .unwrap();
    let days: Vec<_> = created
        .iter()
        .map(|page| page.scheduled_start.as_deref())
        .collect();
    assert_eq!(days, [Some("2099-03-16"), Some("2099-03-18")]);

    refuse_writes(
        &tmp.path,
        "BEFORE INSERT ON page_schedules WHEN NEW.scheduled_start = '2099-03-25'",
    )
    .await;
    let refused = ws
        .create_pages(vec![on("2099-03-23"), on("2099-03-25")])
        .await;

    assert!(refused.is_err());
    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(pages.len(), 2, "only the first two");
}

async fn refuse_writes(path: &str, when: &'static str) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    let trigger = format!("CREATE TRIGGER refuse {when} BEGIN SELECT RAISE(ABORT, 'refused'); END");
    sqlx::query(sqlx::AssertSqlSafe(trigger))
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_recurring_quick_add_line_gets_a_rule_and_a_snapped_head() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    // 2099-03-15 is a Sunday, so a M/W/F rule has to start on the Monday.
    let pages = ws
        .create_from_quick_add(
            "standup every mon/wed/fri at 9am".to_string(),
            "2099-03-15T12:00:00".to_string(),
            None,
            "UTC".to_string(),
            None,
        )
        .await
        .unwrap();

    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].title, "standup");
    assert_eq!(
        pages[0].scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00")
    );
}

#[tokio::test]
async fn a_quick_add_line_with_a_malformed_reference_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let error = ws
        .create_from_quick_add(
            "call bob".to_string(),
            "not-a-datetime".to_string(),
            None,
            "UTC".to_string(),
            None,
        )
        .await
        .unwrap_err();
    assert!(
        matches!(error, WorkspaceError::InvalidInput { .. }),
        "a malformed argument should not look like a broken database: {error:?}"
    );

    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    assert!(pages.is_empty());
}

/// The case the whole `calendar_range` design exists for.
#[tokio::test]
async fn a_recurring_series_appears_in_a_week_its_head_is_not_in() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();

    ws.set_recurrence(
        page.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T09:00:00".to_string(),
        Some("2026-03-02T09:15:00".to_string()),
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let page_now = ws.get_page(page.id.clone()).await.unwrap();

    // A week three Mondays later. The head sits outside it entirely.
    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    let drawn: Vec<&str> = entries.iter().map(|e| e.scheduled_start.as_str()).collect();
    assert_eq!(
        drawn,
        ["2026-03-23T09:00:00"],
        "the series should project onto the visible Monday"
    );
    assert!(entries[0].is_virtual);
    assert_eq!(entries[0].original_date.as_deref(), Some("2026-03-23"));
    assert_eq!(entries[0].page_id, page.id);
    assert_eq!(
        entries[0].title, "Standup",
        "a virtual carries its page's title"
    );
    assert_eq!(
        entries[0].page_scheduled_start, page_now.scheduled_start,
        "and its page's own date beside the block's"
    );
    assert_eq!(entries[0].page_scheduled_end, page_now.scheduled_end);
}

/// The last visible day is inclusive.
#[tokio::test]
async fn the_last_day_of_the_range_is_included() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Daily")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    let dates: Vec<String> = entries
        .iter()
        .filter_map(|e| e.original_date.clone())
        .collect();
    assert_eq!(dates.len(), 7, "seven days, inclusive of both ends");
    assert_eq!(dates.first().map(String::as_str), Some("2026-03-23"));
    assert_eq!(dates.last().map(String::as_str), Some("2026-03-29"));
}

/// A page that began before the range and is still running through it.
#[tokio::test]
async fn a_multi_day_page_spanning_into_the_range_is_included() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Conference")).await.unwrap();
    ws.schedule_page(
        page.id.clone(),
        "2026-03-20".to_string(),
        Some("2026-03-25".to_string()),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].page_id, page.id);
    assert!(!entries[0].is_virtual);
    assert_eq!(entries[0].scheduled_start, "2026-03-20");
    assert_eq!(entries[0].scheduled_end.as_deref(), Some("2026-03-25"));
}

/// A plain page in the range, and nothing invented around it.
#[tokio::test]
async fn a_scheduled_page_is_drawn_once_and_is_not_virtual() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Dentist")).await.unwrap();
    ws.schedule_page(
        page.id.clone(),
        "2026-03-24T14:00:00".to_string(),
        Some("2026-03-24T15:00:00".to_string()),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    assert_eq!(entries.len(), 1);
    assert_eq!(
        entries[0].key, page.id,
        "a real block keys on the page alone"
    );
    assert!(!entries[0].is_virtual);
    assert!(entries[0].original_date.is_none());
}

/// Every drawn item needs a distinct identity, or a list rendering them
/// collapses duplicates.
#[tokio::test]
async fn occurrences_of_one_series_have_distinct_keys() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Daily")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    let mut keys: Vec<&str> = entries.iter().map(|e| e.key.as_str()).collect();
    let total = keys.len();
    keys.sort_unstable();
    keys.dedup();
    assert_eq!(keys.len(), total, "keys must be unique across occurrences");
    assert!(
        entries.iter().all(|e| e.page_id == page.id),
        "while the page id stays shared, which all-day row assignment relies on"
    );
}

/// Nothing scheduled is not an error, and an empty range is not a failure.
#[tokio::test]
async fn an_empty_range_is_empty_rather_than_an_error() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    ws.create_page(new_page("Unscheduled")).await.unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    assert!(entries.is_empty());
}

#[tokio::test]
async fn a_malformed_range_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    match ws
        .calendar_range("not-a-date".to_string(), "2026-03-29".to_string())
        .await
    {
        Err(WorkspaceError::InvalidInput { .. }) => {}
        other => panic!("expected InvalidInput, got {other:?}"),
    }
}

/// The read-only handle serves the calendar too — a widget showing a day must
/// not be able to open a writable one to get it.
#[tokio::test]
async fn the_read_only_handle_serves_the_calendar() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Dentist")).await.unwrap();
    ws.schedule_page(page.id.clone(), "2026-03-24T14:00:00".to_string(), None)
        .await
        .unwrap();

    let reader = ReadOnlyWorkspace::open_existing(tmp.path.clone())
        .await
        .unwrap();
    let entries = reader
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].page_id, page.id);
}

/// An override written by the *other* app must suppress the projection.
#[tokio::test]
async fn an_overridden_occurrence_is_not_also_projected() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    {
        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        let rule = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
            .await
            .unwrap()
            .expect("the rule was just created");
        // The user moved the 23rd's standup to 11:00. The row replaces it.
        pikos_db::create_page_schedule_impl(
            &pool,
            pikos_db::NewPageSchedule {
                page_id: page.id.clone(),
                scheduled_start: "2026-03-23T11:00:00".to_string(),
                scheduled_end: None,
                timezone: Some("UTC".to_string()),
                rule_id: Some(rule.id.clone()),
                original_date: Some("2026-03-23".to_string()),
            },
        )
        .await
        .unwrap();
    }

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    assert!(
        !entries
            .iter()
            .any(|e| e.is_virtual && e.original_date.as_deref() == Some("2026-03-23")),
        "the rule must not project onto a date it has been overridden on, got {entries:#?}"
    );
}

/// Completing an occurrence must advance the series, not end it.
#[tokio::test]
async fn completing_an_occurrence_advances_the_head_rather_than_ending_the_series() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let before = ws.get_page(page.id.clone()).await.unwrap();
    let first = before
        .scheduled_start
        .clone()
        .expect("the head is scheduled");

    let result = ws
        .complete_recurring_occurrence(page.id.clone(), None)
        .await
        .unwrap();

    assert!(
        !result.clone_id.is_empty(),
        "the completed occurrence is recorded as its own page"
    );
    assert_eq!(
        result.head_status, "not_started",
        "a daily series with no end is never finished by one completion"
    );

    let after = ws.get_page(page.id.clone()).await.unwrap();
    assert_eq!(after.status, "not_started", "the head is still open");
    assert!(
        after.scheduled_start.as_deref() > Some(first.as_str()),
        "the head must advance past the completed occurrence: was {first}, now {:?}",
        after.scheduled_start
    );
}

/// The clone is a real page, and it is the thing that reads as done.
#[tokio::test]
async fn the_completed_occurrence_becomes_a_done_page_of_its_own() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let result = ws
        .complete_recurring_occurrence(page.id.clone(), None)
        .await
        .unwrap();

    let clone = ws.get_page(result.clone_id.clone()).await.unwrap();
    assert_eq!(clone.status, "done");
    assert_eq!(clone.title, "Standup", "it carries the series' title");
    assert_ne!(clone.id, page.id, "and it is not the head");
}

/// Undo has to walk the head back, or completing by mistake costs the
/// occurrence permanently.
#[tokio::test]
async fn uncompleting_an_occurrence_walks_the_head_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let original = ws
        .get_page(page.id.clone())
        .await
        .unwrap()
        .scheduled_start
        .expect("the head is scheduled");
    let occurrence_date = original[..10].to_string();

    ws.complete_recurring_occurrence(page.id.clone(), None)
        .await
        .unwrap();
    let advanced = ws.get_page(page.id.clone()).await.unwrap().scheduled_start;
    assert_ne!(
        advanced,
        Some(original.clone()),
        "precondition: it advanced"
    );

    ws.uncomplete_recurring_occurrence(page.id.clone(), occurrence_date)
        .await
        .unwrap();

    let restored = ws.get_page(page.id.clone()).await.unwrap();
    assert_eq!(
        restored.scheduled_start,
        Some(original),
        "the head returns to the re-opened occurrence"
    );
    assert_eq!(restored.status, "not_started");
}
/// The wrong path, pinned: setting `status` on a recurring head marks it done with no clone and no advance.
/// If this starts failing because `update_page` learned to route recurring heads, delete the test and
/// simplify the callers.
#[tokio::test]
async fn a_plain_status_flip_on_a_recurring_head_ends_the_series() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let before = ws.get_page(page.id.clone()).await.unwrap();
    ws.update_page(
        page.id.clone(),
        PageEdit {
            status: Some("done".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let after = ws.get_page(page.id.clone()).await.unwrap();

    assert_eq!(after.status, "done");
    assert_eq!(
        after.scheduled_start, before.scheduled_start,
        "the head did not advance — which is the whole problem"
    );
}

/// The list has to be able to tell a recurring page from a plain one, because
/// the checkbox means something different on each.
#[tokio::test]
async fn a_summary_says_whether_its_page_repeats() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let plain = ws.create_page(new_page("Buy milk")).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    let by_id = |id: &str| pages.iter().find(|p| p.id == id).unwrap();
    assert!(by_id(&series.id).is_recurring);
    assert!(!by_id(&plain.id).is_recurring);
}

/// Undo picks the newest completed occurrence, and says so when there is
/// nothing to pick — which is what tells the caller to fall back to a plain
/// status flip rather than silently doing nothing.
#[tokio::test]
async fn undoing_the_latest_completion_reports_whether_it_had_one() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let plain = ws.create_page(new_page("Buy milk")).await.unwrap();
    assert!(
        !ws.uncomplete_latest_recurring_occurrence(plain.id.clone())
            .await
            .unwrap(),
        "a page with no rule has no occurrence to undo"
    );

    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    assert!(
        !ws.uncomplete_latest_recurring_occurrence(series.id.clone())
            .await
            .unwrap(),
        "a series with nothing completed has nothing to undo either"
    );

    let first = ws
        .get_page(series.id.clone())
        .await
        .unwrap()
        .scheduled_start
        .unwrap();
    ws.complete_recurring_occurrence(series.id.clone(), None)
        .await
        .unwrap();
    ws.complete_recurring_occurrence(series.id.clone(), None)
        .await
        .unwrap();

    assert!(
        ws.uncomplete_latest_recurring_occurrence(series.id.clone())
            .await
            .unwrap(),
        "two completions, so there is one to undo"
    );
    let after_one = ws
        .get_page(series.id.clone())
        .await
        .unwrap()
        .scheduled_start;
    assert_ne!(
        after_one,
        Some(first.clone()),
        "undoing the newest walks back one occurrence, not all of them"
    );

    assert!(ws
        .uncomplete_latest_recurring_occurrence(series.id.clone())
        .await
        .unwrap());
    assert_eq!(
        ws.get_page(series.id.clone())
            .await
            .unwrap()
            .scheduled_start,
        Some(first),
        "and undoing the second returns the head to where it started"
    );
}

#[tokio::test]
async fn a_folder_can_be_renamed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Wrok".to_string(), None).await.unwrap();

    let renamed = ws
        .rename_folder(folder.id.clone(), "  Work  ".to_string())
        .await
        .unwrap();
    assert_eq!(renamed.name, "Work", "and the name is trimmed");

    let listed = ws.list_folders().await.unwrap();
    assert_eq!(
        listed.iter().find(|f| f.id == folder.id).unwrap().name,
        "Work"
    );
}

/// A blank name would leave a row in the sidebar with nothing to tap.
#[tokio::test]
async fn a_folder_cannot_be_renamed_to_nothing() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();

    for blank in ["", "   "] {
        match ws.rename_folder(folder.id.clone(), blank.to_string()).await {
            Err(WorkspaceError::InvalidInput { .. }) => {}
            other => panic!("expected InvalidInput for {blank:?}, got {other:?}"),
        }
    }
    assert_eq!(ws.list_folders().await.unwrap()[0].name, "Work");
}

/// Deleting a folder takes its pages with it, in one transaction — the sidebar
/// must not lose the folder while its pages stay listed.
#[tokio::test]
async fn trashing_a_folder_takes_its_pages_and_restoring_brings_them_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let mut filed = new_page("Filed");
    filed.folder_id = Some(folder.id.clone());
    ws.create_page(filed).await.unwrap();
    ws.create_page(new_page("Unfiled")).await.unwrap();

    ws.trash_folder(folder.id.clone()).await.unwrap();

    assert!(
        ws.list_folders().await.unwrap().is_empty(),
        "the folder is gone from the sidebar"
    );
    let titles: Vec<String> = ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.title)
        .collect();
    assert_eq!(titles, ["Unfiled"], "and its pages went with it");

    ws.restore_folder(folder.id.clone()).await.unwrap();
    assert_eq!(ws.list_folders().await.unwrap().len(), 1);
    let restored: Vec<String> = ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.title)
        .collect();
    assert!(restored.contains(&"Filed".to_string()), "got {restored:?}");
}

/// A folder a calendar owns is not the user's to file into.
#[tokio::test]
async fn a_folder_says_whether_a_calendar_owns_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    assert!(!folder.is_external_calendar, "one the user made is theirs");
    assert!(!ws.list_folders().await.unwrap()[0].is_external_calendar);
}

/// A refusal is not a failure, and the message the data layer wrote is already
/// addressed to the user.
#[tokio::test]
async fn filing_into_a_calendars_folder_is_refused_not_failed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let page = ws.create_page(new_page("Notes")).await.unwrap();

    {
        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        sqlx::query("UPDATE folders SET is_external_calendar = 1 WHERE id = ?")
            .bind(&folder.id)
            .execute(&pool)
            .await
            .unwrap();
    }

    assert!(
        ws.list_folders().await.unwrap()[0].is_external_calendar,
        "the flag reaches the UI, so a picker can leave it out"
    );

    match ws
        .update_page(
            page.id.clone(),
            PageEdit {
                folder: Some(FolderAssignment::Folder {
                    id: folder.id.clone(),
                }),
                ..Default::default()
            },
        )
        .await
    {
        Err(WorkspaceError::Refused { message }) => assert!(
            message.contains("external calendar"),
            "the data layer's own sentence survives: {message}"
        ),
        other => panic!("expected Refused, got {other:?}"),
    }

    match ws.trash_folder(folder.id.clone()).await {
        Err(WorkspaceError::Refused { .. }) => {}
        other => panic!("deleting one is refused too, got {other:?}"),
    }
}

/// The safe checkbox, on every kind of page.
#[tokio::test]
async fn the_status_toggle_routes_by_kind_without_being_told() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let plain = ws.create_page(new_page("Buy milk")).await.unwrap();
    ws.set_page_status(plain.id.clone(), true).await.unwrap();
    assert_eq!(ws.get_page(plain.id.clone()).await.unwrap().status, "done");
    ws.set_page_status(plain.id.clone(), false).await.unwrap();
    assert_eq!(
        ws.get_page(plain.id.clone()).await.unwrap().status,
        "not_started"
    );

    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    let first = ws
        .get_page(series.id.clone())
        .await
        .unwrap()
        .scheduled_start
        .unwrap();

    ws.set_page_status(series.id.clone(), true).await.unwrap();
    let after = ws.get_page(series.id.clone()).await.unwrap();
    assert_eq!(
        after.status, "not_started",
        "the series is not finished by one tick"
    );
    assert!(
        after.scheduled_start.as_deref() > Some(first.as_str()),
        "the head advanced instead"
    );

    ws.set_page_status(series.id.clone(), false).await.unwrap();
    assert_eq!(
        ws.get_page(series.id.clone())
            .await
            .unwrap()
            .scheduled_start,
        Some(first),
        "and unticking walks it back"
    );
}

/// Unticking a recurring head that is `done` with nothing completed recovers it.
#[tokio::test]
async fn unticking_recovers_a_head_left_done_with_no_completions() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=DAILY".to_string(),
        "2099-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    ws.update_page(
        series.id.clone(),
        PageEdit {
            status: Some("done".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(ws.get_page(series.id.clone()).await.unwrap().status, "done");

    ws.set_page_status(series.id.clone(), false).await.unwrap();
    assert_eq!(
        ws.get_page(series.id.clone()).await.unwrap().status,
        "not_started",
        "the head is tickable again rather than stuck on"
    );
}

/// A caller holding a stale id — a widget timeline, a restored navigation
/// stack — gets a distinct answer rather than a silent no-op.
#[tokio::test]
async fn toggling_a_page_that_is_gone_is_not_found() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    match ws.set_page_status("no-such-page".to_string(), true).await {
        Err(WorkspaceError::NotFound { entity, .. }) => assert_eq!(entity, "page"),
        other => panic!("expected NotFound, got {other:?}"),
    }
}

/// The round trip a mis-swipe depends on.
#[tokio::test]
async fn a_trashed_page_can_be_found_and_brought_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let mut filed = new_page("Filed");
    filed.folder_id = Some(folder.id.clone());
    let filed = ws.create_page(filed).await.unwrap();
    let loose = ws.create_page(new_page("Unfiled")).await.unwrap();

    assert!(ws.list_trashed_pages().await.unwrap().is_empty());

    ws.trash_page(filed.id.clone()).await.unwrap();
    ws.trash_page(loose.id.clone()).await.unwrap();

    let trashed = ws.list_trashed_pages().await.unwrap();
    assert_eq!(trashed.len(), 2);
    let of = |id: &str| trashed.iter().find(|t| t.id == id).unwrap();
    assert_eq!(of(&filed.id).folder_name.as_deref(), Some("Work"));
    assert_eq!(
        of(&loose.id).folder_name,
        None,
        "an Inbox page has no folder to name"
    );
    assert!(!of(&filed.id).deleted_at.is_empty());

    ws.restore_page(filed.id.clone()).await.unwrap();
    assert_eq!(
        ws.list_trashed_pages().await.unwrap().len(),
        1,
        "restoring takes it out of the trash"
    );
    assert!(ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .iter()
        .any(|p| p.id == filed.id));
}

/// A folder trashed with its pages leaves them with no name to show.
#[tokio::test]
async fn a_page_whose_folder_went_with_it_has_no_folder_name() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let mut filed = new_page("Filed");
    filed.folder_id = Some(folder.id.clone());
    let filed = ws.create_page(filed).await.unwrap();

    ws.trash_folder(folder.id.clone()).await.unwrap();

    let trashed = ws.list_trashed_pages().await.unwrap();
    let entry = trashed.iter().find(|t| t.id == filed.id).unwrap();
    assert_eq!(entry.folder_name, None);
}

/// The UI states the retention window, so it has to read the one the purge
/// actually uses rather than carry a second copy that drifts.
#[tokio::test]
async fn the_retention_window_comes_from_the_data_layer() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    assert_eq!(ws.trash_retention_days(), 30);
}

/// Clearing a date, and the rows it must not touch.
#[tokio::test]
async fn clearing_a_date_takes_the_one_offs_and_leaves_the_series() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Dentist")
        })
        .await
        .unwrap();
    ws.schedule_page(page.id.clone(), "2099-03-20T09:00:00".to_string(), None)
        .await
        .unwrap();

    // A rule-backed row, seeded the way the reconciler and the drag path do:
    // a rule for the page, then a schedule row naming it.
    let rule_id = {
        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        let rule = pikos_db::create_recurrence_rule_impl(
            &pool,
            pikos_db::NewRecurrenceRule {
                page_id: page.id.clone(),
                rrule: "FREQ=WEEKLY;BYDAY=MO".to_string(),
                rrule_exdates: Vec::new(),
                scheduled_start: "2099-03-16T09:00:00".to_string(),
                scheduled_end: None,
                timezone: "UTC".to_string(),
            },
        )
        .await
        .unwrap();
        pikos_db::create_page_schedule_impl(
            &pool,
            pikos_db::NewPageSchedule {
                page_id: page.id.clone(),
                scheduled_start: "2099-03-23T09:00:00".to_string(),
                scheduled_end: None,
                timezone: None,
                rule_id: Some(rule.id.clone()),
                original_date: Some("2099-03-22".to_string()),
            },
        )
        .await
        .unwrap();
        rule.id
    };

    let cleared = ws.clear_page_schedule(page.id.clone()).await.unwrap();
    assert_eq!(cleared, 2, "both one-off rows, and only those two");

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let left = pikos_db::list_page_schedules_impl(&pool, &page.id)
        .await
        .unwrap();
    assert_eq!(left.len(), 1, "the materialised occurrence stays: {left:?}");
    assert_eq!(left[0].rule_id.as_deref(), Some(rule_id.as_str()));
}

/// Clearing is not a bulk `DELETE`, and this is why: the denorm has to follow.
#[tokio::test]
async fn clearing_a_date_takes_the_page_s_own_copy_of_it_too() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Dentist")
        })
        .await
        .unwrap();
    assert_eq!(
        page.scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00"),
        "precondition: the page has a date to lose"
    );

    assert_eq!(ws.clear_page_schedule(page.id.clone()).await.unwrap(), 1);

    let after = ws.get_page(page.id.clone()).await.unwrap();
    assert_eq!(after.scheduled_start, None, "the page shows no date");
    assert_eq!(after.scheduled_end, None);
}

/// Nothing to clear is not a failure.
#[tokio::test]
async fn clearing_a_page_with_no_date_reports_nothing_rather_than_failing() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Someday")).await.unwrap();
    assert_eq!(ws.clear_page_schedule(page.id.clone()).await.unwrap(), 0);
}

/// A calendar's page cannot have its date taken away here, and the refusal has
/// to arrive as a refusal.
#[tokio::test]
async fn a_calendar_owned_date_cannot_be_cleared() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();

    link_to_a_calendar(&tmp.path, &page.id).await;

    match ws.clear_page_schedule(page.id.clone()).await {
        Err(WorkspaceError::Refused { .. }) => {}
        other => panic!("expected Refused, got {other:?}"),
    }
    assert_eq!(
        ws.get_page(page.id.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some("2099-03-16T09:00:00"),
        "and the date is still there"
    );
}

/// The summary carries the lock, so a list can decide what to offer without
/// fetching every page.
#[tokio::test]
async fn a_summary_says_whether_a_calendar_owns_its_schedule() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let native = ws.create_page(new_page("Mine")).await.unwrap();
    let mirrored = ws.create_page(new_page("Theirs")).await.unwrap();
    link_to_a_calendar(&tmp.path, &mirrored.id).await;

    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    let locked = |id: &str| {
        pages
            .iter()
            .find(|p| p.id == id)
            .unwrap_or_else(|| panic!("{id} should be listed"))
            .schedule_locked
    };
    assert!(!locked(&native.id), "a page made here is the user's");
    assert!(locked(&mirrored.id), "a mirror is not");
}

/// Give a page an active calendar link, the way the reconciler seeds one: `pikos-calendar-sync` is not a
/// dependency, and the tests only need `page_sync.sync_state = 'active'`.
async fn link_to_a_calendar(path: &str, page_id: &str) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    let now = "2026-01-01T00:00:00.000Z";
    sqlx::query(
        "INSERT OR IGNORE INTO sync_account
           (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES ('acct', 'caldav', 'Test calendar', 'basic', ?, ?)",
    )
    .bind(now)
    .bind(now)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO page_sync
           (id, page_id, account_id, provider, calendar_id, external_id, ical_uid, created_at)
         VALUES (?, ?, 'acct', 'caldav', 'cal', ?, ?, ?)",
    )
    .bind(format!("ps-{page_id}"))
    .bind(page_id)
    .bind(format!("/dav/{page_id}.ics"))
    .bind(format!("uid-{page_id}"))
    .bind(now)
    .execute(&pool)
    .await
    .unwrap();
}

/// What clearing does on a repeating page, which is nothing visible: the page owns its `scheduled_start`,
/// so the one-off rows go and the date does not move. The iOS menu leaves "Clear Date" out for that reason.
#[tokio::test]
async fn clearing_a_repeating_page_s_date_leaves_the_head_where_it_is() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2099-03-16T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let before = ws.get_page(page.id.clone()).await.unwrap().scheduled_start;
    assert!(before.is_some(), "precondition: the head shows a date");

    ws.clear_page_schedule(page.id.clone()).await.unwrap();

    assert_eq!(
        ws.get_page(page.id.clone()).await.unwrap().scheduled_start,
        before,
        "the head keeps its date — the series still owns it"
    );
}

/// A list of open work leaves out what is finished.
#[tokio::test]
async fn an_open_listing_leaves_out_finished_pages() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let open = ws.create_page(new_page("Still to do")).await.unwrap();
    let done = ws.create_page(new_page("Finished")).await.unwrap();
    ws.set_page_status(done.id.clone(), true).await.unwrap();

    let everything = ws.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(everything.len(), 2, "unfiltered, both are there");

    let listed = ws
        .list_pages(PageQuery {
            open_only: Some(true),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(
        listed.iter().map(|p| p.id.clone()).collect::<Vec<_>>(),
        vec![open.id],
        "only the open one"
    );
}

/// The Completed section for a folder: everything ever finished in it, newest
/// first, and nothing from anywhere else.
#[tokio::test]
async fn completed_pages_are_scoped_to_their_folder_and_ordered_newest_first() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();

    let mut ids = Vec::new();
    for title in ["First", "Second", "Third"] {
        let page = ws
            .create_page(NewPage {
                folder_id: Some(folder.id.clone()),
                ..new_page(title)
            })
            .await
            .unwrap();
        ws.set_page_status(page.id.clone(), true).await.unwrap();
        ids.push(page.id);
        // `completed_at` has one-second resolution, and the order is the whole
        // assertion — without this the three stamps can be identical and the
        // test passes on whatever order SQLite happens to return.
        tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    }

    let elsewhere = ws.create_page(new_page("Inbox thing")).await.unwrap();
    ws.set_page_status(elsewhere.id.clone(), true)
        .await
        .unwrap();

    let completed = ws
        .list_completed(
            CompletedScope::Folder {
                id: folder.id.clone(),
            },
            10,
            0,
        )
        .await
        .unwrap();

    assert_eq!(
        completed.total, 3,
        "the page in the inbox is not this view's"
    );
    ids.reverse();
    assert_eq!(
        completed
            .pages
            .iter()
            .map(|p| p.id.clone())
            .collect::<Vec<_>>(),
        ids,
        "newest completion first"
    );
}

/// Paging through a folder's completed pages.
#[tokio::test]
async fn completed_pages_page_through_with_a_total_for_the_whole_scope() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();

    for title in ["a", "b", "c", "d", "e"] {
        let page = ws
            .create_page(NewPage {
                folder_id: Some(folder.id.clone()),
                ..new_page(title)
            })
            .await
            .unwrap();
        ws.set_page_status(page.id.clone(), true).await.unwrap();
    }

    let scope = || CompletedScope::Folder {
        id: folder.id.clone(),
    };
    let first = ws.list_completed(scope(), 2, 0).await.unwrap();
    assert_eq!(first.pages.len(), 2);
    assert_eq!(first.total, 5, "the count is of the scope, not of the page");

    let second = ws.list_completed(scope(), 2, 2).await.unwrap();
    assert_eq!(second.pages.len(), 2);
    let last = ws.list_completed(scope(), 2, 4).await.unwrap();
    assert_eq!(last.pages.len(), 1, "the tail is short, not empty");

    let mut seen: Vec<String> = first
        .pages
        .iter()
        .chain(&second.pages)
        .chain(&last.pages)
        .map(|p| p.id.clone())
        .collect();
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), 5, "the three pages do not overlap or skip");
}

/// Today's Completed section is a different question from a folder's, and the
/// scope enum is what keeps a caller from asking the wrong one.
#[tokio::test]
async fn todays_completed_section_is_scoped_by_day_rather_than_by_folder() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();

    let today = ws
        .create_page(NewPage {
            folder_id: Some(folder.id.clone()),
            ..new_page("Ticked off just now")
        })
        .await
        .unwrap();
    ws.set_page_status(today.id.clone(), true).await.unwrap();

    let long_ago = ws
        .create_page(new_page("Ticked off in 2020"))
        .await
        .unwrap();
    ws.set_page_status(long_ago.id.clone(), true).await.unwrap();
    {
        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        sqlx::query("UPDATE pages SET completed_at = '2020-01-01T09:00:00' WHERE id = ?")
            .bind(&long_ago.id)
            .execute(&pool)
            .await
            .unwrap();
    }

    let completed = ws
        .list_completed(CompletedScope::Today, 10, 0)
        .await
        .unwrap();
    assert_eq!(
        completed
            .pages
            .iter()
            .map(|p| p.id.clone())
            .collect::<Vec<_>>(),
        vec![today.id],
        "today's, across every folder — and only today's"
    );
    assert_eq!(completed.total, 1);
}

/// Ticking a box records *when*, and unticking takes it back.
#[tokio::test]
async fn ticking_a_box_records_when_and_unticking_clears_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Buy milk")).await.unwrap();
    assert_eq!(page.completed_at, None, "precondition: never completed");

    ws.set_page_status(page.id.clone(), true).await.unwrap();
    let done = ws.get_page(page.id.clone()).await.unwrap();
    let stamp = done.completed_at.expect("a completed page knows when");

    // Local wall clock, not UTC: the Completed view compares dates and would hide the page from
    // "completed today" whenever UTC's date differs.
    assert!(
        !stamp.ends_with('Z') && stamp.contains('T'),
        "wall-clock ISO with no zone suffix, got {stamp}"
    );
    assert_eq!(
        stamp.len(),
        "2026-09-13T14:30:00".len(),
        "no milliseconds either: {stamp}"
    );

    ws.set_page_status(page.id.clone(), false).await.unwrap();
    assert_eq!(
        ws.get_page(page.id.clone()).await.unwrap().completed_at,
        None,
        "reopening takes the completion date with it, rather than leaving a \
         stale one for the next tick to look already-set"
    );
}

/// A limit of zero counts without reading.
#[tokio::test]
async fn a_limit_of_zero_returns_the_count_and_no_rows() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    for title in ["a", "b", "c"] {
        let page = ws.create_page(new_page(title)).await.unwrap();
        ws.set_page_status(page.id.clone(), true).await.unwrap();
    }

    let counted = ws
        .list_completed(CompletedScope::Inbox, 0, 0)
        .await
        .unwrap();
    assert_eq!(counted.total, 3);
    assert!(counted.pages.is_empty(), "no rows were asked for");
}

/// Today arrives already split, and the split is by the clock rather than by
/// the day.
#[tokio::test]
async fn todays_sections_separate_what_slipped_from_what_is_still_due() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    // Relative to the machine clock, as the view is. Yesterday is overdue at any hour, a bare date for
    // today never is, a time far enough ahead is not yet; the boundary itself is graded in core.
    let today = chrono::Local::now().date_naive();
    let yesterday = (today - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();
    let today_str = today.format("%Y-%m-%d").to_string();

    let slipped = ws
        .create_page(NewPage {
            scheduled_start: Some(yesterday.clone()),
            ..new_page("Yesterday's")
        })
        .await
        .unwrap();
    let all_day = ws
        .create_page(NewPage {
            scheduled_start: Some(today_str.clone()),
            ..new_page("Sometime today")
        })
        .await
        .unwrap();

    let sections = ws.list_today_sections().await.unwrap();
    let ids = |pages: &[pikos_ffi::workspace::PageSummary]| {
        pages.iter().map(|p| p.id.clone()).collect::<Vec<_>>()
    };
    assert_eq!(ids(&sections.overdue), vec![slipped.id.clone()]);
    assert_eq!(
        ids(&sections.today),
        vec![all_day.id.clone()],
        "a bare date for today is not overdue at any hour"
    );

    // Ticking it takes it out of both, rather than out of one.
    ws.set_page_status(slipped.id.clone(), true).await.unwrap();
    let after = ws.list_today_sections().await.unwrap();
    assert!(after.overdue.is_empty());
    assert_eq!(ids(&after.today), vec![all_day.id]);
}

/// Today read a window at a time holds what the whole read holds, in the same order.
#[tokio::test]
async fn todays_windows_add_up_to_its_sections() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let today = chrono::Local::now().date_naive();
    for (title, offset) in [
        ("Three days ago", -3),
        ("Two days ago", -2),
        ("Yesterday", -1),
        ("Today", 0),
    ] {
        ws.create_page(NewPage {
            scheduled_start: Some(
                (today + chrono::Duration::days(offset))
                    .format("%Y-%m-%d")
                    .to_string(),
            ),
            ..new_page(title)
        })
        .await
        .unwrap();
    }

    let whole = ws.list_today_sections().await.unwrap();
    let first = ws.list_today_window(None, 2).await.unwrap();
    let mut earlier: Vec<String> = first
        .earlier
        .pages
        .iter()
        .map(|p| p.title.clone())
        .collect();
    assert_eq!(first.earlier.total, Some(3));
    let mut next = first.earlier.next.clone();
    while let Some(cursor) = next {
        let window = ws.list_today_window(Some(cursor), 2).await.unwrap();
        assert!(
            window.today.is_empty(),
            "today's pages come with the first window only"
        );
        earlier.extend(window.earlier.pages.iter().map(|p| p.title.clone()));
        next = window.earlier.next;
    }
    assert_eq!(earlier, ["Three days ago", "Two days ago", "Yesterday"]);
    let titles = |pages: &[pikos_ffi::workspace::PageSummary]| {
        pages.iter().map(|p| p.title.clone()).collect::<Vec<_>>()
    };
    assert_eq!(
        titles(&whole.overdue),
        earlier,
        "the whole read's overdue is these, in this order"
    );
    assert_eq!(titles(&first.today), titles(&whole.today));
}

/// A search index starts with every open page and then catches up on what changed, no more.
#[tokio::test]
async fn an_index_gets_everything_once_and_then_only_what_changed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let kept = ws.create_page(new_page("Kept")).await.unwrap();
    let edited = ws.create_page(new_page("Edited")).await.unwrap();
    let finished = ws.create_page(new_page("Finished")).await.unwrap();

    let first = ws.index_changes(None).await.unwrap();
    assert!(first.everything);
    assert_eq!(first.pages.len(), 3);

    let quiet = ws.index_changes(Some(first.mark.clone())).await.unwrap();
    assert!(
        !quiet.everything && quiet.pages.is_empty() && quiet.removed.is_empty(),
        "{:?} {:?} {}",
        quiet.pages.iter().map(|p| &p.title).collect::<Vec<_>>(),
        quiet.removed,
        quiet.everything
    );

    ws.update_page(
        edited.id.clone(),
        PageEdit {
            title: Some("Edited again".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    ws.set_page_status(finished.id.clone(), true).await.unwrap();
    let later = ws.index_changes(Some(first.mark.clone())).await.unwrap();
    assert!(!later.everything);
    assert_eq!(
        later
            .pages
            .iter()
            .map(|p| p.title.as_str())
            .collect::<Vec<_>>(),
        ["Edited again"]
    );
    assert_eq!(
        later.removed,
        std::slice::from_ref(&finished.id),
        "a finished page leaves the index"
    );
    assert!(
        !later.pages.iter().any(|p| p.id == kept.id),
        "an untouched page isn't sent again"
    );

    let stranger = pikos_ffi::workspace::IndexMark {
        seq: 0,
        epoch: "another".into(),
    };
    assert!(
        ws.index_changes(Some(stranger)).await.unwrap().everything,
        "another epoch starts over"
    );
}

/// A list read a window at a time is the whole list, in order, with its total on the first.
#[tokio::test]
async fn windows_walk_a_folder_in_its_order_and_a_move_lands_between_neighbours() {
    use pikos_ffi::workspace::{ListScope, ListSort};
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let mut made = Vec::new();
    for n in 0..5 {
        made.push(
            ws.create_page(new_page(&format!("Page {n}")))
                .await
                .unwrap()
                .id,
        );
    }

    let first = ws
        .list_window(ListScope::Inbox, ListSort::Manual, None, 2)
        .await
        .unwrap();
    assert_eq!(first.total, Some(5));
    let mut seen: Vec<String> = first.pages.iter().map(|p| p.id.clone()).collect();
    let mut next = first.next;
    while let Some(cursor) = next {
        let window = ws
            .list_window(ListScope::Inbox, ListSort::Manual, Some(cursor), 2)
            .await
            .unwrap();
        assert_eq!(window.total, None, "only the first window counts");
        seen.extend(window.pages.iter().map(|p| p.id.clone()));
        next = window.next;
    }
    assert_eq!(
        seen, made,
        "the windows add up to the list, in manual order"
    );

    // The last page to between the first two, naming only its new neighbours.
    ws.move_pages(
        vec![made[4].clone()],
        Some(made[0].clone()),
        Some(made[1].clone()),
    )
    .await
    .unwrap();
    let after = ws
        .list_window(ListScope::Inbox, ListSort::Manual, None, 10)
        .await
        .unwrap();
    let order: Vec<String> = after.pages.iter().map(|p| p.id.clone()).collect();
    assert_eq!(
        order,
        vec![
            made[0].clone(),
            made[4].clone(),
            made[1].clone(),
            made[2].clone(),
            made[3].clone()
        ]
    );

    assert!(
        ws.list_window(
            ListScope::Inbox,
            ListSort::Manual,
            Some("not a cursor".into()),
            2
        )
        .await
        .is_err(),
        "a made-up cursor is refused rather than read as the top"
    );
}

/// The switcher's counts come from counting, and say what the lists they badge hold.
#[tokio::test]
async fn view_counts_match_the_lists_they_badge() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let today = chrono::Local::now().date_naive();
    let day = |offset: i64| {
        (today + chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string()
    };
    let work = ws.create_folder("Work".to_string(), None).await.unwrap();
    for (title, start, folder) in [
        ("Slipped", Some(day(-1)), None),
        ("Today", Some(day(0)), Some(work.id.clone())),
        ("Thursday", Some(day(3)), Some(work.id.clone())),
        ("Someday", None, None),
    ] {
        ws.create_page(NewPage {
            scheduled_start: start,
            folder_id: folder,
            ..new_page(title)
        })
        .await
        .unwrap();
    }
    let done = ws
        .create_page(NewPage {
            folder_id: Some(work.id.clone()),
            ..new_page("Finished")
        })
        .await
        .unwrap();
    ws.set_page_status(done.id, true).await.unwrap();

    let counts = ws.view_counts().await.unwrap();
    let sections = ws.list_today_sections().await.unwrap();
    let upcoming: usize = ws
        .list_upcoming()
        .await
        .unwrap()
        .iter()
        .map(|d| d.pages.len())
        .sum();
    let inbox = ws
        .list_pages(PageQuery {
            folder: Some(FolderScope::Inbox),
            open_only: Some(true),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(
        counts.today,
        (sections.overdue.len() + sections.today.len()) as i64
    );
    assert_eq!(counts.upcoming, upcoming as i64);
    assert_eq!(counts.inbox, inbox.len() as i64);
    assert_eq!(
        counts.folders.get(&work.id),
        Some(&2),
        "the finished page isn't counted"
    );
}

/// Upcoming's window, at both ends.
#[tokio::test]
async fn upcoming_spans_seven_days_and_keeps_the_last_days_timed_pages() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let today = chrono::Local::now().date_naive();
    let day = |offset: i64| {
        (today + chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string()
    };

    let mut expected: Vec<(String, Vec<String>)> = Vec::new();
    for offset in [0_i64, 3, 6] {
        let timed = ws
            .create_page(NewPage {
                scheduled_start: Some(format!("{}T14:00:00", day(offset))),
                ..new_page(&format!("timed +{offset}"))
            })
            .await
            .unwrap();
        expected.push((day(offset), vec![timed.id]));
    }
    // The eighth day is out.
    ws.create_page(NewPage {
        scheduled_start: Some(format!("{}T09:00:00", day(7))),
        ..new_page("too far")
    })
    .await
    .unwrap();
    // So is yesterday — Upcoming does not carry the backlog.
    ws.create_page(NewPage {
        scheduled_start: Some(day(-1)),
        ..new_page("already slipped")
    })
    .await
    .unwrap();

    let days = ws.list_upcoming().await.unwrap();
    let actual: Vec<(String, Vec<String>)> = days
        .into_iter()
        .map(|d| (d.date, d.pages.into_iter().map(|p| p.id).collect()))
        .collect();
    assert_eq!(actual, expected);
}

/// Only days holding something get a section, and the pages inside one are in
/// schedule order rather than in creation order.
#[tokio::test]
async fn upcoming_skips_empty_days_and_orders_within_one() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let today = chrono::Local::now().date_naive();
    let in_two = (today + chrono::Duration::days(2))
        .format("%Y-%m-%d")
        .to_string();

    // Created late-first, so creation order and schedule order disagree.
    let late = ws
        .create_page(NewPage {
            scheduled_start: Some(format!("{in_two}T17:00:00")),
            ..new_page("Evening")
        })
        .await
        .unwrap();
    let early = ws
        .create_page(NewPage {
            scheduled_start: Some(format!("{in_two}T08:00:00")),
            ..new_page("Morning")
        })
        .await
        .unwrap();

    let days = ws.list_upcoming().await.unwrap();
    assert_eq!(days.len(), 1, "the empty days in between get no section");
    assert_eq!(days[0].date, in_two);
    assert_eq!(
        days[0]
            .pages
            .iter()
            .map(|p| p.id.clone())
            .collect::<Vec<_>>(),
        vec![early.id, late.id],
        "soonest first, not newest first"
    );
}

/// Finished work is not what is coming.
#[tokio::test]
async fn upcoming_lists_open_work_only() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let today = chrono::Local::now().date_naive();
    let tomorrow = (today + chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let done = ws
        .create_page(NewPage {
            scheduled_start: Some(format!("{tomorrow}T09:00:00")),
            ..new_page("Already handled")
        })
        .await
        .unwrap();
    ws.set_page_status(done.id.clone(), true).await.unwrap();

    assert!(
        ws.list_upcoming().await.unwrap().is_empty(),
        "a finished page is not upcoming work"
    );
}

/// An account and its calendars arrive in one read, dormant accounts included.
#[tokio::test]
async fn sync_status_lists_accounts_with_their_calendars() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    seed_account(
        &tmp.path,
        "acct",
        "Fastmail",
        &[("cal-work", "Work"), ("cal-home", "Home")],
    )
    .await;

    let status = ws.sync_status().await.unwrap();
    assert_eq!(status.len(), 1);
    assert_eq!(status[0].account.display_name, "Fastmail");
    assert!(!status[0].account.reconnect_needed);

    let mut names: Vec<String> = status[0]
        .calendars
        .iter()
        .map(|c| c.display_name.clone())
        .collect();
    names.sort();
    assert_eq!(names, vec!["Home".to_string(), "Work".to_string()]);
}

/// A rejected credential has to reach the screen.
#[tokio::test]
async fn an_account_needing_reconnection_says_so() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    seed_account(&tmp.path, "acct", "Fastmail", &[("cal-work", "Work")]).await;

    {
        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        pikos_db::set_reconnect_needed_impl(&pool, "acct", true)
            .await
            .unwrap();
    }

    assert!(ws.sync_status().await.unwrap()[0].account.reconnect_needed);
}

/// Toggling a calendar round-trips, and the returned row is the new state
/// rather than the old one — a screen that redrew from the argument it sent
/// would be right by luck.
#[tokio::test]
async fn a_calendar_can_be_switched_off_and_back_on() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    seed_account(&tmp.path, "acct", "Fastmail", &[("cal-work", "Work")]).await;

    let id = ws.sync_status().await.unwrap()[0].calendars[0].id.clone();

    let off = ws.set_calendar_enabled(id.clone(), false).await.unwrap();
    assert!(!off.enabled);
    assert!(!ws.sync_status().await.unwrap()[0].calendars[0].enabled);

    let on = ws.set_calendar_enabled(id.clone(), true).await.unwrap();
    assert!(on.enabled);
    assert!(ws.sync_status().await.unwrap()[0].calendars[0].enabled);
}

/// A server that cannot be reached is not a broken workspace.
#[tokio::test]
async fn an_unreachable_server_reads_as_a_network_problem() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    // `.invalid` is reserved by RFC 2606, so it never resolves.
    match ws
        .connect_caldav(
            "https://nothing.invalid/dav/".to_string(),
            "someone".to_string(),
            "hunter2".to_string(),
        )
        .await
    {
        Err(WorkspaceError::Network { .. }) => {}
        other => panic!("expected Network, got {other:?}"),
    }

    assert!(
        ws.sync_status().await.unwrap().is_empty(),
        "a failed connection stores nothing — discovery runs before the write"
    );
}

/// Repairing an account that does not exist is a not-found, not a crash.
#[tokio::test]
async fn reconnecting_an_unknown_account_is_an_error_rather_than_a_panic() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    assert!(ws
        .reconnect_caldav("nope".to_string(), "hunter2".to_string())
        .await
        .is_err());
}

/// Seed an account and its calendars directly.
async fn seed_account(path: &str, account_id: &str, name: &str, calendars: &[(&str, &str)]) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    let now = "2026-01-01T00:00:00.000Z";
    sqlx::query(
        "INSERT INTO sync_account
           (id, provider, display_name, auth_kind, created_at, updated_at)
         VALUES (?, 'caldav', ?, 'basic', ?, ?)",
    )
    .bind(account_id)
    .bind(name)
    .bind(now)
    .bind(now)
    .execute(&pool)
    .await
    .unwrap();

    for (calendar_id, display) in calendars {
        sqlx::query(
            "INSERT INTO sync_calendar
               (id, account_id, calendar_id, display_name, enabled, created_at, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(format!("sc-{calendar_id}"))
        .bind(account_id)
        .bind(calendar_id)
        .bind(display)
        .bind(now)
        .bind(now)
        .execute(&pool)
        .await
        .unwrap();
    }
}

/// Moving a page replaces its date rather than adding a second one.
#[tokio::test]
async fn setting_a_date_replaces_the_one_that_was_there() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Dentist")
        })
        .await
        .unwrap();

    let moved = ws
        .set_page_schedule(
            page.id.clone(),
            "2099-03-20T14:00:00".to_string(),
            Some("2099-03-20T15:00:00".to_string()),
        )
        .await
        .unwrap();
    assert_eq!(
        moved.scheduled_start.as_deref(),
        Some("2099-03-20T14:00:00")
    );
    assert_eq!(moved.scheduled_end.as_deref(), Some("2099-03-20T15:00:00"));

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let rows = pikos_db::list_page_schedules_impl(&pool, &page.id)
        .await
        .unwrap();
    assert_eq!(
        rows.len(),
        1,
        "the old row is gone, not sitting behind the new one: {rows:?}"
    );
}

async fn refuse_inserts_into(path: &str, table: &'static str) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    sqlx::query(sqlx::AssertSqlSafe(format!(
        "CREATE TRIGGER refuse BEFORE INSERT ON {table} BEGIN SELECT RAISE(ABORT, 'refused'); END"
    )))
    .execute(&pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn a_move_that_stops_partway_leaves_the_page_on_its_old_date() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Dentist")
        })
        .await
        .unwrap();
    refuse_inserts_into(&tmp.path, "page_schedules").await;

    ws.set_page_schedule(page.id.clone(), "2099-03-20T14:00:00".to_string(), None)
        .await
        .unwrap_err();

    let after = ws.get_page(page.id).await.unwrap();
    assert_eq!(
        after.scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00")
    );
}

#[tokio::test]
async fn a_repeating_pages_tick_that_stops_partway_leaves_the_series_as_it_was() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = weekly_standup(&ws, "FREQ=WEEKLY;BYDAY=MO").await;
    refuse_inserts_into(&tmp.path, "page_schedules").await;

    ws.set_page_status(id.clone(), true).await.unwrap_err();

    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(
        pages.len(),
        1,
        "no finished copy without its series moving on"
    );
    assert_eq!(pages[0].id, id);
    assert_eq!(
        pages[0].scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00")
    );
}

/// A page with no date can be given one — the case quick add cannot reach
/// afterwards, and the reason this exists.
#[tokio::test]
async fn an_unscheduled_page_can_be_given_a_date() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Someday")).await.unwrap();
    assert_eq!(page.scheduled_start, None, "precondition: no date");

    let scheduled = ws
        .set_page_schedule(page.id.clone(), "2099-04-01".to_string(), None)
        .await
        .unwrap();
    assert_eq!(scheduled.scheduled_start.as_deref(), Some("2099-04-01"));
}

/// Timed and all-day are the same field in two shapes, so converting between
/// them is just writing the other one.
#[tokio::test]
async fn a_timed_page_can_become_all_day_and_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Conference")
        })
        .await
        .unwrap();

    let all_day = ws
        .set_page_schedule(page.id.clone(), "2099-03-16".to_string(), None)
        .await
        .unwrap();
    assert_eq!(all_day.scheduled_start.as_deref(), Some("2099-03-16"));

    let timed = ws
        .set_page_schedule(page.id.clone(), "2099-03-16T11:00:00".to_string(), None)
        .await
        .unwrap();
    assert_eq!(
        timed.scheduled_start.as_deref(),
        Some("2099-03-16T11:00:00")
    );
}

/// A multi-day all-day span survives, which is what the matching-shapes rule
/// protects.
#[tokio::test]
async fn an_all_day_span_keeps_both_ends() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Holiday")).await.unwrap();

    let spanned = ws
        .set_page_schedule(
            page.id.clone(),
            "2099-07-01".to_string(),
            Some("2099-07-08".to_string()),
        )
        .await
        .unwrap();
    assert_eq!(spanned.scheduled_start.as_deref(), Some("2099-07-01"));
    assert_eq!(spanned.scheduled_end.as_deref(), Some("2099-07-08"));
}

/// Mixed shapes are refused rather than stored.
#[tokio::test]
async fn a_start_and_end_of_different_shapes_are_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Muddle")).await.unwrap();

    for (start, end) in [
        ("2099-07-01", "2099-07-08T15:00:00"),
        ("2099-07-01T09:00:00", "2099-07-08"),
    ] {
        match ws
            .set_page_schedule(page.id.clone(), start.to_string(), Some(end.to_string()))
            .await
        {
            Err(WorkspaceError::InvalidInput { .. }) => {}
            other => panic!("expected InvalidInput for {start}..{end}, got {other:?}"),
        }
    }
    assert_eq!(
        ws.get_page(page.id.clone()).await.unwrap().scheduled_start,
        None,
        "and nothing was written"
    );
}

/// An end before its start is refused.
#[tokio::test]
async fn an_end_before_the_start_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Backwards")).await.unwrap();

    match ws
        .set_page_schedule(
            page.id.clone(),
            "2099-07-08T15:00:00".to_string(),
            Some("2099-07-08T14:00:00".to_string()),
        )
        .await
    {
        Err(WorkspaceError::InvalidInput { .. }) => {}
        other => panic!("expected InvalidInput, got {other:?}"),
    }
}

async fn weekly_standup(ws: &Workspace, rrule: &str) -> String {
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    // 2099-03-16 is a Monday.
    ws.set_recurrence(
        page.id.clone(),
        rrule.to_string(),
        "2099-03-16T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    page.id
}

#[tokio::test]
async fn moving_a_weekly_series_to_another_weekday_moves_the_rule_with_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = weekly_standup(&ws, "FREQ=WEEKLY;BYDAY=MO").await;

    ws.set_page_schedule(id.clone(), "2099-03-18T09:00:00".to_string(), None)
        .await
        .unwrap();
    drop(ws);

    let reopened = Workspace::open(tmp.path.clone()).await.unwrap();
    assert_eq!(
        reopened
            .get_page(id.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some("2099-03-18T09:00:00"),
        "the head stays on the Wednesday after a relaunch"
    );
    match reopened.page_repeat(id).await.unwrap() {
        PageRepeat::Editable { repeat, .. } => {
            assert_eq!(repeat.weekdays, [2], "every Wednesday now")
        }
        other => panic!("expected an editable weekly repeat, got {other:?}"),
    }
}

#[tokio::test]
async fn a_series_moved_to_a_day_its_rule_skips_lands_on_one_it_yields() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = weekly_standup(&ws, "FREQ=WEEKLY;BYDAY=MO,WE,FR").await;

    // 2099-03-24 is a Tuesday, a week out, so the snap has to pick the Wednesday after it.
    let page = ws
        .set_page_schedule(id, "2099-03-24T09:00:00".to_string(), None)
        .await
        .unwrap();
    assert_eq!(page.scheduled_start.as_deref(), Some("2099-03-25T09:00:00"));
}

/// A calendar's page is refused by the data layer's own guard, reached through
/// this path like any other.
#[tokio::test]
async fn a_calendar_owned_page_refuses_a_date_change() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    link_to_a_calendar(&tmp.path, &page.id).await;

    match ws
        .set_page_schedule(page.id.clone(), "2099-03-18T09:00:00".to_string(), None)
        .await
    {
        Err(WorkspaceError::Refused { .. }) => {}
        other => panic!("expected Refused, got {other:?}"),
    }
    assert_eq!(
        ws.get_page(page.id.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some("2099-03-16T09:00:00"),
        "and the date the calendar owns is unchanged"
    );
}

/// Nonsense in, error out — rather than a row nothing can read back.
#[tokio::test]
async fn a_malformed_date_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Whenever")).await.unwrap();

    for bad in ["", "tomorrow", "2099-13-45", "2099-07-01T25:00:00"] {
        match ws
            .set_page_schedule(page.id.clone(), bad.to_string(), None)
            .await
        {
            Err(WorkspaceError::InvalidInput { .. }) => {}
            other => panic!("expected InvalidInput for {bad:?}, got {other:?}"),
        }
    }
}

/// A page that does not repeat says so, rather than reporting a repeat of
/// nothing.
#[tokio::test]
async fn a_plain_page_has_no_repeat() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Once")).await.unwrap();
    assert!(matches!(
        ws.page_repeat(page.id).await.unwrap(),
        PageRepeat::Never
    ));
}

/// Setting a repeat, reading it back, and changing it — the round-trip the
/// picker depends on.
#[tokio::test]
async fn a_repeat_survives_being_read_back_and_changed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();

    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 2,
            weekdays: vec![0, 2],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();

    match ws.page_repeat(page.id.clone()).await.unwrap() {
        PageRepeat::Editable { repeat, label } => {
            assert_eq!(repeat.freq, RepeatFreq::Weekly);
            assert_eq!(repeat.interval, 2);
            assert_eq!(repeat.weekdays, vec![0u32, 2]);
            assert!(!label.is_empty(), "a repeat is described, not just flagged");
        }
        other => panic!("expected Editable, got {other:?}"),
    }

    // Changing a repeat rewrites the one rule; two rules would expand the series twice.
    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Daily,
            interval: 1,
            weekdays: vec![],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let rules = pikos_db::list_recurrence_rules_impl(&pool).await.unwrap();
    assert_eq!(rules.len(), 1, "one rule, rewritten: {rules:?}");
    assert!(rules[0].rrule.contains("FREQ=DAILY"), "{}", rules[0].rrule);
}

#[tokio::test]
async fn a_new_repeat_that_starts_later_than_the_page_carries_its_end_along() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let sunday = ws
        .create_page(NewPage {
            scheduled_start: Some("2026-06-07T15:00:00".to_string()),
            scheduled_end: Some("2026-06-07T16:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();

    ws.set_recurrence(
        sunday.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR".to_string(),
        "2026-06-07T15:00:00".to_string(),
        Some("2026-06-07T16:00:00".to_string()),
        "Europe/London".to_string(),
    )
    .await
    .unwrap();

    let page = ws.get_page(sunday.id).await.unwrap();
    assert_eq!(page.scheduled_start.as_deref(), Some("2026-06-08T15:00:00"));
    assert_eq!(page.scheduled_end.as_deref(), Some("2026-06-08T16:00:00"));
}

#[test]
fn a_repeat_no_page_has_yet_is_edited_as_a_stored_one_is() {
    let ides = "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15".to_string();
    let PageRepeat::Editable { repeat, .. } = read_repeat(ides.clone()) else {
        panic!("a yearly date is editable");
    };
    assert!(repeat.keeps_pattern);
    let ending = Repeat {
        ends: RepeatEnds::AfterCount { count: 3 },
        ..repeat
    };
    let written = write_repeat(ending, Some(ides)).unwrap();
    assert!(written.contains("BYMONTHDAY=15"), "{written}");
    assert!(written.contains("COUNT=3"), "{written}");

    assert!(matches!(
        read_repeat("FREQ=YEARLY;BYWEEKNO=20".to_string()),
        PageRepeat::Fixed { .. }
    ));
}

#[test]
fn a_repeat_no_page_has_yet_moves_its_day_to_the_rule_or_its_rule_to_the_day() {
    let mondays = "FREQ=WEEKLY;BYDAY=MO".to_string();
    let sunday = "2026-06-07".to_string();

    let placed = place_on_repeat(mondays.clone(), sunday.clone(), None);
    assert_eq!(placed.scheduled_start, "2026-06-08");
    assert_eq!(placed.rrule, mondays);

    let moved = move_repeat(mondays, sunday.clone(), None);
    assert_eq!(moved.scheduled_start, sunday);
    assert!(moved.rrule.contains("BYDAY=SU"), "{}", moved.rrule);
}

#[tokio::test]
async fn every_repeating_page_is_labelled_with_its_rule_and_no_other_page_is() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    ws.create_page(new_page("Once")).await.unwrap();
    let standup = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    ws.set_page_repeat(
        standup.id.clone(),
        Repeat {
            freq: RepeatFreq::Daily,
            interval: 1,
            weekdays: vec![],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();

    let label = RepeatLabel {
        short: "Daily".to_string(),
        full: "Every day".to_string(),
    };
    assert_eq!(
        ws.repeat_labels().await.unwrap(),
        std::collections::HashMap::from([(standup.id, label)])
    );
}

#[test]
fn a_repeats_short_label_names_its_days_and_the_full_one_says_the_whole_rule() {
    let label = repeat_label("FREQ=WEEKLY;BYDAY=TU,TH".to_string());
    assert_eq!(label.short, "Tue, Thu");
    assert_eq!(label.full, "Every week on Tuesday, Thursday");

    let unreadable = repeat_label("not a rule".to_string());
    assert_eq!(unreadable.short, "Repeats");
    assert_eq!(unreadable.full, "Repeats");
}

/// The anchor moves with the rule.
#[tokio::test]
async fn changing_the_weekday_moves_the_head_onto_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    // 2099-03-16 is a Monday.
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();

    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 1,
            weekdays: vec![0],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        ws.get_page(page.id.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some("2099-03-16T09:00:00"),
        "precondition: the head sits on its Monday"
    );

    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 1,
            weekdays: vec![2],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        ws.get_page(page.id.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some("2099-03-18T09:00:00"),
        "the head follows the rule onto the Wednesday"
    );

    // The rule's own anchor moves too: one left on a Monday under BYDAY=WE is a start the rule never
    // yields, which anything reading the rule row directly would have to second-guess.
    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let rule = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
        .await
        .unwrap()
        .expect("the rule is still there");
    assert_eq!(
        rule.scheduled_start, "2099-03-18T09:00:00",
        "the rule's anchor is snapped onto a day it yields"
    );
}

/// Weekdays are dropped when the frequency cannot carry them.
#[tokio::test]
async fn switching_away_from_weekly_drops_the_weekdays() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Report")
        })
        .await
        .unwrap();

    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Monthly,
            interval: 1,
            weekdays: vec![0, 2, 4],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let rules = pikos_db::list_recurrence_rules_impl(&pool).await.unwrap();
    assert!(
        !rules[0].rrule.contains("BYDAY"),
        "weekdays should not survive onto a monthly rule: {}",
        rules[0].rrule
    );
}

/// Stopping a repeat leaves the page, on the date it was last sitting on.
#[tokio::test]
async fn removing_a_repeat_keeps_the_page_and_its_date() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    ws.set_page_repeat(
        page.id.clone(),
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 1,
            weekdays: vec![0],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();

    ws.remove_page_repeat(page.id.clone()).await.unwrap();

    let after = ws.get_page(page.id.clone()).await.unwrap();
    assert_eq!(
        after.scheduled_start.as_deref(),
        Some("2099-03-16T09:00:00")
    );
    assert!(matches!(
        ws.page_repeat(page.id).await.unwrap(),
        PageRepeat::Never
    ));
}

/// Removing a repeat a page does not have is a no-op, not an error.
#[tokio::test]
async fn removing_a_repeat_that_is_not_there_is_harmless() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Once")).await.unwrap();
    ws.remove_page_repeat(page.id.clone()).await.unwrap();
    assert!(matches!(
        ws.page_repeat(page.id).await.unwrap(),
        PageRepeat::Never
    ));
}

/// A repeat needs somewhere to start.
#[tokio::test]
async fn a_page_with_no_date_cannot_be_made_to_repeat() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Someday")).await.unwrap();

    match ws
        .set_page_repeat(
            page.id.clone(),
            Repeat {
                freq: RepeatFreq::Daily,
                interval: 1,
                weekdays: vec![],
                month_week: None,
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            },
        )
        .await
    {
        Err(WorkspaceError::Refused { message }) => {
            assert!(message.contains("date"), "explains itself: {message}")
        }
        other => panic!("expected Refused, got {other:?}"),
    }
    assert!(matches!(
        ws.page_repeat(page.id).await.unwrap(),
        PageRepeat::Never
    ));
}

/// The phone locks exactly what the desktop locks, and saves what it doesn't lock back
/// unchanged.
// qa: IOS-07:3
#[tokio::test]
async fn every_rule_the_desktop_edits_opens_and_saves_unchanged_on_the_phone() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();

    let corpus: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../pikos-core/tests/corpus/recurrence.json"),
        )
        .unwrap(),
    )
    .unwrap();
    let mut cases: Vec<(String, bool)> = corpus["degradeCases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|case| {
            (
                case["rrule"].as_str().unwrap().to_string(),
                case["degrades"]["value"].as_bool().unwrap(),
            )
        })
        .collect();
    for rrule in [
        "FREQ=MONTHLY;BYDAY=5FR",
        "FREQ=MONTHLY;BYDAY=1MO,3MO",
        "FREQ=WEEKLY;BYDAY=2TU",
        "FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=-1;COUNT=8",
    ] {
        cases.push((rrule.to_string(), false));
    }

    let mut locked_seen = 0;
    for (rrule, degrades) in cases {
        let page = ws
            .create_page(NewPage {
                scheduled_start: Some("2026-01-05T09:00:00".to_string()),
                ..new_page(&rrule)
            })
            .await
            .unwrap();
        let written = ws
            .set_recurrence(
                page.id.clone(),
                rrule.clone(),
                "2026-01-05T09:00:00".to_string(),
                None,
                "UTC".to_string(),
            )
            .await;
        if degrades {
            if written.is_err() {
                continue;
            }
            locked_seen += 1;
            match ws.page_repeat(page.id.clone()).await.unwrap() {
                PageRepeat::Fixed { .. } => {}
                other => panic!("{rrule} locks on the desktop, so on the phone too, got {other:?}"),
            }
            let daily = Repeat {
                freq: RepeatFreq::Daily,
                interval: 1,
                weekdays: vec![],
                month_week: None,
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            };
            assert!(
                matches!(
                    ws.set_page_repeat(page.id.clone(), daily).await,
                    Err(WorkspaceError::Refused { .. })
                ),
                "{rrule} refuses a write from a stale sheet"
            );
            continue;
        }

        written.unwrap_or_else(|e| panic!("{rrule} should be accepted: {e:?}"));
        let repeat = match ws.page_repeat(page.id.clone()).await.unwrap() {
            PageRepeat::Editable { repeat, .. } => repeat,
            other => {
                panic!("{rrule} is editable on the desktop, so on the phone too, got {other:?}")
            }
        };
        ws.set_page_repeat(page.id.clone(), repeat).await.unwrap();
        let saved = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
            .await
            .unwrap()
            .expect("the rule is still there");
        assert_eq!(
            pikos_recurrence::parse_rrule(&saved.rrule),
            pikos_recurrence::parse_rrule(&rrule),
            "{rrule} saved back as {}",
            saved.rrule
        );
    }
    assert!(locked_seen > 0, "the corpus exercised the lock");
}

/// A pattern the phone's fields can't name survives an interval change, and a new frequency
/// replaces it, as on the desktop.
// qa: IOS-07:3
#[tokio::test]
async fn a_richer_rule_keeps_its_pattern_until_its_frequency_changes() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-27T09:00:00".to_string()),
            ..new_page("Payroll")
        })
        .await
        .unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1".to_string(),
        "2099-03-27T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let mut repeat = match ws.page_repeat(page.id.clone()).await.unwrap() {
        PageRepeat::Editable { repeat, label } => {
            assert!(
                !label.is_empty(),
                "the pattern is described, since no field shows it"
            );
            repeat
        }
        other => panic!("expected an editable repeat, got {other:?}"),
    };
    assert!(repeat.keeps_pattern);
    assert!(repeat.weekdays.is_empty(), "not passed off as every Friday");

    repeat.interval = 2;
    repeat.ends = RepeatEnds::AfterCount { count: 6 };
    ws.set_page_repeat(page.id.clone(), repeat.clone())
        .await
        .unwrap();
    let rule = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
        .await
        .unwrap()
        .unwrap();
    let saved = pikos_recurrence::parse_rrule(&rule.rrule).unwrap();
    assert_eq!(saved.interval, 2);
    assert_eq!(saved.count, Some(6));
    assert_eq!(
        saved.bysetpos,
        Some(vec![-1]),
        "still the last one: {}",
        rule.rrule
    );
    assert_eq!(
        saved.byweekday,
        Some(vec![4]),
        "still a Friday: {}",
        rule.rrule
    );

    repeat.freq = RepeatFreq::Weekly;
    ws.set_page_repeat(page.id.clone(), repeat).await.unwrap();
    let rule = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
        .await
        .unwrap()
        .unwrap();
    assert!(!rule.rrule.contains("BYSETPOS"), "{}", rule.rrule);
}

/// The desktop's richer presets survive the round-trip: a week of the month,
/// and both ways a repeat can stop.
#[tokio::test]
async fn a_week_of_the_month_and_an_end_survive_being_read_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    // 2099-03-17 is the third Tuesday of its month.
    for (pattern, rrule_has) in [
        (
            Repeat {
                freq: RepeatFreq::Monthly,
                interval: 1,
                weekdays: vec![1],
                month_week: Some(3),
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            },
            "BYDAY=3TU",
        ),
        (
            Repeat {
                freq: RepeatFreq::Monthly,
                interval: 1,
                weekdays: vec![1],
                month_week: Some(-1),
                ends: RepeatEnds::AfterCount { count: 6 },
                keeps_pattern: false,
            },
            "COUNT=6",
        ),
        (
            Repeat {
                freq: RepeatFreq::Weekly,
                interval: 2,
                weekdays: vec![1],
                month_week: None,
                ends: RepeatEnds::OnDay {
                    day: "2099-06-30".to_string(),
                },
                keeps_pattern: false,
            },
            "UNTIL=20990630",
        ),
    ] {
        let page = ws
            .create_page(NewPage {
                scheduled_start: Some("2099-03-17T09:00:00".to_string()),
                ..new_page(rrule_has)
            })
            .await
            .unwrap();
        ws.set_page_repeat(page.id.clone(), pattern.clone())
            .await
            .unwrap();

        let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
        let rule = pikos_db::get_recurrence_rule_impl(&pool, &page.id)
            .await
            .unwrap()
            .expect("a rule was written");
        assert!(rule.rrule.contains(rrule_has), "{}", rule.rrule);

        match ws.page_repeat(page.id.clone()).await.unwrap() {
            PageRepeat::Editable { repeat, .. } => assert_eq!(repeat, pattern),
            other => panic!("{rrule_has} should stay editable, got {other:?}"),
        }
    }
}

/// A week of the month needs a monthly repeat naming one weekday, and an end
/// has to leave at least one occurrence.
#[tokio::test]
async fn a_repeat_the_rule_layer_could_not_enumerate_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-17T09:00:00".to_string()),
            ..new_page("Report")
        })
        .await
        .unwrap();

    for (pattern, what) in [
        (
            Repeat {
                freq: RepeatFreq::Weekly,
                interval: 1,
                weekdays: vec![1],
                month_week: Some(3),
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            },
            "a week of the month on a weekly repeat",
        ),
        (
            Repeat {
                freq: RepeatFreq::Monthly,
                interval: 1,
                weekdays: vec![1, 3],
                month_week: Some(3),
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            },
            "two weekdays for one week of the month",
        ),
        (
            Repeat {
                freq: RepeatFreq::Monthly,
                interval: 1,
                weekdays: vec![1],
                month_week: Some(5),
                ends: RepeatEnds::Never,
                keeps_pattern: false,
            },
            "a fifth week",
        ),
        (
            Repeat {
                freq: RepeatFreq::Daily,
                interval: 1,
                weekdays: vec![],
                month_week: None,
                ends: RepeatEnds::AfterCount { count: 0 },
                keeps_pattern: false,
            },
            "no occurrences at all",
        ),
        (
            Repeat {
                freq: RepeatFreq::Daily,
                interval: 1,
                weekdays: vec![],
                month_week: None,
                ends: RepeatEnds::OnDay {
                    day: "June 30".to_string(),
                },
                keeps_pattern: false,
            },
            "an end day that is not a date",
        ),
    ] {
        match ws.set_page_repeat(page.id.clone(), pattern).await {
            Err(WorkspaceError::InvalidInput { .. }) => {}
            other => panic!("{what} should be refused, got {other:?}"),
        }
    }
}

/// A calendar's repeat is upstream's.
#[tokio::test]
async fn a_calendar_owned_repeat_is_locked() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2099-03-16T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    link_to_a_calendar(&tmp.path, &page.id).await;

    match ws.page_repeat(page.id.clone()).await.unwrap() {
        PageRepeat::Fixed { .. } => {}
        other => panic!("expected Fixed for a mirror, got {other:?}"),
    }
    assert!(
        ws.remove_page_repeat(page.id.clone()).await.is_err(),
        "and the calendar's rule cannot be deleted from here"
    );
}

/// An interval of zero would build a rule that never yields.
#[tokio::test]
async fn an_interval_of_zero_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws
        .create_page(NewPage {
            scheduled_start: Some("2099-03-16T09:00:00".to_string()),
            ..new_page("Standup")
        })
        .await
        .unwrap();

    for bad in [
        Repeat {
            freq: RepeatFreq::Daily,
            interval: 0,
            weekdays: vec![],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 1,
            weekdays: vec![9],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    ] {
        match ws.set_page_repeat(page.id.clone(), bad).await {
            Err(WorkspaceError::InvalidInput { .. }) => {}
            other => panic!("expected InvalidInput, got {other:?}"),
        }
    }
    assert!(matches!(
        ws.page_repeat(page.id).await.unwrap(),
        PageRepeat::Never
    ));
}

/// Seeds a daily series and returns its id and the head's first occurrence.
async fn daily_series(ws: &Workspace, title: &str, from: &str) -> (String, String) {
    let page = ws.create_page(new_page(title)).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        format!("{from}T09:00:00"),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    let head = ws.get_page(page.id.clone()).await.unwrap();
    (
        page.id,
        head.scheduled_start.expect("the head is scheduled"),
    )
}

#[tokio::test]
async fn deleting_a_date_advances_the_head_past_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    ws.delete_occurrence(id.clone(), first[..10].to_string())
        .await
        .unwrap();

    let after = ws.get_page(id).await.unwrap();
    assert_eq!(
        after.scheduled_start.as_deref(),
        Some("2099-03-03T09:00:00"),
        "the series carries on at the next occurrence"
    );
    assert_eq!(
        after.status, "not_started",
        "dropping one occurrence does not finish the series"
    );
}

#[tokio::test]
async fn a_deleted_date_leaves_no_page() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    ws.delete_occurrence(id.clone(), first[..10].to_string())
        .await
        .unwrap();

    let completed = ws
        .list_completed(CompletedScope::Inbox, 50, 0)
        .await
        .unwrap();
    assert_eq!(
        completed.total,
        0,
        "deleting a date writes no page: {:?}",
        completed.pages.iter().map(|p| &p.title).collect::<Vec<_>>()
    );
}

#[tokio::test]
async fn restoring_a_deleted_date_brings_it_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;
    let date = first[..10].to_string();

    ws.delete_occurrence(id.clone(), date.clone())
        .await
        .unwrap();
    assert_ne!(
        ws.get_page(id.clone()).await.unwrap().scheduled_start,
        Some(first.clone()),
        "precondition: it moved on"
    );

    ws.restore_occurrence(id.clone(), date).await.unwrap();

    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        Some(first),
        "the head returns to the restored occurrence"
    );
}

/// Both halves are safe to retry.
#[tokio::test]
async fn deleting_and_restoring_a_date_are_both_repeatable() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;
    let date = first[..10].to_string();

    ws.delete_occurrence(id.clone(), date.clone())
        .await
        .unwrap();
    let once = ws.get_page(id.clone()).await.unwrap().scheduled_start;
    ws.delete_occurrence(id.clone(), date.clone())
        .await
        .unwrap();
    assert_eq!(
        ws.get_page(id.clone()).await.unwrap().scheduled_start,
        once,
        "deleting the same date twice must not eat another occurrence"
    );

    ws.restore_occurrence(id.clone(), date.clone())
        .await
        .unwrap();
    let back = ws.get_page(id.clone()).await.unwrap().scheduled_start;
    ws.restore_occurrence(id.clone(), date).await.unwrap();
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        back,
        "and restoring twice is the same as once"
    );
}

/// A date the series never produced is not an error.
#[tokio::test]
async fn deleting_a_date_outside_the_series_changes_nothing() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Weekly review", "2099-03-02").await;
    // Weekly from a Monday, so the Tuesday is a date the rule never yields.
    ws.set_page_repeat(
        id.clone(),
        Repeat {
            freq: RepeatFreq::Weekly,
            interval: 1,
            weekdays: vec![0],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .unwrap();
    let before = ws.get_page(id.clone()).await.unwrap().scheduled_start;

    ws.delete_occurrence(id.clone(), "2099-03-03".to_string())
        .await
        .unwrap();

    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        before,
        "the head is unmoved by a date the rule cannot match: {first}"
    );
}

/// Completing the occurrence you tapped, not the one you owe.
#[tokio::test]
async fn completing_a_particular_occurrence_leaves_the_backlog_alone() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    let result = ws
        .complete_recurring_occurrence(
            id.clone(),
            Some(Occurrence {
                original_date: "2099-03-04".to_string(),
                scheduled_start: "2099-03-04T09:00:00".to_string(),
                scheduled_end: None,
            }),
        )
        .await
        .unwrap();

    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        Some(first),
        "the two occurrences still owed stay owed"
    );
    let clone = ws.get_page(result.clone_id).await.unwrap();
    assert_eq!(clone.status, "done");
    assert_eq!(
        clone.scheduled_start.as_deref(),
        Some("2099-03-04T09:00:00"),
        "and the finished page is dated the day that was finished"
    );
}

/// `pikos-db` refuses an occurrence date without the occurrence's own start, so the three fields travel as
/// one record, which makes the broken call unrepresentable.
#[tokio::test]
async fn naming_an_occurrence_does_not_need_a_second_argument() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    ws.complete_recurring_occurrence(
        id.clone(),
        Some(Occurrence {
            original_date: first[..10].to_string(),
            scheduled_start: first.clone(),
            scheduled_end: None,
        }),
    )
    .await
    .expect("naming the occurrence you are looking at must be enough");

    assert_ne!(
        ws.get_page(id).await.unwrap().scheduled_start,
        Some(first),
        "and it is the occurrence that was named which got completed"
    );
}

#[tokio::test]
async fn a_date_can_be_deleted_from_behind_a_backlog() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    ws.delete_occurrence(id.clone(), "2099-03-04".to_string())
        .await
        .unwrap();

    assert_eq!(
        ws.get_page(id.clone()).await.unwrap().scheduled_start,
        Some(first),
        "the head stays on the oldest occurrence still open"
    );

    // Clear the two in front of it and the deleted day is the one the series
    // steps over, rather than the one it lands on.
    for day in ["2099-03-02", "2099-03-03"] {
        ws.delete_occurrence(id.clone(), day.to_string())
            .await
            .unwrap();
    }
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some("2099-03-05T09:00:00"),
        "the deleted day is passed over, not landed on"
    );
}

/// The block that looks like a one-off and is not.
#[tokio::test]
async fn a_series_head_draws_as_a_real_block_that_still_knows_it_repeats() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let one_off = ws.create_page(new_page("Dentist")).await.unwrap();
    ws.set_page_schedule(one_off.id.clone(), "2026-03-24T11:00:00".to_string(), None)
        .await
        .unwrap();

    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-23T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    let head = entries
        .iter()
        .find(|e| e.page_id == series.id && !e.is_virtual)
        .expect("the head's own occurrence is drawn from its row");
    assert!(
        head.is_recurring,
        "and it has to say so, since nothing else about it does"
    );

    let dentist = entries
        .iter()
        .find(|e| e.page_id == one_off.id)
        .expect("the one-off is drawn too");
    assert!(
        !dentist.is_recurring,
        "while a page that does not repeat must not be offered occurrence actions"
    );
}

/// Where an occurrence came from, which decides whether it can be finished on
/// its own.
#[tokio::test]
async fn a_drawn_occurrence_says_whether_its_series_came_from_a_calendar() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let native = ws.create_page(new_page("Standup")).await.unwrap();
    let imported = ws.create_page(new_page("Book club")).await.unwrap();
    let detached = ws.create_page(new_page("Five-a-side")).await.unwrap();
    for id in [&native.id, &imported.id, &detached.id] {
        ws.set_recurrence(
            id.clone(),
            "FREQ=WEEKLY;BYDAY=MO".to_string(),
            "2026-03-02T09:00:00".to_string(),
            None,
            "UTC".to_string(),
        )
        .await
        .unwrap();
    }
    link_to_a_calendar(&tmp.path, &imported.id).await;
    link_to_a_calendar(&tmp.path, &detached.id).await;
    detach_from_its_calendar(&tmp.path, &detached.id).await;

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();

    let of = |page_id: &str| {
        entries
            .iter()
            .find(|e| e.page_id == page_id)
            .unwrap_or_else(|| panic!("both series project onto this week"))
    };
    assert!(
        of(&imported.id).is_synced_origin,
        "an occurrence of an imported series is completable on its own"
    );
    assert!(
        of(&detached.id).is_synced_origin,
        "and so is one of a series that was imported and then unlinked — this is \
         the case that separates origin from whether the schedule is locked"
    );
    assert!(
        !of(&native.id).is_synced_origin,
        "an occurrence of a native series is not — it funnels to the head"
    );
}

/// Unlink a page from its calendar, leaving the link row behind.
async fn detach_from_its_calendar(path: &str, page_id: &str) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    sqlx::query("UPDATE page_sync SET sync_state = 'detached' WHERE page_id = ?")
        .bind(page_id)
        .execute(&pool)
        .await
        .unwrap();
}

/// Moving one occurrence out of a native series.
#[tokio::test]
async fn moving_one_occurrence_detaches_it_and_leaves_the_series_alone() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let before = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    let monday = before
        .iter()
        .find(|e| e.original_date.as_deref() == Some("2026-03-23"))
        .expect("the series projects onto the visible Monday");
    let rule_id = monday
        .rule_id
        .clone()
        .expect("a projected block names the rule that made it");

    ws.move_occurrence(
        rule_id,
        "2026-03-23".to_string(),
        "2026-03-25T14:00:00".to_string(),
        Some("2026-03-25T15:30:00".to_string()),
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let after = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    assert!(
        !after
            .iter()
            .any(|e| e.original_date.as_deref() == Some("2026-03-23")),
        "the Monday it came from stops being drawn — otherwise it is there twice"
    );
    let moved = after
        .iter()
        .find(|e| e.scheduled_start == "2026-03-25T14:00:00")
        .expect("and it is drawn where it went");
    assert_ne!(
        moved.page_id, series.id,
        "a native move makes an independent page, not a block of the series"
    );
    assert_eq!(
        moved.scheduled_end.as_deref(),
        Some("2026-03-25T15:30:00"),
        "for as long as it was asked to run — a dropped end draws a block of the \
         default height, which reads as the calendar guessing"
    );
    assert!(
        !moved.is_recurring,
        "which no longer repeats — later edits to the rule do not reach it"
    );
    assert_eq!(moved.title, "Standup", "it keeps what it was");
}

#[tokio::test]
async fn moving_the_heads_own_date_moves_that_date_alone() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    ws.move_page_date(
        series.id.clone(),
        "2026-03-02".to_string(),
        "2026-03-04T10:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let head = ws.get_page(series.id.clone()).await.unwrap();
    assert_eq!(
        head.scheduled_start.as_deref(),
        Some("2026-03-09T09:00:00"),
        "the series goes on from its next Monday, not snapped to the day picked"
    );
    let week = ws
        .calendar_range("2026-03-02".to_string(), "2026-03-08".to_string())
        .await
        .unwrap();
    assert!(
        !week
            .iter()
            .any(|e| e.scheduled_start.starts_with("2026-03-02")),
        "the Monday it left is empty"
    );
    let moved = week
        .iter()
        .find(|e| e.scheduled_start == "2026-03-04T10:00:00")
        .expect("and the date is drawn where it went");
    assert_ne!(moved.page_id, series.id);
    assert!(!moved.is_recurring);
}

#[tokio::test]
async fn this_and_following_ends_the_series_and_a_copy_repeats_from_the_moved_date() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    assert!(
        !ws.can_split_page_series(
            series.id.clone(),
            "2026-03-02".to_string(),
            "2026-03-03T09:00:00".to_string()
        )
        .await
        .unwrap(),
        "the first date has nothing before it to keep, so All dates is the answer there"
    );
    assert!(
        ws.can_split_page_series(
            series.id.clone(),
            "2026-03-16".to_string(),
            "2026-03-17T10:00:00".to_string()
        )
        .await
        .unwrap(),
        "a later date moved to a later day splits"
    );

    ws.split_page_series(
        series.id.clone(),
        "2026-03-16".to_string(),
        "2026-03-17T10:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let month = ws
        .calendar_range("2026-03-01".to_string(), "2026-03-31".to_string())
        .await
        .unwrap();
    let starts = |id: &str| -> Vec<String> {
        let mut s: Vec<String> = month
            .iter()
            .filter(|e| e.page_id == id)
            .map(|e| e.scheduled_start.clone())
            .collect();
        s.sort();
        s
    };
    assert_eq!(
        starts(&series.id),
        vec!["2026-03-02T09:00:00", "2026-03-09T09:00:00"],
        "the series keeps the Mondays before the split and stops there"
    );
    let rest = month
        .iter()
        .find(|e| e.page_id != series.id)
        .expect("a second series carries on");
    assert_eq!(
        starts(&rest.page_id),
        vec![
            "2026-03-17T10:00:00",
            "2026-03-24T10:00:00",
            "2026-03-31T10:00:00"
        ],
        "from the moved date, on its weekday and time"
    );
    assert!(rest.is_recurring);
    assert_eq!(rest.title, "Standup");
}

/// A calendar's times are the calendar's.
#[tokio::test]
async fn an_occurrence_of_a_live_mirror_cannot_be_moved() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Book club")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-02T19:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    link_to_a_calendar(&tmp.path, &series.id).await;

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    let monday = entries
        .iter()
        .find(|e| e.original_date.as_deref() == Some("2026-03-23"))
        .expect("a mirrored series is still drawn");
    assert!(
        monday.schedule_locked,
        "and it says so, which is what lets the menu withhold the move"
    );

    let refused = ws
        .move_occurrence(
            monday.rule_id.clone().unwrap(),
            "2026-03-23".to_string(),
            "2026-03-25T14:00:00".to_string(),
            None,
            "UTC".to_string(),
        )
        .await;
    assert!(refused.is_err(), "and the workspace refuses it regardless");

    let after = ws
        .calendar_range("2026-03-23".to_string(), "2026-03-29".to_string())
        .await
        .unwrap();
    assert!(
        after
            .iter()
            .any(|e| e.original_date.as_deref() == Some("2026-03-23")),
        "with nothing half-written: the occurrence is still on its own Monday"
    );
}

/// Only a projection carries a rule.
#[tokio::test]
async fn a_real_block_names_no_rule_to_move_it_by() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY;BYDAY=MO".to_string(),
        "2026-03-23T09:00:00".to_string(),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range("2026-03-23".to_string(), "2026-04-05".to_string())
        .await
        .unwrap();
    let head = entries
        .iter()
        .find(|e| !e.is_virtual)
        .expect("the head's own occurrence is drawn from its row");
    assert!(head.rule_id.is_none());
    let projected = entries
        .iter()
        .find(|e| e.is_virtual)
        .expect("and the weeks after it are projected");
    assert!(
        projected.rule_id.is_some(),
        "a projection has to name the rule, or it cannot be moved out of it"
    );
}

/// Seeds one page with everything an operator can narrow on.
async fn tagged_page(
    ws: &Workspace,
    title: &str,
    folder_id: Option<String>,
    tags: &[&str],
    priority: i64,
    scheduled_start: Option<&str>,
) -> String {
    let page = ws
        .create_page(NewPage {
            title: title.to_string(),
            subtitle: None,
            folder_id: folder_id.clone(),
            content: None,
            tags: Some(tags.iter().map(|t| t.to_string()).collect()),
            scheduled_start: scheduled_start.map(str::to_string),
            scheduled_end: None,
        })
        .await
        .unwrap();
    if priority != 0 {
        ws.update_page(
            page.id.clone(),
            PageEdit {
                priority: Some(priority),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    }
    page.id
}

#[tokio::test]
async fn a_tag_operator_narrows_to_that_tag() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let wanted = tagged_page(&ws, "Quarterly report", None, &["work"], 0, None).await;
    tagged_page(&ws, "Quarterly recipe", None, &["home"], 0, None).await;

    let hits = ws
        .search("tag:work quarterly".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(
        ids,
        [wanted.as_str()],
        "both pages match the words; only one matches the tag"
    );
}

/// Two tags mean both, not either.
#[tokio::test]
async fn tags_are_matched_conjunctively() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let both = tagged_page(&ws, "Release plan", None, &["work", "urgent"], 0, None).await;
    tagged_page(&ws, "Release notes", None, &["work"], 0, None).await;

    let hits = ws
        .search("tag:work tag:urgent release".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [both.as_str()]);
}

/// A folder named by part of its name, which is how anybody types one.
#[tokio::test]
async fn a_folder_operator_matches_a_folder_by_a_prefix_of_its_name() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let inside = tagged_page(&ws, "Standup notes", Some(folder.id.clone()), &[], 0, None).await;
    tagged_page(&ws, "Standup shoes", None, &[], 0, None).await;

    let hits = ws
        .search("folder:wor standup".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [inside.as_str()]);
}

/// `folder:inbox` is not a folder, and has to be spelled out.
#[tokio::test]
async fn the_inbox_is_the_pages_with_no_folder_at_all() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let loose = tagged_page(&ws, "Standup notes", None, &[], 0, None).await;
    tagged_page(&ws, "Standup agenda", Some(folder.id), &[], 0, None).await;

    let hits = ws
        .search("folder:inbox standup".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [loose.as_str()]);
}

/// A folder name nothing matches narrows to nothing.
#[tokio::test]
async fn a_folder_that_does_not_exist_matches_nothing_rather_than_everything() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Standup notes", None, &[], 0, None).await;

    let hits = ws
        .search("folder:nowhere standup".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    assert!(hits.is_empty(), "got {} hits", hits.len());
}

/// Finished work stays out of the way unless it is what was asked for.
#[tokio::test]
async fn done_pages_are_withheld_until_the_query_asks_for_them() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let finished = tagged_page(&ws, "Ship the release", None, &["work"], 0, None).await;
    let open = tagged_page(&ws, "Plan the release", None, &["work"], 0, None).await;
    ws.set_page_status(finished.clone(), true).await.unwrap();

    let default = ws
        .search("tag:work release".to_string(), false, 10)
        .await
        .unwrap();
    assert_eq!(
        default.hits.iter().map(|h| &h.page_id).collect::<Vec<_>>(),
        vec![&open],
        "a tag search is about outstanding work"
    );
    assert_eq!(default.completed_count, 1, "but says what it held back");

    assert!(!default.asked_for_completed);

    let asked = ws
        .search("tag:work is:done release".to_string(), false, 10)
        .await
        .unwrap();
    assert_eq!(
        asked.hits.iter().map(|h| &h.page_id).collect::<Vec<_>>(),
        vec![&finished],
        "and `is:done` is how you ask for the rest"
    );
    assert!(asked.asked_for_completed);

    let everything = ws
        .search("tag:work release".to_string(), true, 10)
        .await
        .unwrap()
        .hits;
    assert_eq!(
        everything.len(),
        2,
        "or asking for completed pages outright"
    );
}

#[tokio::test]
async fn a_plain_search_counts_the_completed_pages_it_leaves_out() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let finished = tagged_page(&ws, "Invoice March", None, &[], 0, None).await;
    tagged_page(&ws, "Invoice April", None, &[], 0, None).await;
    ws.set_page_status(finished.clone(), true).await.unwrap();

    let open_only = ws.search("invoice".to_string(), false, 10).await.unwrap();
    assert_eq!(open_only.hits.len(), 1);
    assert_eq!(open_only.completed_count, 1);

    let with_done = ws.search("invoice".to_string(), true, 10).await.unwrap();
    assert_eq!(with_done.hits.len(), 2);
    assert!(with_done
        .hits
        .iter()
        .any(|h| h.page_id == finished && h.status == "done"));
}

#[tokio::test]
async fn a_search_says_when_more_may_match_than_it_returns() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    for n in 0..25 {
        tagged_page(&ws, &format!("Invoice {n}"), None, &["money"], 0, None).await;
    }

    for query in ["invoice", "tag:money invoice"] {
        let many = ws.search(query.to_string(), false, 50).await.unwrap();
        assert!(many.only_closest, "{query}");
    }
    let every_tagged = ws.search("tag:money".to_string(), false, 50).await.unwrap();
    assert_eq!(every_tagged.hits.len(), 25);
    assert!(!every_tagged.only_closest);
    let cut_by_the_caller = ws.search("tag:money".to_string(), false, 10).await.unwrap();
    assert!(cut_by_the_caller.only_closest);
    let one = ws
        .search("invoice 24".to_string(), false, 50)
        .await
        .unwrap();
    assert!(!one.only_closest);
}

#[tokio::test]
async fn a_filter_finds_its_match_behind_closer_ones_elsewhere() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let wanted = tagged_page(&ws, "Notes for the invoice run", None, &["work"], 0, None).await;
    let finished = tagged_page(&ws, "Old notes for the invoice", None, &["work"], 0, None).await;
    ws.set_page_status(finished, true).await.unwrap();
    for n in 0..25 {
        tagged_page(&ws, &format!("Invoice {n}"), None, &["home"], 0, None).await;
    }

    for query in ["tag:work invoice", "tag:work invoice notes"] {
        let found = ws.search(query.to_string(), false, 50).await.unwrap();
        let ids: Vec<&str> = found.hits.iter().map(|h| h.page_id.as_str()).collect();
        assert_eq!(ids, [wanted.as_str()], "{query}");
        assert_eq!(found.completed_count, 1, "{query}");
        assert!(!found.only_closest, "{query}");
    }
}

#[tokio::test]
async fn a_plain_query_of_one_character_waits_for_another() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Invoice March", None, &[], 0, None).await;

    let results = ws.search("i".to_string(), false, 10).await.unwrap();
    assert!(results.hits.is_empty());
    assert_eq!(results.completed_count, 0);
}

#[tokio::test]
async fn a_search_hit_carries_what_a_result_row_shows() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = tagged_page(
        &ws,
        "Dentist",
        None,
        &["health"],
        2,
        Some("2099-03-04T15:00:00"),
    )
    .await;
    ws.update_page(
        id.clone(),
        PageEdit {
            subtitle: Some("Cleaning and x-rays".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    let hit = ws
        .search("dentist".to_string(), false, 10)
        .await
        .unwrap()
        .hits
        .remove(0);
    assert_eq!(hit.page_id, id);
    assert_eq!(hit.match_source, "title");
    assert_eq!(hit.subtitle.as_deref(), Some("Cleaning and x-rays"));
    assert_eq!(hit.scheduled_start.as_deref(), Some("2099-03-04T15:00:00"));
    assert_eq!(hit.priority, 2);
    assert_eq!(hit.tags, ["health"]);
    assert_eq!(hit.status, "not_started");
}

#[tokio::test]
async fn the_highlight_terms_are_the_words_the_index_saw() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Multi color plan", None, &["work"], 0, None).await;

    let plain = ws
        .search("multi-color".to_string(), false, 10)
        .await
        .unwrap();
    assert_eq!(plain.terms, ["multi", "color"]);
    assert_eq!(plain.searched_text, "multi-color");
    assert_eq!(plain.hits.len(), 1);

    let filtered = ws
        .search("tag:work plan".to_string(), false, 10)
        .await
        .unwrap();
    assert_eq!(
        filtered.terms,
        ["plan"],
        "an operator is not a word to mark"
    );
    assert_eq!(filtered.searched_text, "plan");
}

#[tokio::test]
async fn recent_pages_are_the_opened_ones_newest_first() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let first = ws.create_page(new_page("First")).await.unwrap();
    let second = ws.create_page(new_page("Second")).await.unwrap();
    let trashed = ws.create_page(new_page("Trashed")).await.unwrap();
    ws.create_page(new_page("Never opened")).await.unwrap();

    ws.mark_page_opened(first.id.clone()).await.unwrap();
    ws.mark_page_opened(trashed.id.clone()).await.unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    ws.mark_page_opened(second.id.clone()).await.unwrap();
    ws.trash_page(trashed.id.clone()).await.unwrap();

    let recent = ws.recent_pages(10).await.unwrap();
    assert_eq!(
        recent.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        ["Second", "First"]
    );
    assert_eq!(ws.recent_pages(1).await.unwrap().len(), 1);
}

#[tokio::test]
async fn a_priority_operator_narrows_to_that_priority() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let urgent = tagged_page(&ws, "Fix the outage", None, &[], 1, None).await;
    tagged_page(&ws, "Fix the typo", None, &[], 4, None).await;

    let hits = ws
        .search("priority:urgent fix".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [urgent.as_str()]);
}

/// A date window, and the two things it has to exclude: what falls outside it,
/// and what has no date at all.
#[tokio::test]
async fn a_due_window_excludes_both_the_far_future_and_the_undated() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let today = pikos_db::today_local();
    let inside = tagged_page(&ws, "Report draft", None, &[], 0, Some(&today)).await;
    tagged_page(&ws, "Report final", None, &[], 0, Some("2099-01-01")).await;
    tagged_page(&ws, "Report someday", None, &[], 0, None).await;

    let hits = ws
        .search("due:today report".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [inside.as_str()]);
}

/// `is:scheduled` means "has a date", whatever the date is.
#[tokio::test]
async fn is_scheduled_keeps_only_the_pages_that_have_a_date() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let dated = tagged_page(&ws, "Report draft", None, &[], 0, Some("2099-01-01")).await;
    tagged_page(&ws, "Report someday", None, &[], 0, None).await;

    let hits = ws
        .search("is:scheduled report".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [dated.as_str()]);
}

/// A query that is only operators still returns the pages they describe.
#[tokio::test]
async fn a_query_of_nothing_but_operators_still_answers() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let wanted = tagged_page(&ws, "Anything at all", None, &["work"], 0, None).await;
    tagged_page(&ws, "Something else", None, &["home"], 0, None).await;

    let hits = ws
        .search("tag:work".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [wanted.as_str()]);
}

/// One leftover letter is matched on the title rather than thrown away.
#[tokio::test]
async fn a_single_leftover_character_still_narrows() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let matching = tagged_page(&ws, "Zebra", None, &["work"], 0, None).await;
    tagged_page(&ws, "Quilt", None, &["work"], 0, None).await;

    let hits = ws
        .search("tag:work z".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    let ids: Vec<&str> = hits.iter().map(|h| h.page_id.as_str()).collect();
    assert_eq!(ids, [matching.as_str()]);
}

/// A value the grammar rejects leaves the whole token as text.
#[tokio::test]
async fn a_rejected_operator_value_leaves_the_token_as_text() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Fix the outage", None, &[], 1, None).await;
    tagged_page(&ws, "Write the notes", None, &[], 0, None).await;

    let hits = ws
        .search("priority:9".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    assert!(
        hits.is_empty(),
        "9 is not a priority, so this is a search for two words that appear nowhere: got {:?}",
        hits.iter().map(|h| &h.title).collect::<Vec<_>>()
    );

    // A value the grammar knows narrows instead of matching nothing, so the assertion above is about the value.
    let hits = ws
        .search("priority:urgent".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    assert_eq!(
        hits.iter().map(|h| h.title.as_str()).collect::<Vec<_>>(),
        ["Fix the outage"]
    );
}

/// A keyword the grammar does not have is a word.
#[tokio::test]
async fn an_unknown_operator_is_searched_for_rather_than_obeyed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Fix the outage", None, &[], 1, None).await;
    let page = ws
        .create_page(new_page("Aspect ratio notes"))
        .await
        .unwrap();
    ws.update_page(
        page.id.clone(),
        PageEdit {
            content: Some(pikos_db::build_tiptap_doc("the ratio is 1.5 across")),
            ..Default::default()
        },
    )
    .await
    .unwrap();

    // FTS5 splits on the punctuation and searches "ratio", "1" and "5", which only one page has.
    // Taking `ratio:` as an operator would hand back both.
    let hits = ws
        .search("ratio:1.5".to_string(), false, 10)
        .await
        .unwrap()
        .hits;
    assert_eq!(
        hits.iter().map(|h| h.page_id.as_str()).collect::<Vec<_>>(),
        [page.id.as_str()],
        "an unrecognised token stays in the query as text"
    );
}

/// Dates a page in the past, which `create_page` will not do on its own.
async fn overdue_page(ws: &Workspace, title: &str, start: &str, end: Option<&str>) -> String {
    let page = ws.create_page(new_page(title)).await.unwrap();
    ws.set_page_schedule(page.id.clone(), start.to_string(), end.map(str::to_string))
        .await
        .unwrap();
    page.id
}

/// Yesterday, and the day before, as the workspace's own local clock sees them.
fn days_ago(days: i64) -> String {
    let (today, _) = pikos_db::now_local_parts();
    let parsed = pikos_core::dates::parse_local_iso(&today).expect("today parses");
    pikos_core::dates::format_date_only(&(parsed - chrono::Duration::days(days)))
}

#[tokio::test]
async fn the_bulk_move_lands_every_overdue_page_on_today_and_keeps_its_shape() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let today = pikos_db::today_local();

    let all_day = overdue_page(&ws, "Tax return", &days_ago(5), None).await;
    let timed = overdue_page(
        &ws,
        "Standup",
        &format!("{}T08:00:00", days_ago(3)),
        Some(&format!("{}T09:00:00", days_ago(3))),
    )
    .await;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();
    assert_eq!(result.moved.len(), 2, "{}", result.label);

    let moved_all_day = ws.get_page(all_day).await.unwrap();
    assert_eq!(
        moved_all_day.scheduled_start.as_deref(),
        Some(today.as_str()),
        "an all-day page lands on today as an all-day page, not at midnight"
    );

    let moved_timed = ws.get_page(timed).await.unwrap();
    assert_eq!(
        moved_timed.scheduled_start.as_deref(),
        Some(format!("{today}T08:00:00").as_str()),
        "and a timed one keeps its hour"
    );
    assert_eq!(
        moved_timed.scheduled_end.as_deref(),
        Some(format!("{today}T09:00:00").as_str()),
        "along with its length — an end left behind makes a one-hour meeting three days long"
    );
}

/// A weekly series has no date today, so its overdue one comes along as a page of its own; a
/// calendar's page stays, and the sentence says so.
#[tokio::test]
async fn a_repeating_page_comes_along_and_a_calendars_page_stays() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let plain = overdue_page(&ws, "Tax return", &days_ago(5), None).await;

    let series = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        series.id.clone(),
        "FREQ=WEEKLY".to_string(),
        format!("{}T09:00:00", days_ago(4)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let mirrored = overdue_page(&ws, "Book club", &format!("{}T19:00:00", days_ago(2)), None).await;
    link_to_a_calendar(&tmp.path, &mirrored).await;
    let before_mirror = ws.get_page(mirrored.clone()).await.unwrap().scheduled_start;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();

    assert_eq!(
        result.moved.iter().map(|m| &m.page_id).collect::<Vec<_>>(),
        vec![&plain, &series.id],
        "both can be put back"
    );
    assert_eq!(result.synced_kept, 1);
    assert_eq!(
        result.label,
        "Moved 2 pages to today, including 1 repeating page. Left 1 page set by a synced calendar",
        "the sentence says the repeating page came along and names what stayed, or the user \
         thinks it moved everything"
    );

    let (today, _) = pikos_db::now_local_parts();
    let next_week = {
        let parsed = pikos_core::dates::parse_local_iso(&days_ago(4)).unwrap();
        pikos_core::dates::format_date_only(&(parsed + chrono::Duration::days(7)))
    };
    assert_eq!(
        ws.get_page(series.id.clone())
            .await
            .unwrap()
            .scheduled_start,
        Some(format!("{next_week}T09:00:00")),
        "the series goes on from its next date"
    );
    let standups: Vec<Option<String>> = ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .into_iter()
        .filter(|p| p.title == "Standup" && p.id != series.id)
        .map(|p| p.scheduled_start)
        .collect();
    assert_eq!(
        standups,
        vec![Some(format!("{today}T09:00:00"))],
        "the overdue date is a page of its own today, at its own hour"
    );
    assert_eq!(
        ws.get_page(mirrored).await.unwrap().scheduled_start,
        before_mirror,
        "and a calendar's times are not ours"
    );
}

/// Where a title's pages and open dates sit, from ten days back to ten ahead, as the calendar
/// draws them.
async fn drawn_days(ws: &Workspace, title: &str) -> Vec<String> {
    let mut days: Vec<String> = ws
        .calendar_range(days_ago(10), days_ago(-10))
        .await
        .unwrap()
        .into_iter()
        .filter(|entry| entry.title == title)
        .map(|entry| entry.scheduled_start[..10].to_string())
        .collect();
    days.sort();
    days
}

async fn today_sections(ws: &Workspace) -> (Vec<String>, Vec<String>) {
    let sections = ws.list_today_sections().await.unwrap();
    let titles = |pages: Vec<pikos_ffi::workspace::PageSummary>| {
        pages.into_iter().map(|p| p.title).collect::<Vec<_>>()
    };
    (titles(sections.overdue), titles(sections.today))
}

#[tokio::test]
async fn a_daily_series_lands_on_today_once_and_undo_puts_its_missed_dates_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 3).await;
    let before = drawn_days(&ws, "Standup").await;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();

    assert_eq!(result.label, "Moved 1 repeating page to today");
    assert_eq!(
        today_sections(&ws).await,
        (vec![], vec!["Standup".to_string()])
    );
    let after = drawn_days(&ws, "Standup").await;
    assert_eq!(after[..2], [days_ago(0), days_ago(-1)]);

    assert_eq!(ws.undo_overdue_move(result.moved).await.unwrap(), 1);

    assert_eq!(drawn_days(&ws, "Standup").await, before);
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        Some(format!("{}T09:00:00", days_ago(3)))
    );
}

/// A series on two weekdays, neither of them today: three days ago and yesterday.
async fn series_with_no_date_today(ws: &Workspace, title: &str) -> String {
    let weekday = |days: i64| {
        let day = pikos_core::dates::parse_local_iso(&days_ago(days)).unwrap();
        day.format("%a").to_string()[..2].to_uppercase()
    };
    let page = ws.create_page(new_page(title)).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        format!("FREQ=WEEKLY;BYDAY={},{}", weekday(3), weekday(1)),
        format!("{}T09:00:00", days_ago(3)),
        Some(format!("{}T10:00:00", days_ago(3))),
        "UTC".to_string(),
    )
    .await
    .unwrap();
    page.id
}

#[tokio::test]
async fn a_series_with_no_date_today_lands_a_copy_and_undo_folds_it_back_in() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = series_with_no_date_today(&ws, "Review").await;
    let before = drawn_days(&ws, "Review").await;

    let moved = ws
        .move_series_to_today(id.clone(), "UTC".to_string())
        .await
        .unwrap()
        .expect("a series made in Pikos can be put back");

    assert_eq!(
        today_sections(&ws).await,
        (vec![], vec!["Review".to_string()])
    );
    assert_eq!(
        drawn_days(&ws, "Review").await,
        [days_ago(0), days_ago(-4), days_ago(-6)],
        "today, then the series' own next dates"
    );

    let copy = moved.series.as_ref().unwrap().copy.clone().unwrap();
    ws.update_page(
        copy.id.clone(),
        PageEdit {
            title: Some("Review with Sam".to_string()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    ws.add_page_reminder(copy.id.clone(), 15).await.unwrap();

    assert_eq!(ws.undo_overdue_move(vec![moved]).await.unwrap(), 1);

    assert_eq!(drawn_days(&ws, "Review with Sam").await, before);
    let head = ws.get_page(id.clone()).await.unwrap();
    assert_eq!(
        (head.scheduled_start, head.scheduled_end),
        (
            Some(format!("{}T09:00:00", days_ago(3))),
            Some(format!("{}T10:00:00", days_ago(3)))
        )
    );
    assert_eq!(ws.list_page_reminders(id).await.unwrap().len(), 1);
    assert!(ws.get_page(copy.id).await.unwrap().is_trashed);
}

#[tokio::test]
async fn undo_keeps_a_tick_made_on_the_copy() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = series_with_no_date_today(&ws, "Review").await;
    let moved = ws
        .move_series_to_today(id.clone(), "UTC".to_string())
        .await
        .unwrap()
        .unwrap();
    let copy = moved.series.as_ref().unwrap().copy.clone().unwrap();
    ws.set_page_status(copy.id, true).await.unwrap();

    assert_eq!(ws.undo_overdue_move(vec![moved]).await.unwrap(), 1);

    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start,
        Some(format!("{}T09:00:00", days_ago(1))),
        "the date three days ago is done, so yesterday's is the open one"
    );
}

#[tokio::test]
async fn only_an_overdue_series_can_be_caught_up() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 0).await;

    let refused = ws.move_series_to_today(id, "UTC".to_string()).await;

    assert!(matches!(refused, Err(WorkspaceError::InvalidInput { .. })));
}

/// Nothing overdue is a sentence, not an empty result the caller has to
/// interpret.
#[tokio::test]
async fn a_clear_backlog_reports_that_there_was_nothing_to_do() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    overdue_page(&ws, "Next week", "2099-01-01", None).await;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();
    assert!(result.moved.is_empty());
    assert_eq!(result.label, "Nothing to move");
}

/// A page that is not late is not "left behind".
#[tokio::test]
async fn a_calendars_page_dated_ahead_is_not_counted_as_left_behind() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let mirrored = overdue_page(&ws, "Book club", "2099-04-01T19:00:00", None).await;
    link_to_a_calendar(&tmp.path, &mirrored).await;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();
    assert_eq!(result.synced_kept, 0);
    assert_eq!(
        result.label, "Nothing to move",
        "nothing was late, so nothing stayed behind"
    );
}

/// A finished page is not a backlog.
#[tokio::test]
async fn the_bulk_move_leaves_completed_pages_alone() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let done = overdue_page(&ws, "Already handled", &days_ago(5), None).await;
    let was = ws.get_page(done.clone()).await.unwrap().scheduled_start;
    ws.set_page_status(done.clone(), true).await.unwrap();

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();
    assert!(result.moved.is_empty(), "{}", result.label);
    assert_eq!(
        ws.get_page(done).await.unwrap().scheduled_start,
        was,
        "a page that is done is not late"
    );
}

/// The undo, and the reason the move asks for no confirmation.
#[tokio::test]
async fn undoing_the_bulk_move_puts_every_page_back_where_it_was() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let start = format!("{}T08:00:00", days_ago(3));
    let end = format!("{}T09:30:00", days_ago(3));
    let page = overdue_page(&ws, "Standup", &start, Some(&end)).await;

    let result = ws.move_overdue_to_today("UTC".to_string()).await.unwrap();
    assert_eq!(result.moved.len(), 1);
    assert_ne!(
        ws.get_page(page.clone())
            .await
            .unwrap()
            .scheduled_start
            .as_deref(),
        Some(start.as_str()),
        "precondition: it moved"
    );

    let restored = ws.undo_overdue_move(result.moved).await.unwrap();
    assert_eq!(restored, 1);

    let back = ws.get_page(page).await.unwrap();
    assert_eq!(back.scheduled_start.as_deref(), Some(start.as_str()));
    assert_eq!(
        back.scheduled_end.as_deref(),
        Some(end.as_str()),
        "the end comes back too, or undo silently shortens the meeting"
    );
}

/// The palette is served, not declared on each platform.
#[tokio::test]
async fn the_palette_comes_from_the_workspace_in_the_order_it_is_drawn() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let palette = ws.palette_colors();
    assert_eq!(palette.len(), 16, "two rows of eight");
    assert_eq!(palette[0].label, "Red");
    assert_eq!(palette[0].value, "#D9577A");
    assert_eq!(
        palette[8].label, "Rose",
        "the pastel row starts at nine — a synced calendar is mapped into it, \
         and reordering puts an imported calendar in a colour that shouts"
    );
    assert!(
        palette
            .iter()
            .all(|c| c.value.starts_with('#') && c.value.len() == 7),
        "every entry is a hex a picker can render"
    );
}

#[tokio::test]
async fn a_folder_can_be_coloured_and_uncoloured() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    assert_eq!(folder.color, None, "a new folder has no colour");

    let painted = ws
        .set_folder_color(folder.id.clone(), Some("#539BF5".to_string()))
        .await
        .unwrap();
    assert_eq!(painted.color.as_deref(), Some("#539BF5"));

    // Clearing must be reachable, which is why the argument is an option.
    let cleared = ws.set_folder_color(folder.id, None).await.unwrap();
    assert_eq!(cleared.color, None);
}

/// The deliberate exception to a calendar's folder being untouchable.
#[tokio::test]
async fn a_calendars_folder_can_still_be_recoloured() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws
        .create_folder("Book club".to_string(), None)
        .await
        .unwrap();
    mark_as_calendar_folder(&tmp.path, &folder.id).await;

    let painted = ws
        .set_folder_color(folder.id.clone(), Some("#A6DBCF".to_string()))
        .await
        .expect("recolouring a calendar's folder is allowed");
    assert_eq!(painted.color.as_deref(), Some("#A6DBCF"));

    // And the rest of it stays locked, so the exception is an exception.
    assert!(ws.trash_folder(folder.id).await.is_err());
}

#[tokio::test]
async fn folders_list_in_the_order_they_were_arranged() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let mut ids = Vec::new();
    for name in ["Work", "Home", "Reading"] {
        ids.push(ws.create_folder(name.to_string(), None).await.unwrap().id);
    }
    ids.rotate_left(1);

    ws.reorder_folders(ids.clone()).await.unwrap();

    let listed: Vec<String> = ws
        .list_folders()
        .await
        .unwrap()
        .into_iter()
        .map(|f| f.id)
        .collect();
    assert_eq!(listed, ids);
}

/// Flags a folder the way the reconciler does, which is the only writer of this
/// column — there is no iOS-side way to create one.
async fn mark_as_calendar_folder(path: &str, folder_id: &str) {
    let pool = pikos_db::open_pool(path).await.unwrap();
    sqlx::query("UPDATE folders SET is_external_calendar = 1 WHERE id = ?")
        .bind(folder_id)
        .execute(&pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn the_csv_export_carries_the_pages_and_the_importers_header() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    tagged_page(
        &ws,
        "Quarterly report",
        Some(folder.id),
        &["urgent"],
        1,
        None,
    )
    .await;

    let csv = ws.export_csv(false).await.unwrap();
    let mut lines = csv.lines();
    assert_eq!(
        lines.next(),
        Some("Title,Subtitle,Content,Folder,Status,Priority,Tags,Start Date,End Date,Repeat,Reminder,Created At,Updated At,Completed At"),
        "the header is a contract with the importer"
    );
    let row = lines.next().expect("one page, one row");
    assert!(row.starts_with("Quarterly report,"));
    assert!(
        row.contains(",Work,"),
        "the folder by name, not by id: {row}"
    );
    assert!(row.contains(",urgent,"), "and its tags: {row}");
}

#[tokio::test]
async fn the_ics_export_is_a_calendar_of_the_scheduled_pages() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Dentist", None, &[], 0, Some("2026-03-24T11:00:00")).await;
    tagged_page(&ws, "Someday", None, &[], 0, None).await;

    let ics = ws.export_ics(false).await.unwrap();
    assert!(ics.starts_with("BEGIN:VCALENDAR"));
    assert!(ics.trim_end().ends_with("END:VCALENDAR"));
    assert_eq!(
        ics.matches("BEGIN:VEVENT").count(),
        1,
        "a page with no date is not an event"
    );
    assert!(ics.contains("Dentist"));
}

#[tokio::test]
async fn the_markdown_export_is_a_tree_of_relative_paths() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    tagged_page(&ws, "Standup notes", Some(folder.id), &[], 0, None).await;
    tagged_page(&ws, "Loose thought", None, &[], 0, None).await;

    let out = TempExport::new();

    ws.export_markdown(out.root(), out.assets(), false)
        .await
        .unwrap();

    assert!(
        out.path.join("export/Loose thought.md").is_file(),
        "an unfiled page sits at the root"
    );
    let filed = std::fs::read_to_string(out.path.join("export/Work/Standup notes.md")).unwrap();
    assert!(
        filed.starts_with("---\ntitle: \"Standup notes\"\n"),
        "each file opens with its frontmatter: {filed:?}"
    );
}

/// The phone saves a picked photo into the workspace's images folder and stores `assets/<name>`.
#[tokio::test]
async fn the_markdown_export_carries_the_images_its_pages_show() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let out = TempExport::new();
    std::fs::create_dir_all(out.path.join("images")).unwrap();
    std::fs::write(out.path.join("images/photo.png"), b"png bytes").unwrap();
    let folder = ws.create_folder("Trips".to_string(), None).await.unwrap();
    page_with_a_photo(&ws, Some(folder.id)).await;

    ws.export_markdown(out.root(), out.assets(), false)
        .await
        .unwrap();

    let copied = std::fs::read(out.path.join("export/assets/photo.png")).unwrap();
    assert_eq!(copied, b"png bytes");
    let page = std::fs::read_to_string(out.path.join("export/Trips/Paris.md")).unwrap();
    assert!(page.contains("](../assets/photo.png)"), "{page}");
}

async fn page_with_a_photo(ws: &Workspace, folder_id: Option<String>) -> String {
    let content = serde_json::json!({
        "type": "doc",
        "content": [{ "type": "image", "attrs": {
            "src": "assets/photo.png", "data-asset-path": "assets/photo.png" } }]
    });
    ws.create_page(NewPage {
        title: "Paris".to_string(),
        subtitle: None,
        folder_id,
        content: Some(content.to_string()),
        tags: None,
        scheduled_start: None,
        scheduled_end: None,
    })
    .await
    .unwrap()
    .id
}

#[tokio::test]
async fn one_page_exports_as_its_own_file_or_a_folder_when_it_has_images() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let out = TempExport::new();
    std::fs::create_dir_all(out.path.join("images")).unwrap();
    std::fs::write(out.path.join("images/photo.png"), b"png bytes").unwrap();
    tagged_page(&ws, "Standup notes", None, &[], 0, None).await;
    let pages = ws.list_pages(PageQuery::default()).await.unwrap();
    let plain = pages[0].id.clone();
    let with_photo = page_with_a_photo(&ws, None).await;

    let alone = ws
        .export_page_markdown(plain, out.root(), out.assets())
        .await
        .unwrap();
    let in_folder = ws
        .export_page_markdown(with_photo, out.root(), out.assets())
        .await
        .unwrap();

    assert_eq!(alone.file, format!("{}/Standup notes.md", out.root()));
    assert_eq!(in_folder.file, format!("{}/Paris/Paris.md", out.root()));
    assert!(std::fs::read_to_string(&in_folder.file)
        .unwrap()
        .contains("](assets/photo.png)"));
    assert!(out.path.join("export/Paris/assets/photo.png").is_file());
}

#[tokio::test]
async fn a_markdown_export_without_a_photo_its_page_shows_says_so() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let out = TempExport::new();
    let page = page_with_a_photo(&ws, None).await;

    let whole = ws
        .export_markdown(out.root(), out.assets(), false)
        .await
        .unwrap();
    let alone = ws
        .export_page_markdown(page, out.root(), out.assets())
        .await
        .unwrap();

    let said = whole.expect("the missing photo is said");
    assert!(said.starts_with("1 image isn’t in the export"), "{said}");
    assert_eq!(alone.shortfall, Some(said));
}

/// A scratch directory holding an export's destination (`export/`) and a workspace's images
/// folder (`images/`).
struct TempExport {
    path: std::path::PathBuf,
}

impl TempExport {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("pikos-ffi-export-{}", unique_suffix()));
        TempExport { path }
    }

    fn root(&self) -> String {
        self.path.join("export").to_string_lossy().into_owned()
    }

    fn assets(&self) -> String {
        self.path.join("images").to_string_lossy().into_owned()
    }
}

impl Drop for TempExport {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

/// A title with a slash in it must not become a directory.
#[tokio::test]
async fn a_title_that_looks_like_a_path_is_flattened_into_a_filename() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Q1/Q2 planning", None, &[], 0, None).await;

    let out = TempExport::new();

    ws.export_markdown(out.root(), out.assets(), false)
        .await
        .unwrap();

    let written: Vec<String> = std::fs::read_dir(out.path.join("export"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(
        written,
        ["Q1_Q2 planning.md"],
        "or the export writes into a directory nobody asked for"
    );
}

/// The backup is a database, not a byte copy of one.
#[tokio::test]
async fn the_backup_is_a_database_that_opens_and_carries_the_pages() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    tagged_page(&ws, "Quarterly report", None, &[], 0, None).await;

    let destination = format!("{}-backup.sqlite", tmp.path);
    ws.backup_database(destination.clone()).await.unwrap();

    // Opening it is the assertion: a byte copy of a WAL-mode SQLite fails here.
    let restored = Workspace::open(destination.clone()).await.unwrap();
    let pages = restored.list_pages(PageQuery::default()).await.unwrap();
    assert_eq!(
        pages.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        ["Quarterly report"]
    );
    let _ = std::fs::remove_file(&destination);
}

// qa: IOS-104:2
#[tokio::test]
async fn restoring_a_backup_puts_its_pages_back_and_leaves_the_handle_to_be_reopened() {
    let dir = std::env::temp_dir().join(format!("pikos-ffi-restore-{}", unique_suffix()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pikos.sqlite").to_string_lossy().into_owned();
    let backup = dir
        .join("Backups")
        .join("pikos.sqlite")
        .to_string_lossy()
        .into_owned();
    std::fs::create_dir_all(dir.join("Backups")).unwrap();
    let ws = Workspace::open(path.clone()).await.unwrap();
    tagged_page(&ws, "Kept", None, &[], 0, None).await;
    ws.backup_database(backup.clone()).await.unwrap();
    tagged_page(&ws, "Made after the backup", None, &[], 0, None).await;

    ws.restore_backup(backup).await.unwrap();

    assert!(
        ws.list_pages(PageQuery::default()).await.is_err(),
        "the old handle still reads a file the restore replaced"
    );
    let reopened = Workspace::open(path).await.unwrap();
    let titles: Vec<String> = reopened
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .into_iter()
        .map(|p| p.title)
        .collect();
    assert_eq!(titles, ["Kept"]);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_damaged_workspace_opens_again_from_a_snapshot_listed_without_opening_it() {
    let dir = std::env::temp_dir().join(format!("pikos-ffi-damaged-{}", unique_suffix()));
    std::fs::create_dir_all(dir.join("backups")).unwrap();
    let path = dir.join("pikos.sqlite").to_string_lossy().into_owned();
    let made = dir.join("backups").join("pre-migration-1.sqlite");
    let ws = Workspace::open(path.clone()).await.unwrap();
    tagged_page(&ws, "Kept", None, &[], 0, None).await;
    ws.backup_database(made.to_string_lossy().into_owned())
        .await
        .unwrap();
    std::fs::write(dir.join("backups").join("pre-import-1.sqlite"), "broken").unwrap();
    drop(ws);
    for suffix in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{path}{suffix}"));
    }
    std::fs::write(&path, vec![0x41; 8192]).unwrap();
    assert!(matches!(
        Workspace::open(path.clone()).await,
        Err(WorkspaceError::Damaged { .. })
    ));

    let snapshots = list_snapshots(path.clone()).unwrap();
    let of = |kind| snapshots.iter().find(|s| s.kind == kind).unwrap();
    let refused =
        restore_damaged_workspace(path.clone(), of(SnapshotKind::BeforeImport).path.clone())
            .await
            .unwrap_err();
    assert!(
        refused.to_string().contains("That backup is damaged"),
        "{refused}"
    );
    let update = of(SnapshotKind::BeforeUpdate);
    assert!(update.created_at_ms > 1_700_000_000_000);
    restore_damaged_workspace(path.clone(), update.path.clone())
        .await
        .unwrap();

    let pages = Workspace::open(path)
        .await
        .unwrap()
        .list_pages(PageQuery::default())
        .await
        .unwrap();
    assert_eq!(
        pages.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        ["Kept"]
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn deleting_all_data_leaves_nothing_behind_and_the_workspace_usable() {
    let dir = std::env::temp_dir().join(format!("pikos-ffi-delete-{}", unique_suffix()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pikos.sqlite").to_string_lossy().into_owned();
    let ws = Workspace::open(path).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let page = tagged_page(&ws, "Standup", Some(folder.id), &[], 0, None).await;
    ws.set_page_repeat(
        page.clone(),
        Repeat {
            freq: RepeatFreq::Daily,
            interval: 1,
            weekdays: vec![],
            month_week: None,
            ends: RepeatEnds::Never,
            keeps_pattern: false,
        },
    )
    .await
    .ok();
    let trashed = tagged_page(&ws, "Mistake", None, &[], 0, None).await;
    ws.trash_page(trashed).await.unwrap();

    ws.delete_all_data().await.unwrap();

    assert!(ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .is_empty());
    assert!(ws.list_folders().await.unwrap().is_empty());
    assert!(
        ws.list_trashed_pages().await.unwrap().is_empty(),
        "the trash goes too — this is not a tidy-up"
    );

    // And the workspace still works afterwards, rather than needing a restart.
    let fresh = ws.create_page(new_page("Starting over")).await.unwrap();
    assert_eq!(ws.get_page(fresh.id).await.unwrap().title, "Starting over");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn deleting_all_data_takes_the_images_the_snapshots_and_the_deleted_text_off_the_device() {
    let dir = std::env::temp_dir().join(format!("pikos-ffi-wipe-{}", unique_suffix()));
    std::fs::create_dir_all(dir.join("assets")).unwrap();
    std::fs::create_dir_all(dir.join("backups")).unwrap();
    let path = dir.join("pikos.sqlite").to_string_lossy().into_owned();
    let ws = Workspace::open(path.clone()).await.unwrap();
    let title = "Zanzibar passport renewal";
    let tag = "kilimanjaro-visa";
    let held = "Okavango permit held for its parent";
    ws.create_page(NewPage {
        tags: Some(vec![tag.to_string()]),
        ..new_page(title)
    })
    .await
    .unwrap();
    {
        let pool = pikos_db::open_pool(&path).await.unwrap();
        sqlx::query(
            "INSERT INTO replica_pen (name, record, since, reason) VALUES ('page:held', ?, '0', 'unknown_parent')",
        )
        .bind(format!(r#"{{"title":"{held}"}}"#))
        .execute(&pool)
        .await
        .unwrap();
        pikos_db::close_pool(&pool).await;
    }
    std::fs::write(dir.join("assets").join("photo.png"), b"image bytes").unwrap();
    let snapshot = dir
        .join("backups")
        .join("pre-migration-20260101T000000000Z-v1-to-v2.sqlite");
    ws.backup_database(snapshot.to_string_lossy().into_owned())
        .await
        .unwrap();

    ws.delete_all_data().await.unwrap();

    assert_eq!(std::fs::read_dir(dir.join("assets")).unwrap().count(), 0);
    assert!(!dir.join("backups").exists());
    for suffix in ["", "-wal"] {
        let bytes = std::fs::read(format!("{path}{suffix}")).unwrap_or_default();
        for deleted in [title, tag, held] {
            assert!(
                !bytes
                    .windows(deleted.len())
                    .any(|w| w == deleted.as_bytes()),
                "{deleted:?} is still in pikos.sqlite{suffix}"
            );
        }
    }
    let fresh = ws.create_page(new_page("Starting over")).await.unwrap();
    assert_eq!(ws.get_page(fresh.id).await.unwrap().title, "Starting over");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_session_past_the_floor_is_recorded_with_its_length() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Deep work")).await.unwrap();

    let outcome = ws
        .record_focus_session(
            page.id.clone(),
            "2026-03-15T09:00:00".to_string(),
            "2026-03-15T09:25:00".to_string(),
        )
        .await
        .unwrap();

    match outcome {
        FocusOutcome::Recorded { duration_s, label } => {
            assert_eq!(duration_s, 1_500, "the duration is the span, not a claim");
            assert_eq!(label, "Focused for 25 minutes");
        }
        other => panic!("expected Recorded, got {other:?}"),
    }
}

/// Under the floor: nothing written, and the user told why.
#[tokio::test]
async fn a_session_under_the_floor_writes_nothing_and_says_so() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Deep work")).await.unwrap();

    let outcome = ws
        .record_focus_session(
            page.id.clone(),
            "2026-03-15T09:00:00".to_string(),
            "2026-03-15T09:00:12".to_string(),
        )
        .await
        .unwrap();
    assert!(
        matches!(outcome, FocusOutcome::TooShort { .. }),
        "got {outcome:?}"
    );

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM focus_sessions")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0, "a declined session is not a stored session");
}

/// The duration is derived, so a caller cannot report one its own timestamps
/// disagree with.
#[tokio::test]
async fn the_stored_duration_comes_from_the_two_timestamps() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Deep work")).await.unwrap();

    ws.record_focus_session(
        page.id.clone(),
        "2026-03-15T09:00:00".to_string(),
        "2026-03-15T10:30:00".to_string(),
    )
    .await
    .unwrap();

    let pool = pikos_db::open_pool(&tmp.path).await.unwrap();
    let (started, ended, duration): (String, String, i64) =
        sqlx::query_as("SELECT started_at, ended_at, duration_s FROM focus_sessions")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(started, "2026-03-15T09:00:00");
    assert_eq!(ended, "2026-03-15T10:30:00");
    assert_eq!(duration, 5_400);
}

/// A clock that ran backwards is short, not long.
#[tokio::test]
async fn a_session_that_ends_before_it_began_is_declined() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Deep work")).await.unwrap();

    let outcome = ws
        .record_focus_session(
            page.id.clone(),
            "2026-03-15T10:00:00".to_string(),
            "2026-03-15T09:00:00".to_string(),
        )
        .await
        .unwrap();
    assert!(
        matches!(outcome, FocusOutcome::TooShort { .. }),
        "a negative span is not an hour: {outcome:?}"
    );
}

#[tokio::test]
async fn a_session_against_a_page_that_is_gone_is_refused() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();

    let refused = ws
        .record_focus_session(
            "nobody".to_string(),
            "2026-03-15T09:00:00".to_string(),
            "2026-03-15T09:25:00".to_string(),
        )
        .await;
    assert!(
        matches!(refused, Err(WorkspaceError::NotFound { .. })),
        "a row pointing at nothing would still count toward the totals"
    );
}

#[tokio::test]
async fn a_malformed_timestamp_is_rejected_rather_than_read_as_zero() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Deep work")).await.unwrap();

    let refused = ws
        .record_focus_session(
            page.id,
            "not a time".to_string(),
            "2026-03-15T09:25:00".to_string(),
        )
        .await;
    assert!(matches!(refused, Err(WorkspaceError::InvalidInput { .. })));
}

/// The ticking label is served, so both apps count the same way.
#[tokio::test]
async fn the_elapsed_label_crosses_the_boundary_rather_than_being_reimplemented() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    assert_eq!(ws.focus_elapsed_label(0), "0:00");
    assert_eq!(ws.focus_elapsed_label(67), "1:07");
    assert_eq!(ws.focus_elapsed_label(3_600), "1:00:00");
}

/// A daily series whose head sits `days` days in the past.
async fn overdue_series(ws: &Workspace, title: &str, days: i64) -> String {
    let page = ws.create_page(new_page(title)).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        format!("{}T09:00:00", days_ago(days)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    page.id
}

#[tokio::test]
async fn the_backlog_is_every_open_day_before_today_except_the_one_being_acted_on() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 4).await;

    // Acting on the oldest, which is where the head sits.
    let backlog = ws
        .occurrence_backlog(id.clone(), days_ago(4))
        .await
        .unwrap();
    assert_eq!(
        backlog,
        vec![days_ago(3), days_ago(2), days_ago(1)],
        "oldest first, today excluded, and not the day being acted on"
    );

    // Acting on a middle day: the head is now part of the backlog behind it.
    let backlog = ws.occurrence_backlog(id, days_ago(2)).await.unwrap();
    assert_eq!(
        backlog,
        vec![days_ago(4), days_ago(3), days_ago(1)],
        "the head is itself missed when the gesture pointed elsewhere"
    );
}

/// Today's occurrence, and tomorrow's, have nothing behind them to ask about.
#[tokio::test]
async fn a_series_that_is_not_behind_has_no_backlog() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Standup")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        format!("{}T09:00:00", pikos_db::today_local()),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    assert!(ws
        .occurrence_backlog(page.id, pikos_db::today_local())
        .await
        .unwrap()
        .is_empty());
}

/// A day already resolved is not missed — by any of the three routes.
#[tokio::test]
async fn days_already_completed_or_deleted_are_out_of_the_backlog() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 5).await;

    ws.delete_occurrence(id.clone(), days_ago(4)).await.unwrap();
    ws.complete_recurring_occurrence(
        id.clone(),
        Some(Occurrence {
            original_date: days_ago(3),
            scheduled_start: format!("{}T09:00:00", days_ago(3)),
            scheduled_end: None,
        }),
    )
    .await
    .unwrap();

    let backlog = ws.occurrence_backlog(id, days_ago(5)).await.unwrap();
    assert_eq!(
        backlog,
        vec![days_ago(2), days_ago(1)],
        "a deleted day and a completed day are both resolved"
    );
}

/// A moved occurrence is an override row, not a gap.
#[tokio::test]
async fn an_occurrence_that_was_moved_is_not_counted_as_missed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 4).await;

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    let rule_id = entries
        .iter()
        .find_map(|e| e.rule_id.clone())
        .expect("the series projects onto the days behind today");
    ws.move_occurrence(
        rule_id,
        days_ago(2),
        format!("{}T14:00:00", days_ago(2)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let backlog = ws.occurrence_backlog(id, days_ago(4)).await.unwrap();
    assert!(
        !backlog.contains(&days_ago(2)),
        "it was rescheduled, not missed: {backlog:?}"
    );
}

/// An all-day head is the case the window's extra millisecond exists for.
#[tokio::test]
async fn an_all_day_head_is_part_of_the_backlog_behind_a_later_day() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Water the plants")).await.unwrap();
    ws.set_recurrence(
        page.id.clone(),
        "FREQ=DAILY".to_string(),
        days_ago(3),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let backlog = ws.occurrence_backlog(page.id, days_ago(1)).await.unwrap();
    assert_eq!(
        backlog,
        vec![days_ago(3), days_ago(2)],
        "the head's own day counts when the gesture pointed past it"
    );
}

/// A moved occurrence of a *detached* series, which is the only kind that
/// leaves an override row without an exdate.
#[tokio::test]
async fn a_moved_occurrence_of_a_detached_series_is_not_missed() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Book club", 4).await;
    link_to_a_calendar(&tmp.path, &id).await;
    detach_from_its_calendar(&tmp.path, &id).await;

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    let rule_id = entries
        .iter()
        .find_map(|e| e.rule_id.clone())
        .expect("the series projects onto the days behind today");
    ws.move_occurrence(
        rule_id,
        days_ago(2),
        format!("{}T14:00:00", days_ago(2)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let backlog = ws.occurrence_backlog(id, days_ago(4)).await.unwrap();
    assert!(
        !backlog.contains(&days_ago(2)),
        "it was rescheduled, not missed: {backlog:?}"
    );
    assert!(
        backlog.contains(&days_ago(3)),
        "while the days either side of it still are: {backlog:?}"
    );
}

/// Occurrences from before the calendar was connected are the provider's
/// history, not work anybody missed.
#[tokio::test]
async fn occurrences_before_the_connect_day_are_history_rather_than_backlog() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Book club", 6).await;
    link_to_a_calendar(&tmp.path, &id).await;
    connected_on(&tmp.path, &id, &days_ago(3)).await;

    let backlog = ws.occurrence_backlog(id, days_ago(6)).await.unwrap();
    assert_eq!(
        backlog,
        vec![days_ago(3), days_ago(2), days_ago(1)],
        "nothing from before the connect day"
    );
}

/// Backdates a calendar link so the connect day falls inside the series. Local midday on `day`, stored as
/// UTC: UTC midnight of a local date falls on the previous day west of UTC.
async fn connected_on(path: &str, page_id: &str, day: &str) {
    use chrono::TimeZone;
    let midday = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d")
        .unwrap()
        .and_hms_opt(12, 0, 0)
        .unwrap();
    let instant = chrono::Local
        .from_local_datetime(&midday)
        .single()
        .unwrap()
        .with_timezone(&chrono::Utc);
    let pool = pikos_db::open_pool(path).await.unwrap();
    sqlx::query("UPDATE page_sync SET created_at = ? WHERE page_id = ?")
        .bind(instant.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .bind(page_id)
        .execute(&pool)
        .await
        .unwrap();
}

/// A page with no repeat has no backlog, rather than an error.
#[tokio::test]
async fn a_page_with_no_repeat_has_nothing_behind_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("One off")).await.unwrap();
    assert!(ws
        .occurrence_backlog(page.id, days_ago(2))
        .await
        .unwrap()
        .is_empty());
    assert!(ws
        .occurrence_backlog("nobody".to_string(), days_ago(2))
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn deleting_a_backlog_drops_every_day_it_was_given() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 4).await;

    let dates = vec![days_ago(4), days_ago(3), days_ago(2), days_ago(1)];
    let deleted = ws
        .delete_occurrences(id.clone(), dates.clone())
        .await
        .unwrap();
    assert_eq!(deleted, dates, "returned in order, for the undo");

    let head = ws.get_page(id.clone()).await.unwrap();
    assert_eq!(
        head.scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", pikos_db::today_local()).as_str()),
        "the series has caught up to today"
    );
    let completed = ws
        .list_completed(CompletedScope::Inbox, 50, 0)
        .await
        .unwrap();
    assert_eq!(
        completed.total, 0,
        "and nothing was marked done — that is the other arm"
    );

    ws.restore_occurrences(id.clone(), dates).await.unwrap();
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", days_ago(4)).as_str()),
        "and the undo walks the whole batch back"
    );
}

/// What a page's status and the Completed section say after a close: (status, done, total).
async fn closed_as(ws: &Workspace, id: &str) -> (String, u32, u32) {
    let page = ws.get_page(id.to_string()).await.unwrap();
    let completed = ws
        .list_completed(CompletedScope::Inbox, 50, 0)
        .await
        .unwrap();
    (page.status, completed.done, completed.total)
}

#[tokio::test]
async fn a_skipped_page_is_under_completed_but_not_counted_as_done_and_comes_back() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let done = ws.create_page(new_page("Pay rent")).await.unwrap();
    ws.set_page_status(done.id, true).await.unwrap();
    let page = ws.create_page(new_page("Write proposal")).await.unwrap();

    assert_eq!(ws.skip_page(page.id.clone()).await.unwrap(), None);
    assert_eq!(closed_as(&ws, &page.id).await, ("skipped".into(), 1, 2));

    ws.set_page_status(page.id.clone(), false).await.unwrap();
    assert_eq!(closed_as(&ws, &page.id).await, ("not_started".into(), 1, 1));
}

#[tokio::test]
async fn skipping_a_repeating_page_skips_its_next_date_and_returns_it() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;

    let skipped = ws.skip_page(id.clone()).await.unwrap();

    assert_eq!(skipped.as_deref(), Some("2099-03-02"));
    let head = ws.get_page(id.clone()).await.unwrap();
    assert_eq!(head.status, "not_started");
    assert_eq!(head.scheduled_start.as_deref(), Some("2099-03-03T09:00:00"));

    ws.uncomplete_recurring_occurrence(id.clone(), "2099-03-02".to_string())
        .await
        .unwrap();
    assert_eq!(ws.get_page(id).await.unwrap().scheduled_start, Some(first));
}

#[tokio::test]
async fn a_skipped_later_date_stays_drawn_and_reopening_it_gives_it_back_to_the_series() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;
    let drawn = || async {
        let mut entries = ws
            .calendar_range("2099-03-04".to_string(), "2099-03-04".to_string())
            .await
            .unwrap();
        assert_eq!(entries.len(), 1, "one block on the day: {entries:?}");
        entries.remove(0)
    };

    let skipped = ws
        .skip_recurring_occurrence(
            id.clone(),
            Occurrence {
                original_date: "2099-03-04".to_string(),
                scheduled_start: "2099-03-04T09:00:00".to_string(),
                scheduled_end: None,
            },
        )
        .await
        .unwrap();

    assert_eq!(skipped.as_deref(), Some("2099-03-04"));
    let block = drawn().await;
    assert_eq!(block.status, "skipped");
    assert_eq!(
        ws.get_page(id.clone()).await.unwrap().scheduled_start,
        Some(first),
        "the dates before it stay open"
    );
    let own_page = ws.get_page(block.page_id.clone()).await.unwrap();
    assert_eq!(own_page.series_id.as_ref(), Some(&id));

    ws.set_page_status(block.page_id, false).await.unwrap();
    let block = drawn().await;
    assert_eq!((block.status.as_str(), block.page_id), ("not_started", id));
    assert!(block.is_virtual, "the series draws the day again");
}

#[tokio::test]
async fn reopening_a_done_date_gives_it_back_to_the_series() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let (id, first) = daily_series(&ws, "Standup", "2099-03-02").await;
    let done = ws
        .complete_recurring_occurrence(id.clone(), None)
        .await
        .unwrap();

    ws.set_page_status(done.clone_id.clone(), false)
        .await
        .unwrap();

    assert_eq!(ws.get_page(id).await.unwrap().scheduled_start, Some(first));
    assert!(matches!(
        ws.get_page(done.clone_id).await,
        Err(WorkspaceError::NotFound { .. })
    ));
}

#[tokio::test]
async fn skipping_a_backlog_leaves_a_skipped_page_per_day_and_says_which() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 3).await;

    let dates = ws.skip_occurrences_to_today(id.clone(), 99).await.unwrap();

    assert_eq!(dates, vec![days_ago(3), days_ago(2), days_ago(1)]);
    assert_eq!(closed_as(&ws, &id).await, ("not_started".into(), 0, 3));
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", pikos_db::today_local()).as_str()),
    );
}

#[tokio::test]
async fn completing_a_backlog_leaves_one_done_page_per_day() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 3).await;

    let done = ws
        .complete_occurrences_to_today(id.clone(), 3)
        .await
        .unwrap();
    assert_eq!(done, 3);

    let completed = ws
        .list_completed(CompletedScope::Inbox, 50, 0)
        .await
        .unwrap();
    assert_eq!(
        completed.total, 3,
        "each missed day is its own done page, not one covering all three"
    );
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", pikos_db::today_local()).as_str()),
    );
}

/// Today is where it stops, whatever it was asked for.
#[tokio::test]
async fn completing_a_backlog_never_runs_past_today() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 2).await;

    let done = ws
        .complete_occurrences_to_today(id.clone(), 99)
        .await
        .unwrap();
    assert_eq!(done, 2, "a generous budget does not eat tomorrow");
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", pikos_db::today_local()).as_str()),
    );
}

/// The budget is the other bound, and it is the caller's count.
#[tokio::test]
async fn completing_a_backlog_stops_at_the_number_it_was_given() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 5).await;

    assert_eq!(
        ws.complete_occurrences_to_today(id.clone(), 2)
            .await
            .unwrap(),
        2
    );
    assert_eq!(
        ws.get_page(id).await.unwrap().scheduled_start.as_deref(),
        Some(format!("{}T09:00:00", days_ago(3)).as_str()),
        "three days still owed"
    );
}

#[tokio::test]
async fn a_pages_reminders_are_listed_smallest_lead_first_and_removed_one_or_all() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let page = ws.create_page(new_page("Dentist")).await.unwrap();
    assert!(ws
        .list_page_reminders(page.id.clone())
        .await
        .unwrap()
        .is_empty());

    ws.add_page_reminder(page.id.clone(), 30).await.unwrap();
    ws.add_page_reminder(page.id.clone(), 10).await.unwrap();
    let listed = ws.list_page_reminders(page.id.clone()).await.unwrap();
    assert_eq!(
        listed.iter().map(|r| r.minutes_before).collect::<Vec<_>>(),
        [10, 30]
    );

    ws.delete_page_reminder(listed[0].id.clone()).await.unwrap();
    let left = ws.list_page_reminders(page.id.clone()).await.unwrap();
    assert_eq!(
        left.iter().map(|r| r.minutes_before).collect::<Vec<_>>(),
        [30]
    );

    ws.add_page_reminder(page.id.clone(), 0).await.unwrap();
    ws.clear_page_reminders(page.id.clone()).await.unwrap();
    assert!(ws
        .list_page_reminders(page.id.clone())
        .await
        .unwrap()
        .is_empty());
}

/// A detached calendar series with its occurrence two days ago moved to 14:00.
async fn series_with_a_moved_occurrence(tmp: &TempWorkspace, ws: &Workspace) -> String {
    let id = overdue_series(ws, "Book club", 4).await;
    link_to_a_calendar(&tmp.path, &id).await;
    detach_from_its_calendar(&tmp.path, &id).await;
    let rule_id = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap()
        .iter()
        .find_map(|e| e.rule_id.clone())
        .expect("the series projects onto the days behind today");
    ws.move_occurrence(
        rule_id,
        days_ago(2),
        format!("{}T14:00:00", days_ago(2)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();
    id
}

fn on_day<'a>(entries: &'a [CalendarEntry], day: &str) -> Vec<&'a CalendarEntry> {
    entries
        .iter()
        .filter(|e| e.original_date.as_deref() == Some(day))
        .collect()
}

#[tokio::test]
async fn a_calendar_series_occurrence_that_was_moved_is_drawn_where_it_went() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    series_with_a_moved_occurrence(&tmp, &ws).await;

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    let moved = on_day(&entries, &days_ago(2));
    assert_eq!(moved.len(), 1, "once, not also at its old slot: {moved:#?}");
    assert_eq!(
        moved[0].scheduled_start,
        format!("{}T14:00:00", days_ago(2))
    );
    assert!(moved[0].rule_id.is_some() && !moved[0].schedule_locked);
}

#[tokio::test]
async fn deleting_a_moved_occurrence_takes_it_off_the_calendar() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = series_with_a_moved_occurrence(&tmp, &ws).await;

    ws.delete_occurrence(id, days_ago(2)).await.unwrap();

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    assert!(on_day(&entries, &days_ago(2)).is_empty());
}

#[tokio::test]
async fn completing_a_moved_occurrence_records_its_original_day() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = series_with_a_moved_occurrence(&tmp, &ws).await;

    ws.complete_recurring_occurrence(
        id.clone(),
        Some(Occurrence {
            original_date: days_ago(2),
            scheduled_start: format!("{}T14:00:00", days_ago(2)),
            scheduled_end: None,
        }),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    assert!(
        on_day(&entries, &days_ago(2)).is_empty(),
        "the done page stands there instead"
    );
    let backlog = ws.occurrence_backlog(id, days_ago(4)).await.unwrap();
    assert!(!backlog.contains(&days_ago(2)), "{backlog:?}");
}

#[tokio::test]
async fn a_moved_occurrence_of_a_native_series_is_not_drawn_twice() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let id = overdue_series(&ws, "Standup", 4).await;
    let rule_id = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap()
        .iter()
        .find_map(|e| e.rule_id.clone())
        .unwrap();
    ws.move_occurrence(
        rule_id,
        days_ago(2),
        format!("{}T14:00:00", days_ago(2)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    let on_the_day: Vec<_> = entries
        .iter()
        .filter(|e| e.scheduled_start.starts_with(&days_ago(2)))
        .collect();
    assert_eq!(
        on_the_day.len(),
        1,
        "the clone, and nothing from the rule: {on_the_day:#?}"
    );
    assert!(
        on_the_day[0].rule_id.is_none(),
        "a native move leaves an ordinary page"
    );
    let _ = id;
}

#[tokio::test]
async fn moving_a_moved_occurrence_again_moves_the_same_one() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    series_with_a_moved_occurrence(&tmp, &ws).await;
    let rule_id = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap()
        .iter()
        .find_map(|e| e.rule_id.clone())
        .unwrap();

    ws.move_occurrence(
        rule_id,
        days_ago(2),
        format!("{}T16:30:00", days_ago(2)),
        None,
        "UTC".to_string(),
    )
    .await
    .unwrap();

    let entries = ws
        .calendar_range(days_ago(4), pikos_db::today_local())
        .await
        .unwrap();
    let moved = on_day(&entries, &days_ago(2));
    assert_eq!(moved.len(), 1, "{moved:#?}");
    assert_eq!(
        moved[0].scheduled_start,
        format!("{}T16:30:00", days_ago(2))
    );
}

#[tokio::test]
async fn a_hand_arranged_inbox_keeps_its_order_and_ignores_pages_from_elsewhere() {
    let tmp = TempWorkspace::new();
    let ws = Workspace::open(tmp.path.clone()).await.unwrap();
    let a = ws.create_page(new_page("A")).await.unwrap();
    let b = ws.create_page(new_page("B")).await.unwrap();
    let c = ws.create_page(new_page("C")).await.unwrap();
    let folder = ws.create_folder("Work".to_string(), None).await.unwrap();
    let elsewhere = ws
        .create_page(NewPage {
            folder_id: Some(folder.id.clone()),
            ..new_page("Elsewhere")
        })
        .await
        .unwrap();
    let sort_order_of = |pages: &[pikos_ffi::workspace::PageSummary], id: &str| {
        pages.iter().find(|p| p.id == id).map(|p| p.sort_order)
    };
    let before = sort_order_of(
        &ws.list_pages(PageQuery::default()).await.unwrap(),
        &elsewhere.id,
    );

    ws.reorder_pages(
        None,
        vec![
            c.id.clone(),
            elsewhere.id.clone(),
            a.id.clone(),
            b.id.clone(),
        ],
    )
    .await
    .unwrap();

    let mut inbox: Vec<_> = ws
        .list_pages(PageQuery::default())
        .await
        .unwrap()
        .into_iter()
        .filter(|p| p.folder_id.is_none())
        .collect();
    inbox.sort_by_key(|p| p.sort_order);
    assert_eq!(
        inbox.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        ["C", "A", "B"]
    );
    assert_eq!(
        sort_order_of(
            &ws.list_pages(PageQuery::default()).await.unwrap(),
            &elsewhere.id
        ),
        before,
        "a page in another folder is not renumbered"
    );
}

#[tokio::test]
async fn the_phone_opens_every_shipped_workspace_and_reads_each_page() {
    let saved = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../pikos-db/tests/fixtures/workspaces");
    for entry in std::fs::read_dir(saved).unwrap() {
        let from = entry.unwrap().path();
        if from.is_dir() {
            continue;
        }
        let copy = TempWorkspace::new();
        std::fs::copy(&from, &copy.path).unwrap();
        let when = from.display();

        let ws = Workspace::open(copy.path.clone())
            .await
            .unwrap_or_else(|e| panic!("{when}: {e}"));
        let mut images = 0;
        let mut repeats = 0;
        let mut titles = Vec::new();
        for page in ws.list_pages(PageQuery::default()).await.unwrap() {
            let read = ws.get_page(page.id.clone()).await.unwrap();
            images += read.content.matches("\"image\"").count();
            let repeat = ws.page_repeat(page.id).await.unwrap();
            repeats += usize::from(read.title == "Standup" && !matches!(repeat, PageRepeat::Never));
            titles.push(read.title);
        }
        assert_eq!((images, repeats), (2, 1), "{when}");
        for title in ["Dentist", "Days off", "日本語 long notes"] {
            assert!(titles.iter().any(|t| t == title), "{when}: no {title}");
        }
    }
}
