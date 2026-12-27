use super::*;
use sqlx::Connection;

const FOREIGN_TEXT: [&str; 10] = [
    "db error",
    "io:",
    "serde",
    "internal:",
    "corrupt:",
    "not found:",
    "network:",
    "SQL",
    "(code",
    "os error",
];

fn parts(error: WorkspaceError) -> (String, String) {
    match error {
        WorkspaceError::Open {
            message, detail, ..
        }
        | WorkspaceError::Damaged {
            message, detail, ..
        }
        | WorkspaceError::Database {
            message, detail, ..
        }
        | WorkspaceError::OutOfSpace { message, detail }
        | WorkspaceError::Network { message, detail } => (message, detail),
        other => panic!("expected a failure with a detail, got {other:?}"),
    }
}

async fn memory() -> sqlx::SqliteConnection {
    sqlx::SqliteConnection::connect("sqlite::memory:")
        .await
        .unwrap()
}

async fn missing_table() -> AppError {
    let mut db = memory().await;
    sqlx::query("SELECT * FROM nowhere")
        .execute(&mut db)
        .await
        .unwrap_err()
        .into()
}

async fn full_database() -> AppError {
    let mut db = memory().await;
    sqlx::query("PRAGMA max_page_count = 1")
        .execute(&mut db)
        .await
        .unwrap();
    sqlx::query("CREATE TABLE t (x)")
        .execute(&mut db)
        .await
        .unwrap_err()
        .into()
}

#[tokio::test]
async fn no_failure_shows_the_person_a_foreign_error_and_each_keeps_it_as_detail() {
    let serde = || serde_json::from_str::<i32>("nope").unwrap_err();
    let io = || std::io::Error::from_raw_os_error(2);
    let failures = vec![
        missing_table().await,
        full_database().await,
        AppError::Db(sqlx::Error::PoolTimedOut),
        AppError::Io(io()),
        AppError::Serde(serde()),
        AppError::NotFound("Page not found: p1".into()),
        AppError::Internal("rule r1: unreadable".into()),
        AppError::Corrupt("(code: 11) malformed".into()),
        AppError::Network("caldav: connection refused".into()),
    ];

    for failure in failures {
        let raw = match &failure {
            AppError::Network(m) => m.clone(),
            other => other.to_string(),
        };

        let (message, detail) = parts(failure.into());

        for foreign in FOREIGN_TEXT {
            assert!(!message.contains(foreign), "{message:?} shows {foreign:?}");
        }
        assert_eq!(detail, raw);
    }
}

#[tokio::test]
async fn opening_a_workspace_shows_no_foreign_error_either() {
    for failure in [
        missing_table().await,
        AppError::Corrupt("(code: 26) file is not a database".into()),
        AppError::Io(std::io::Error::from_raw_os_error(2)),
    ] {
        let (message, detail) = parts(WorkspaceError::opening(failure));

        for foreign in FOREIGN_TEXT {
            assert!(!message.contains(foreign), "{message:?} shows {foreign:?}");
        }
        assert!(!detail.is_empty());
    }
}

#[tokio::test]
async fn a_full_device_is_told_apart_from_any_other_failure() {
    let (message, _) = parts(full_database().await.into());
    assert_eq!(message, DEVICE_IS_FULL);

    let full_disk = std::io::Error::from(std::io::ErrorKind::StorageFull);
    let (message, _) = parts(AppError::Io(full_disk).into());
    assert_eq!(message, DEVICE_IS_FULL);

    let (message, _) = parts(missing_table().await.into());
    assert_ne!(message, DEVICE_IS_FULL);
}

#[test]
fn a_sentence_already_written_for_the_person_passes_through() {
    let (message, _) = parts(AppError::Invalid("That password was refused.".into()).into());

    assert_eq!(message, "That password was refused.");
}
