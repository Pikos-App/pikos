use super::*;

#[test]
fn validate_image_ext_accepts_allowed_lowercase() {
    for ext in ALLOWED_IMAGE_EXTENSIONS {
        assert_eq!(validate_image_ext(ext).unwrap(), ext);
    }
}

#[test]
fn validate_image_ext_normalizes_case() {
    assert_eq!(validate_image_ext("PNG").unwrap(), "png");
    assert_eq!(validate_image_ext("JpEg").unwrap(), "jpeg");
}

#[test]
fn validate_image_ext_rejects_unknown_format() {
    let err = validate_image_ext("exe").unwrap_err();
    assert!(matches!(err, AppError::Invalid(_)));
    let msg = format!("{err}");
    assert!(msg.contains("exe"), "error message should echo extension");
}

#[test]
fn validate_image_ext_rejects_empty() {
    assert!(validate_image_ext("").is_err());
}

#[test]
fn ext_from_path_extracts_lowercased() {
    assert_eq!(ext_from_path(Path::new("/tmp/foo.PNG")), "png");
    assert_eq!(ext_from_path(Path::new("relative/bar.jpeg")), "jpeg");
}

#[test]
fn ext_from_path_falls_back_to_bin() {
    assert_eq!(ext_from_path(Path::new("/tmp/no-extension")), "bin");
}

#[test]
fn ext_from_path_handles_multiple_dots() {
    assert_eq!(ext_from_path(Path::new("/tmp/foo.bar.png")), "png");
}

fn unique_tmp_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("pkos_asset_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test]
async fn save_asset_copies_into_assets_dir_with_uuid_name() {
    let dir = unique_tmp_dir();
    let source = dir.join("photo.PNG");
    std::fs::write(&source, b"\x89PNG fake bytes").unwrap();

    let assets_dir = dir.join("assets");
    let saved = save_asset_into_dir(&assets_dir, &source.to_string_lossy())
        .await
        .unwrap();

    let name = saved
        .strip_prefix("assets/")
        .expect("the stored path is relative to the app data dir");
    assert!(is_pikos_asset_name(name), "{name}");
    assert!(name.ends_with(".png"));
    assert_eq!(
        std::fs::read(resolve_asset_path(&assets_dir, &saved)).unwrap(),
        b"\x89PNG fake bytes"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

// qa: PRIV-04:4
#[tokio::test]
async fn a_pasted_image_is_stored_without_the_machines_path() {
    let dir = unique_tmp_dir();
    let assets_dir = dir.join("assets");

    let saved = save_bytes_into_dir(&assets_dir, b"GIF89a".to_vec(), "GIF")
        .await
        .unwrap();

    assert!(
        saved.starts_with("assets/") && saved.ends_with(".gif"),
        "{saved}"
    );
    assert!(!saved.contains(&*dir.to_string_lossy()));
    assert_eq!(
        std::fs::read(resolve_asset_path(&assets_dir, &saved)).unwrap(),
        b"GIF89a"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn an_images_folder_that_cannot_be_made_names_the_step_and_the_folder() {
    let dir = unique_tmp_dir();
    let blocker = dir.join("not-a-folder");
    std::fs::write(&blocker, b"a file where the folder should be").unwrap();

    let err = save_bytes_into_dir(&blocker.join("assets"), b"GIF89a".to_vec(), "gif")
        .await
        .unwrap_err();

    assert_eq!(err.kind(), "Io", "{err}");
    let message = err.to_string();
    assert!(message.contains("creating the images folder"), "{message}");
    assert!(message.contains("not-a-folder"), "{message}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn save_asset_rejects_missing_source() {
    let dir = unique_tmp_dir();
    let missing = dir.join("nope.png");

    let err = save_asset_into_dir(&dir.join("assets"), &missing.to_string_lossy())
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::NotFound(_)));
    assert!(!dir.join("assets").exists());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn save_asset_rejects_disallowed_extension() {
    let dir = unique_tmp_dir();
    let source = dir.join("malware.exe");
    std::fs::write(&source, b"MZ").unwrap();

    let err = save_asset_into_dir(&dir.join("assets"), &source.to_string_lossy())
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::Invalid(_)));

    let _ = std::fs::remove_dir_all(&dir);
}

fn image_file(assets_dir: &Path, age: Duration) -> String {
    let name = format!("{}.png", uuid::Uuid::new_v4());
    let path = assets_dir.join(&name);
    std::fs::write(&path, b"png").unwrap();
    let file = std::fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(SystemTime::now() - age).unwrap();
    name
}

async fn page_showing(pool: &SqlitePool, title: &str, src: &str) -> String {
    let content = serde_json::json!({
        "type": "doc",
        "content": [{ "type": "image", "attrs": { "src": src } }]
    });
    let page = pikos_db::create_page_impl(
        pool,
        pikos_db::NewPage {
            id: None,
            folder_id: None,
            title: title.into(),
            subtitle: None,
            content: content.to_string(),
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
    .unwrap();
    page.id
}

const LONG_AGO: Duration = Duration::from_secs(7 * 24 * 60 * 60);

// qa: EDIT-24:5
#[tokio::test]
async fn an_image_no_page_refers_to_is_removed_and_one_a_page_or_the_trash_refers_to_is_kept() {
    let dir = unique_tmp_dir();
    let assets_dir = dir.join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    let pool = pikos_db::test_pool().await;
    let shown = image_file(&assets_dir, LONG_AGO);
    page_showing(&pool, "Shown", &format!("assets/{shown}")).await;
    let in_trash = image_file(&assets_dir, LONG_AGO);
    let trashed = page_showing(&pool, "Trashed", &format!("assets/{in_trash}")).await;
    pikos_db::soft_delete_page_impl(&pool, &trashed)
        .await
        .unwrap();
    let saved_by_full_path = image_file(&assets_dir, LONG_AGO);
    page_showing(
        &pool,
        "Old",
        &format!("/abs/pikos/assets/{saved_by_full_path}"),
    )
    .await;
    let orphan = image_file(&assets_dir, LONG_AGO);
    let workspace = dir.join("workspace.sqlite").to_string_lossy().to_string();

    let removed = collect_unreferenced(&pool, &workspace, &assets_dir, SystemTime::now())
        .await
        .unwrap();

    assert_eq!(removed, 1);
    assert!(!assets_dir.join(&orphan).exists());
    for kept in [&shown, &in_trash, &saved_by_full_path] {
        assert!(assets_dir.join(kept).exists(), "{kept} was removed");
    }
    let _ = std::fs::remove_dir_all(&dir);
}

// qa: EDIT-24:5
#[tokio::test]
async fn a_new_image_and_a_file_pikos_did_not_name_are_kept_though_no_page_refers_to_them() {
    let dir = unique_tmp_dir();
    let assets_dir = dir.join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    let pool = pikos_db::test_pool().await;
    let just_pasted = image_file(&assets_dir, Duration::from_secs(60));
    std::fs::write(assets_dir.join("notes.txt"), b"mine").unwrap();
    let workspace = dir.join("workspace.sqlite").to_string_lossy().to_string();

    let removed = collect_unreferenced(&pool, &workspace, &assets_dir, SystemTime::now())
        .await
        .unwrap();

    assert_eq!(removed, 0);
    assert!(assets_dir.join(&just_pasted).exists());
    assert!(assets_dir.join("notes.txt").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

async fn deliver(from: &SqlitePool, to: &SqlitePool) {
    use pikos_db::replica::{apply, build};

    let names = build::pending(from, 1_000).await.unwrap();
    let built = build::build(from, &names).await.unwrap();
    let records: Vec<_> = built
        .iter()
        .map(|b| (b.name.clone(), b.fields.clone()))
        .collect();
    apply::apply(to, &records).await.unwrap();
    let sent: Vec<_> = built.iter().map(|b| (b.name.clone(), b.clock)).collect();
    build::sent(from, &sent).await.unwrap();
}

async fn set_content(pool: &SqlitePool, page: &str, content: String) {
    let updates = pikos_db::PageUpdate {
        content: Some(content),
        ..Default::default()
    };
    pikos_db::update_page_impl(pool, page.into(), updates)
        .await
        .unwrap();
}

// qa: EDIT-24:5
#[tokio::test]
async fn an_image_another_devices_unfetched_edit_still_shows_survives_the_launch_cleanup() {
    let dir = unique_tmp_dir();
    let assets_dir = dir.join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    let workspace = dir.join("workspace.sqlite").to_string_lossy().to_string();
    let mac = pikos_db::test_pool().await;
    let phone = pikos_db::test_pool().await;
    pikos_db::replica::start(&mac).await.unwrap();
    pikos_db::replica::start(&phone).await.unwrap();
    let image = image_file(&assets_dir, LONG_AGO);
    let orphan = image_file(&assets_dir, LONG_AGO);
    let src = format!("assets/{image}");
    let page = page_showing(&mac, "Lisbon", &src).await;
    deliver(&mac, &phone).await;
    set_content(&mac, &page, r#"{"type":"doc","content":[]}"#.into()).await;
    let edited_on_phone = serde_json::json!({
        "type": "doc",
        "content": [
            { "type": "image", "attrs": { "src": src } },
            { "type": "paragraph", "content": [{ "type": "text", "text": "The harbour" }] }
        ]
    });
    set_content(&phone, &page, edited_on_phone.to_string()).await;
    let caught_up = Notify::new();

    let mut cleanup = Box::pin(collect_once_caught_up(
        &mac,
        &workspace,
        &assets_dir,
        &caught_up,
    ));
    let before_fetch = tokio::time::timeout(Duration::from_millis(200), &mut cleanup).await;
    assert!(before_fetch.is_err(), "collected before the first fetch");
    deliver(&phone, &mac).await;
    caught_up.notify_one();
    let removed = cleanup.await.unwrap();

    assert_eq!(removed, 1);
    assert!(assets_dir.join(&image).exists());
    assert!(!assets_dir.join(&orphan).exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_workspace_that_never_synced_is_cleaned_up_without_waiting() {
    let dir = unique_tmp_dir();
    let assets_dir = dir.join("assets");
    std::fs::create_dir_all(&assets_dir).unwrap();
    let workspace = dir.join("workspace.sqlite").to_string_lossy().to_string();
    let pool = pikos_db::test_pool().await;
    image_file(&assets_dir, LONG_AGO);

    let removed = collect_once_caught_up(&pool, &workspace, &assets_dir, &Notify::new())
        .await
        .unwrap();

    assert_eq!(removed, 1);
    let _ = std::fs::remove_dir_all(&dir);
}
