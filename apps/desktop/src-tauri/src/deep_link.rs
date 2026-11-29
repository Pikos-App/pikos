//! Opening Pikos from a `pikos://` link, and the one signal that the webview can be navigated.
//!
//! **Why a link is sometimes held.** A link that launches Pikos reaches the shell before the
//! webview has subscribed to `pikos://open-url`, and an event nobody listens for is dropped, so the
//! app would open on its last view. Links are held in [`PendingLinks`] until the webview calls
//! [`replay_held_opens`], as notification clicks are held for the same reason.

use std::sync::{Mutex, PoisonError};

use tauri::{AppHandle, Emitter, Manager};

const OPEN_URL_EVENT: &str = "pikos://open-url";

#[derive(Default)]
pub struct PendingLinks {
    inner: Mutex<PendingLinksInner>,
}

#[derive(Default)]
struct PendingLinksInner {
    listening: bool,
    queued: Vec<String>,
}

impl PendingLinks {
    fn accept(&self, url: &str) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        if guard.listening {
            return true;
        }

        guard.queued.push(url.to_string());
        false
    }

    fn start_listening(&self) -> Vec<String> {
        let mut guard = self.inner.lock().unwrap_or_else(PoisonError::into_inner);
        guard.listening = true;
        std::mem::take(&mut guard.queued)
    }
}

pub fn open_url<R: tauri::Runtime>(app: &AppHandle<R>, url: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }

    if !app.state::<PendingLinks>().accept(url) {
        log::info!("deep_link_held (shell not listening yet)");
        return;
    }

    emit_url(app, url);
}

/// The webview calls this once it has subscribed to `pikos://open-url`, so calling it early
/// loses what it replays, and calling it twice does nothing.
#[tauri::command]
pub async fn replay_held_opens<R: tauri::Runtime>(app: AppHandle<R>) {
    let held = app.state::<PendingLinks>().start_listening();
    for url in held {
        emit_url(&app, &url);
    }

    crate::notifications::click::replay_pending_notification_clicks(app).await;
}

fn emit_url<R: tauri::Runtime>(app: &AppHandle<R>, url: &str) {
    // The URL stays out of the log: a quick-add link carries the text of a page.
    if let Err(err) = app.emit(OPEN_URL_EVENT, url) {
        log::warn!("deep_link_emit_failed: {err}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::Listener;

    #[test]
    fn a_link_before_the_shell_is_listening_is_held_and_replayed_in_order() {
        let pending = PendingLinks::default();

        assert!(!pending.accept("pikos://today"));
        assert!(!pending.accept("pikos://inbox"));

        assert_eq!(
            pending.start_listening(),
            vec!["pikos://today", "pikos://inbox"]
        );
    }

    #[test]
    fn a_link_after_the_shell_is_listening_routes_straight_through() {
        let pending = PendingLinks::default();
        pending.start_listening();

        assert!(pending.accept("pikos://today"));
        assert!(
            pending.start_listening().is_empty(),
            "an accepted link was emitted, so nothing is left to replay"
        );
    }

    // qa: WIN-15
    #[tokio::test]
    async fn a_link_that_launched_the_app_reaches_the_webview_once_it_listens() {
        let app = tauri::test::mock_app();
        app.manage(PendingLinks::default());
        app.manage(crate::notifications::click::PendingClicks::default());
        app.manage(crate::db::DbState::new());

        let received = std::sync::Arc::new(Mutex::new(Vec::<String>::new()));
        let sink = received.clone();
        app.listen(OPEN_URL_EVENT, move |event| {
            sink.lock().unwrap().push(event.payload().to_string());
        });

        open_url(app.handle(), "pikos://today");
        assert!(
            received.lock().unwrap().is_empty(),
            "nothing is emitted while the webview isn't listening"
        );

        replay_held_opens(app.handle().clone()).await;
        assert_eq!(*received.lock().unwrap(), vec!["\"pikos://today\""]);

        open_url(app.handle(), "pikos://inbox");
        assert_eq!(
            *received.lock().unwrap(),
            vec!["\"pikos://today\"", "\"pikos://inbox\""]
        );
    }
}
