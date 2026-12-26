//! macOS foreground notifications via the modern UserNotifications framework.
//!
//! `tauri-plugin-notification` delivers through the deprecated `NSUserNotification`
//! API, whose delegate lacks `userNotificationCenter:shouldPresentNotification:`, so
//! macOS doesn't present a banner while Pikos is frontmost. `UNUserNotificationCenter`
//! with a delegate returning `.banner | .list | .sound` presents regardless of focus.
//!
//! `UNUserNotificationCenter currentNotificationCenter` raises an Objective-C
//! exception in a process not running from an app bundle (the unbundled binary of
//! `tauri dev` or a `--no-bundle` build). It is thrown inside the framework's
//! `dispatch_once` initialization, where libdispatch calls `std::terminate` before
//! it can propagate, so `objc2::exception::catch` cannot save us. Every entry point
//! first checks `is_bundled()` and returns `false` (the caller falls back to the
//! plugin path) when unbundled. The `catch` wrappers guard any other Objective-C
//! exception.

#![allow(non_snake_case)]

use std::panic::AssertUnwindSafe;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::OnceLock;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread};
use objc2_foundation::{NSArray, NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};
use tauri::AppHandle;

use super::scheduler::Permission;

/// Lets the leaked notification delegate route clicks back into the webview. Set once on the
/// main thread before any notification is delivered.
static NOTIFICATION_APP: OnceLock<AppHandle> = OnceLock::new();

// rustfmt would move the same-line `// SAFETY:` comments (required by the
// source audit) off the `unsafe impl` lines below, so skip formatting here.
#[rustfmt::skip]
define_class!(
    // SAFETY: NSObject has no subclassing requirements we violate, and the
    // delegate holds no Rust ivars / Drop logic.
    #[unsafe(super(NSObject))]
    #[name = "PikosNotificationDelegate"]
    struct PikosNotificationDelegate;

    unsafe impl NSObjectProtocol for PikosNotificationDelegate {} // SAFETY: NSObject conformance, no added invariants

    unsafe impl UNUserNotificationCenterDelegate for PikosNotificationDelegate { // SAFETY: selector + signature match the protocol's willPresent method
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion_handler: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            let options = UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound;
            completion_handler.call((options,));
        }

        // The only click callback any desktop platform gives us (see `notifications::click`).
        // The request identifier is the `notification_log` row id, so the click marks that row
        // opened and knows which page to open, via the deep-link channel. We register no
        // dismiss action, so any response is a click.
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive_response(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion_handler: &DynBlock<dyn Fn()>,
        ) {
            // Read the identifier synchronously — the response object is only
            // valid for the duration of this callback.
            let identifier: String = unsafe {
                let notification: Retained<UNNotification> = msg_send![response, notification];
                let request: Retained<UNNotificationRequest> = msg_send![&*notification, request];
                let id: Retained<NSString> = msg_send![&*request, identifier];
                id.to_string()
            };
            if let Some(app) = NOTIFICATION_APP.get() {
                // The log read/write is async, and the OS wants this callback
                // back promptly, so hand the rest to the async runtime.
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    crate::notifications::click::route_click(&app, &identifier).await;
                });
            }
            completion_handler.call(());
        }
    }
);

impl PikosNotificationDelegate {
    fn new() -> Retained<Self> {
        unsafe { msg_send![Self::alloc(), init] } // SAFETY: standard alloc/init of a no-ivar NSObject subclass
    }
}

/// Callers must check this before touching the UserNotifications framework, which throws an
/// uncatchable exception unbundled. Read from where the process runs, not from
/// `bundleIdentifier`: the plugin fallback gives an unbundled process an identifier on its
/// first notification, so an identifier check passes from then on and the second aborts the app.
fn is_bundled() -> bool {
    NSBundle::mainBundle()
        .bundlePath()
        .to_string()
        .ends_with(".app")
}

fn auth_status_str(status: UNAuthorizationStatus) -> &'static str {
    match status.0 {
        0 => "not_determined",
        1 => "denied",
        2 => "authorized",
        3 => "provisional",
        4 => "ephemeral",
        _ => "unknown",
    }
}

/// Call once at startup on the main thread. `false` on an unbundled dev binary, where the
/// caller relies on the plugin fallback.
///
/// It doesn't ask for permission: a prompt at launch lands before the person has any
/// reminder, so the ask waits for a reason (`notifications_off_asking_first`).
pub fn setup(app: &AppHandle) -> bool {
    if !is_bundled() {
        log::warn!("un_setup_unavailable (unbundled build) — using plugin fallback");
        return false;
    }
    // Before the delegate, so click routing works from the first notification.
    let _ = NOTIFICATION_APP.set(app.clone());
    objc2::exception::catch(AssertUnwindSafe(|| {
        let center = UNUserNotificationCenter::currentNotificationCenter();

        // The center holds its delegate weakly, so the one instance is leaked deliberately.
        let delegate = PikosNotificationDelegate::new();
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        std::mem::forget(delegate);

        // Delivery depends on this value, and it can disagree with System Settings when the request
        // errored: Denied/NotDetermined there means this binary isn't the one usernoted authorized.
        let settings_handler = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            let settings = unsafe { settings.as_ref() };
            log::info!(
                "un_settings authorization_status={} alert_setting={}",
                auth_status_str(settings.authorizationStatus()),
                settings.alertSetting().0
            );
        });
        center.getNotificationSettingsWithCompletionHandler(&settings_handler);
    }))
    .map_err(|e| {
        log::warn!(
            "un_setup_unavailable exception={e:?} (unbundled build?) — using plugin fallback"
        )
    })
    .is_ok()
}

const CENTER_READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(2);

/// Whether the system has notifications turned off for Pikos, read fresh so a
/// change in System Settings counts from the next tick. Only an explicit denial
/// counts: an unbundled build, a read that fails or times out, and every other
/// status answer `false`, so delivery goes ahead as before. Authorized with the
/// alert style set to None is not a denial either, since macOS still lists the
/// notification in Notification Center.
pub async fn notifications_off() -> bool {
    authorization_status().await == Some(UNAuthorizationStatus::Denied)
}

/// As `notifications_off`, but a person who hasn't yet answered is asked first, and the
/// answer waits for them. For a switch turned on in Settings.
pub async fn notifications_off_asking_first() -> bool {
    match authorization_status().await {
        Some(UNAuthorizationStatus::NotDetermined) => !request_authorization().await,
        Some(UNAuthorizationStatus::Denied) => true,
        _ => false,
    }
}

const NOT_ASKED: u8 = 0;
const ASKING: u8 = 1;
const NOT_GRANTED: u8 = 2;

static PROMPT: AtomicU8 = AtomicU8::new(NOT_ASKED);
static PROMPT_ANSWERED: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// Settles once the prompt `permission_asking_first` put up is answered.
pub async fn permission_answered() {
    PROMPT_ANSWERED.notified().await;
}

/// For a notification about to go out. A person who hasn't yet answered is asked, without waiting
/// for them, because the reminder loop can't stand still for as long as a prompt goes ignored.
pub async fn permission_asking_first() -> Permission {
    match authorization_status().await {
        Some(UNAuthorizationStatus::Denied) => Permission::Off,
        Some(UNAuthorizationStatus::NotDetermined) => ask_once(),
        _ => Permission::Allowed,
    }
}

fn ask_once() -> Permission {
    match PROMPT.load(Ordering::Acquire) {
        ASKING => Permission::Waiting,
        // Still undetermined, so the request failed rather than being refused. The next tick asks.
        NOT_GRANTED => {
            PROMPT.store(NOT_ASKED, Ordering::Release);
            Permission::Off
        }
        _ => {
            PROMPT.store(ASKING, Ordering::Release);
            tauri::async_runtime::spawn(async {
                let granted = request_authorization().await;
                let outcome = if granted { NOT_ASKED } else { NOT_GRANTED };
                PROMPT.store(outcome, Ordering::Release);
                PROMPT_ANSWERED.notify_one();
            });
            Permission::Waiting
        }
    }
}

/// `None` on an unbundled build and when the read fails or times out.
async fn authorization_status() -> Option<UNAuthorizationStatus> {
    if !is_bundled() {
        return None;
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = std::sync::Mutex::new(Some(tx));
    // Reduced to text before the await: the exception object isn't `Send`.
    let read_failed = objc2::exception::catch(AssertUnwindSafe(|| {
        let handler = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            if let Some(tx) = tx.lock().ok().and_then(|mut tx| tx.take()) {
                let _ = tx.send(status);
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getNotificationSettingsWithCompletionHandler(&handler);
    }))
    .err()
    .map(|e| format!("exception={e:?}"));
    if let Some(why) = read_failed {
        note_settings_unread(&why);
        return None;
    }

    match tokio::time::timeout(CENTER_READ_TIMEOUT, rx).await {
        Ok(Ok(status)) => Some(status),
        Ok(Err(_)) => {
            note_settings_unread("the handler was dropped without answering");
            None
        }
        Err(_) => {
            note_settings_unread("no answer within the timeout");
            None
        }
    }
}

/// Shows the system's prompt and waits, with no timeout, since the answer is the person's.
/// `true` when they allowed notifications.
async fn request_authorization() -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = std::sync::Mutex::new(Some(tx));
    let request_failed = objc2::exception::catch(AssertUnwindSafe(|| {
        let handler = RcBlock::new(move |granted: Bool, error: *mut NSError| {
            // A non-null error means the request itself failed (e.g. a code-signature mismatch),
            // distinct from a user "Don't Allow"; name the cause rather than guess.
            match unsafe { error.as_ref() } {
                Some(err) => log::warn!(
                    "un_authorization granted={} error={}",
                    granted.as_bool(),
                    err.localizedDescription()
                ),
                None => log::info!("un_authorization granted={}", granted.as_bool()),
            }
            if let Some(tx) = tx.lock().ok().and_then(|mut tx| tx.take()) {
                let _ = tx.send(granted.as_bool());
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                &handler,
            );
    }))
    .err()
    .map(|e| format!("exception={e:?}"));
    if let Some(why) = request_failed {
        log::warn!("un_authorization_request_failed {why}");
        return false;
    }

    rx.await.unwrap_or_else(|_| {
        log::warn!("un_authorization_request_failed the handler was dropped without answering");
        false
    })
}

/// The read runs every tick, so a failure that persists is logged once per launch rather than
/// every minute. Delivery goes ahead either way.
fn note_settings_unread(why: &str) {
    static LOGGED: AtomicBool = AtomicBool::new(false);
    if !LOGGED.swap(true, Ordering::Relaxed) {
        log::warn!("un_settings_unread {why}; delivering as if notifications are on");
    }
}

/// The identifiers of Pikos's notifications still in Notification Center, each a
/// `notification_log` row id. `None` on an unbundled build or when the read fails or goes
/// unanswered, which the caller takes as nothing to tidy.
pub async fn delivered_ids() -> Option<Vec<String>> {
    if !is_bundled() {
        return None;
    }

    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = std::sync::Mutex::new(Some(tx));
    let read_failed = objc2::exception::catch(AssertUnwindSafe(|| {
        let handler = RcBlock::new(move |delivered: NonNull<NSArray<UNNotification>>| {
            let ids: Vec<String> = unsafe { delivered.as_ref() }
                .to_vec()
                .iter()
                .map(|notification| notification.request().identifier().to_string())
                .collect();
            if let Some(tx) = tx.lock().ok().and_then(|mut tx| tx.take()) {
                let _ = tx.send(ids);
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getDeliveredNotificationsWithCompletionHandler(&handler);
    }))
    .err()
    .map(|e| format!("exception={e:?}"));
    if let Some(why) = read_failed {
        log::warn!("un_delivered_unread {why}; leaving delivered reminders up");
        return None;
    }

    match tokio::time::timeout(CENTER_READ_TIMEOUT, rx).await {
        Ok(Ok(ids)) => Some(ids),
        Ok(Err(_)) | Err(_) => {
            log::warn!("un_delivered_unread no answer; leaving delivered reminders up");
            None
        }
    }
}

/// Takes the named notifications out of Notification Center.
pub fn withdraw(ids: &[String]) {
    let ids: Vec<Retained<NSString>> = ids.iter().map(|id| NSString::from_str(id)).collect();
    let removed = objc2::exception::catch(AssertUnwindSafe(|| {
        UNUserNotificationCenter::currentNotificationCenter()
            .removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(&ids));
    }));
    if let Err(e) = removed {
        log::warn!("un_withdraw_exception count={} exception={e:?}", ids.len());
    }
}

/// `false` (e.g. unbundled dev binary) means the caller should fall back to the plugin.
/// `identifier` is the `notification_log` row id; the click callback reads it back.
pub fn deliver(title: &str, body: &str, identifier: &str) -> bool {
    if !is_bundled() {
        return false;
    }
    let logged_id = identifier.to_string();
    objc2::exception::catch(AssertUnwindSafe(|| {
        let center = UNUserNotificationCenter::currentNotificationCenter();

        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        content.setSound(Some(&UNNotificationSound::defaultSound()));

        // The row id is unique per delivery, so the system doesn't coalesce distinct reminders.
        let identifier = NSString::from_str(identifier);
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &identifier,
            &content,
            None,
        );
        // Without a completion handler a rejected add is silent: the scheduler logs
        // `notification_fired` while macOS drops the banner.
        let completion = RcBlock::new(move |error: *mut NSError| {
            if let Some(err) = unsafe { error.as_ref() } {
                log::warn!(
                    "un_deliver_failed log_id={logged_id} domain={} code={} error={}",
                    err.domain(),
                    err.code(),
                    err.localizedDescription()
                );
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&completion));
    }))
    .map_err(|e| log::warn!("un_deliver_exception exception={e:?}; using plugin fallback"))
    .is_ok()
}
