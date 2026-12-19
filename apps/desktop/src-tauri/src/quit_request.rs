//! macOS's own quit request, which a Dock Quit, logging out, restarting and shutting down send.
//!
//! tao's app delegate answers only `applicationWillTerminate:`, so AppKit took the request as
//! granted and ended the process at once, losing whatever typing the write queue still held.
//! This adds `applicationShouldTerminate:` to that delegate. While the window is open it answers
//! "later" and runs the menu's Quit, whose window close saves every pending edit, then replies
//! yes once the window is gone or Quit's deadline passes. A logout waits on that reply rather
//! than being cancelled, and AppKit ends the app itself.

use std::ffi::CStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use dispatch2::DispatchQueue;
use objc2::ffi::class_addMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{sel, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSApplicationTerminateReply};
use tauri::{AppHandle, Manager};

use crate::menu;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Set between answering "later" and replying, so the reply is sent once.
static WAITING: AtomicBool = AtomicBool::new(false);

/// `NSApplicationTerminateReply applicationShouldTerminate:(NSApplication *)sender`.
const SHOULD_TERMINATE_TYPES: &CStr = c"Q@:@";

type ShouldTerminate =
    extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> NSApplicationTerminateReply;

#[derive(Debug, PartialEq, Eq)]
enum Answer {
    Now,
    Later { save: bool },
}

fn answer(window_open: bool, already_waiting: bool) -> Answer {
    if !window_open {
        return Answer::Now;
    }

    Answer::Later {
        save: !already_waiting,
    }
}

extern "C-unwind" fn application_should_terminate(
    _delegate: &AnyObject,
    _cmd: Sel,
    _sender: *mut AnyObject,
) -> NSApplicationTerminateReply {
    let Some(app) = APP.get() else {
        return NSApplicationTerminateReply::TerminateNow;
    };

    let window_open = app.get_webview_window("main").is_some();
    match answer(window_open, WAITING.swap(window_open, Ordering::AcqRel)) {
        Answer::Now => NSApplicationTerminateReply::TerminateNow,
        Answer::Later { save } => {
            if save {
                log::info!("quit_requested — saving before the app ends");
                menu::quit(app);
            }
            NSApplicationTerminateReply::TerminateLater
        }
    }
}

/// Called from `setup`, on the main thread, once tao has set its delegate.
pub fn install(app: &AppHandle) {
    let Some(mtm) = MainThreadMarker::new() else {
        log::error!("quit_request_unavailable: install ran off the main thread");
        return;
    };
    let Some(delegate) = NSApplication::sharedApplication(mtm).delegate() else {
        log::error!(
            "quit_request_unavailable: the app has no delegate, so a Dock Quit or logout ends \
             Pikos without saving the last edits"
        );
        return;
    };
    let _ = APP.set(app.clone());

    let class: *const AnyClass = AsRef::<AnyObject>::as_ref(&*delegate).class();
    let method: ShouldTerminate = application_should_terminate;
    // SAFETY: the function's arguments and return match SHOULD_TERMINATE_TYPES, which is how the
    // runtime calls it, and an IMP is only ever called through that signature.
    let imp = unsafe { std::mem::transmute::<ShouldTerminate, Imp>(method) };
    // SAFETY: the class is the live delegate's, and adding a method to a registered class is
    // what class_addMethod is for.
    let added = unsafe {
        class_addMethod(
            class.cast_mut(),
            sel!(applicationShouldTerminate:),
            imp,
            SHOULD_TERMINATE_TYPES.as_ptr(),
        )
    };
    if !added.as_bool() {
        log::error!(
            "quit_request_unavailable: the delegate already answers applicationShouldTerminate:, \
             so a Dock Quit or logout may end Pikos without saving the last edits"
        );
    }
}

/// Replies yes to a waiting quit request, after the event being handled, since AppKit ends the
/// app from inside the reply. False when nothing was waiting.
pub fn reply_if_waiting() -> bool {
    if !WAITING.swap(false, Ordering::AcqRel) {
        return false;
    }

    DispatchQueue::main().exec_async(|| {
        if let Some(mtm) = MainThreadMarker::new() {
            NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(true);
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_open_window_saves_before_the_app_ends() {
        assert_eq!(answer(true, false), Answer::Later { save: true });
    }

    #[test]
    fn a_second_request_while_saving_waits_on_the_first() {
        assert_eq!(answer(true, true), Answer::Later { save: false });
    }

    #[test]
    fn with_no_window_there_is_nothing_to_save() {
        assert_eq!(answer(false, false), Answer::Now);
    }
}
