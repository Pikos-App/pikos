use super::*;
use crate::test_support::memory_keychain as keychain;

/// Ignored by default: it writes to the machine's own keychain (a prompt on macOS, nothing
/// listening on headless Linux). `scripts/linux-keyring-check.sh` runs it where a Secret
/// Service exists, the only place the Linux backend is exercised; every other test injects a map.
#[test]
#[ignore = "writes to the machine's keychain; see scripts/linux-keyring-check.sh"]
fn the_system_keychain_round_trips() {
    let account = format!("pikos-test-{}", std::process::id());
    let kc = Keychain::system();

    kc.store(&account, "app-password").expect("store");
    assert_eq!(kc.load(&account).expect("load"), "app-password");
    kc.delete(&account).expect("delete");
    assert!(matches!(kc.load(&account), Err(KeychainError::NotFound)));
}

/// Two builds under a service made up for this run, so no person's sign-in is in reach.
#[cfg(target_os = "macos")]
#[test]
#[ignore = "writes to the machine's keychain: cargo test -p pikos-calendar-sync --lib -- --ignored sweeping"]
fn sweeping_one_build_leaves_another_builds_credentials() {
    let service = format!("app.pikos.test-{}", std::process::id());
    let build = |owner: Option<&str>| KeyringStore {
        service: service.clone(),
        owner: owner.map(str::to_string),
    };
    let (installed, staging) = (build(Some("app.pikos.a")), build(Some("app.pikos.b")));
    installed.set("installed-1", "secret").unwrap();
    staging.set("staging-1", "secret").unwrap();
    staging.set("staging-2", "secret").unwrap();

    build(None).delete_all().unwrap();
    let after_no_owner = staging.get("staging-1");
    staging.delete_all().unwrap();
    let after_sweep = ["installed-1", "staging-1", "staging-2"].map(|key| staging.get(key).is_ok());
    installed.delete("installed-1").unwrap();

    assert_eq!(after_no_owner.unwrap(), "secret");
    assert_eq!(after_sweep, [true, false, false]);
}

/// `cargo test` runs a wipe on the machine's keychain, where a person's sign-ins are.
#[cfg(target_os = "macos")]
#[test]
fn a_test_process_owns_no_credentials_to_sweep() {
    assert_eq!(KeyringStore::for_this_app().owner, None);
}

/// Our own `load` returning `NotFound` would also be the answer if `delete` merely forgot a
/// handle, so the reader is `secret-tool`, which asks the Secret Service directly.
#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs a real Secret Service; see scripts/linux-keyring-check.sh"]
fn a_deleted_credential_is_gone_from_the_session_keyring() {
    let account = format!("pikos-test-delete-{}", std::process::id());
    let kc = Keychain::system();

    kc.store(&account, "app-password").expect("store");
    // Without this the assertion below would pass against a keyring that never held the secret,
    // a search that matches nothing, or a missing tool.
    assert!(
        secret_tool_output().contains(&account),
        "secret-tool cannot see a credential that was just stored, so the check below proves \
         nothing. Its output was:\n{}",
        secret_tool_output()
    );

    kc.delete(&account).expect("delete");

    assert!(
        !secret_tool_output().contains(&account),
        "the credential survived delete:\n{}",
        secret_tool_output()
    );
}

/// Run outside `dbus-run-session`. The assertion is about what somebody is told: a D-Bus
/// error on its own reads as a crash and names nothing to fix.
// qa: LNX-05
#[cfg(target_os = "linux")]
#[test]
#[ignore = "needs a session with no Secret Service; see scripts/linux-keyring-check.sh"]
fn a_session_with_no_keyring_says_which_one_to_start() {
    let kc = Keychain::system();
    let err = kc
        .store("pikos-test-no-daemon", "app-password")
        .expect_err("storing a password with no Secret Service running must fail");

    // A missing daemon is a machine that needs fixing, not a revoked credential; treating it as
    // the latter would disconnect the account instead of asking the user to start a keyring.
    assert!(!err.is_reconnect_needed(), "{err}");

    let message = err.user_message();
    for name in ["GNOME Keyring", "KWallet", "KeePassXC"] {
        assert!(message.contains(name), "{message:?} does not name {name}");
    }
}

#[cfg(target_os = "linux")]
fn secret_tool_output() -> String {
    let out = std::process::Command::new("secret-tool")
        .args(["search", "--all", "service", SERVICE])
        .output()
        .expect("secret-tool: scripts/linux-keyring-check.sh installs libsecret-tools");
    format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
}

/// With no feature named, keyring compiles in an in-memory mock that accepts every write and
/// shares nothing between `Entry` instances, so Connect appears to work and every later launch
/// reads `NotFound`, while every other test here still passes. A manifest check, because the
/// round trip (`scripts/linux-keyring-check.sh`) needs a Secret Service this suite lacks.
#[test]
fn every_platform_names_a_keyring_backend() {
    let manifest = include_str!("../Cargo.toml");
    let mut checked = 0;

    for (platform, section) in [
        (
            "macos and ios",
            "[target.'cfg(any(target_os = \"macos\", target_os = \"ios\"))'.dependencies]",
        ),
        (
            "linux",
            "[target.'cfg(target_os = \"linux\")'.dependencies]",
        ),
    ] {
        let body = manifest
            .split(section)
            .nth(1)
            .unwrap_or_else(|| panic!("{section} is gone from Cargo.toml"));
        let line = body
            .lines()
            .find(|l| l.trim_start().starts_with("keyring"))
            .unwrap_or_else(|| panic!("{platform} names no keyring dependency"));
        assert!(
            line.contains("features"),
            "{platform} names keyring with no backend feature, so it gets the in-memory mock: {line}"
        );
        checked += 1;
    }

    assert_eq!(checked, 2, "a target block stopped being checked");
}

#[test]
fn store_then_load_round_trips() {
    let kc = keychain();
    kc.store("acct-1", "app-password").unwrap();
    assert_eq!(kc.load("acct-1").unwrap(), "app-password");
}

#[test]
fn store_overwrites_existing_secret() {
    let kc = keychain();
    kc.store("acct-1", "old").unwrap();
    kc.store("acct-1", "new").unwrap();
    assert_eq!(kc.load("acct-1").unwrap(), "new");
}

#[test]
fn load_missing_is_reconnect_needed() {
    let kc = keychain();
    let err = kc.load("never-stored").unwrap_err();
    assert!(matches!(err, KeychainError::NotFound));
    assert!(err.is_reconnect_needed());
}

#[test]
fn delete_removes_the_secret() {
    let kc = keychain();
    kc.store("acct-1", "secret").unwrap();
    kc.delete("acct-1").unwrap();
    assert!(matches!(kc.load("acct-1"), Err(KeychainError::NotFound)));
}

#[test]
fn delete_missing_is_idempotent() {
    let kc = keychain();
    kc.delete("acct-1").unwrap();
    kc.delete("acct-1").unwrap();
}

#[test]
fn secrets_are_keyed_per_account() {
    let kc = keychain();
    kc.store("acct-1", "secret-1").unwrap();
    kc.store("acct-2", "secret-2").unwrap();
    assert_eq!(kc.load("acct-1").unwrap(), "secret-1");
    assert_eq!(kc.load("acct-2").unwrap(), "secret-2");
    kc.delete("acct-1").unwrap(); // leaves acct-2 intact

    assert!(matches!(kc.load("acct-1"), Err(KeychainError::NotFound)));
    assert_eq!(kc.load("acct-2").unwrap(), "secret-2");
}

#[test]
fn backend_error_is_not_reconnect_needed() {
    assert!(!KeychainError::Backend("locked".into()).is_reconnect_needed());
}

#[test]
fn keyring_no_entry_maps_to_not_found() {
    assert!(matches!(
        map_err(keyring::Error::NoEntry),
        KeychainError::NotFound
    ));
    assert!(matches!(
        map_err(keyring::Error::BadEncoding(vec![0xff])),
        KeychainError::Backend(_)
    ));
}
