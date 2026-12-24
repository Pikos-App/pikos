//! The mouse's back and forward side buttons on the Mac, caught before the web view sees them.
//!
//! WebKit gave the page every button past the right one as the middle button until Safari 26.4
//! (`MouseEvent.button` for auxiliary buttons, rdar 137592588), and macOS 12 and 13 never get that
//! WebKit, so there the page's own handler can't tell back from forward. AppKit's button number
//! can, on every version: 3 is back and 4 is forward. A local monitor reads it and sends the press
//! down the View menu's Back and Forward path. It swallows every part of the press, so a web view
//! that does pass the button on never sees it and the page can't step twice.

use std::ptr::NonNull;

use block2::RcBlock;
use objc2_app_kit::{NSEvent, NSEventMask, NSEventType, NSWindow};
use tauri::{AppHandle, Manager};

use crate::menu;

#[derive(Debug, PartialEq, Eq)]
enum Route {
    /// Not a side button, or not in the main window: the event carries on as usual.
    Pass,
    /// Half of a side-button press that does nothing by itself: the event stops here.
    Swallow,
    /// The release of a side button: the event stops here, and the page steps through its history.
    Step(&'static str),
}

#[derive(Debug, Clone, Copy)]
enum Phase {
    Down,
    Dragged,
    Up,
}

fn route(phase: Phase, button_number: isize, in_main_window: bool) -> Route {
    let menu_id = match button_number {
        3 => "go_back",
        4 => "go_forward",
        _ => return Route::Pass,
    };
    if !in_main_window {
        return Route::Pass;
    }
    match phase {
        Phase::Down | Phase::Dragged => Route::Swallow,
        Phase::Up => Route::Step(menu_id),
    }
}

/// Called from `setup`, on the main thread. The monitor lasts as long as the app.
pub fn install(app: &AppHandle) {
    let app = app.clone();
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit hands the monitor a valid event for the length of the call.
        let event_ref = unsafe { event.as_ref() };
        let phase = match event_ref.r#type() {
            NSEventType::OtherMouseDown => Phase::Down,
            NSEventType::OtherMouseDragged => Phase::Dragged,
            NSEventType::OtherMouseUp => Phase::Up,
            _ => return event.as_ptr(),
        };
        let in_main_window = main_window_number(&app) == Some(event_ref.windowNumber());
        match route(phase, event_ref.buttonNumber(), in_main_window) {
            Route::Pass => event.as_ptr(),
            Route::Swallow => std::ptr::null_mut(),
            Route::Step(menu_id) => {
                menu::forward_to_webview(&app, menu_id);
                std::ptr::null_mut()
            }
        }
    });
    let mask =
        NSEventMask::OtherMouseDown | NSEventMask::OtherMouseDragged | NSEventMask::OtherMouseUp;
    // SAFETY: the handler returns the event it was given or null, both of which AppKit accepts.
    match unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(mask, &handler) } {
        // AppKit keeps the monitor until it is removed, which nothing does.
        Some(monitor) => std::mem::forget(monitor),
        None => log::error!(
            "side_buttons_unavailable: AppKit refused the event monitor, so the mouse's back \
             and forward buttons only work where the web view reports them"
        ),
    }
}

fn main_window_number(app: &AppHandle) -> Option<isize> {
    let ns_window = app.get_webview_window("main")?.ns_window().ok()?;
    // SAFETY: Tauri's ns_window is the live NSWindow behind the main webview window, and the
    // monitor runs on the main thread.
    let ns_window = unsafe { &*ns_window.cast::<NSWindow>() };
    Some(ns_window.windowNumber())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn releasing_button_3_goes_back_and_button_4_goes_forward() {
        assert_eq!(route(Phase::Up, 3, true), Route::Step("go_back"));
        assert_eq!(route(Phase::Up, 4, true), Route::Step("go_forward"));
    }

    #[test]
    fn the_press_and_drag_of_a_side_button_never_reach_the_page() {
        for button in [3, 4] {
            assert_eq!(route(Phase::Down, button, true), Route::Swallow);
            assert_eq!(route(Phase::Dragged, button, true), Route::Swallow);
        }
    }

    #[test]
    fn the_middle_button_and_unknown_buttons_pass_through() {
        for phase in [Phase::Down, Phase::Dragged, Phase::Up] {
            for button in [2, 5, 6] {
                assert_eq!(route(phase, button, true), Route::Pass);
            }
        }
    }

    #[test]
    fn a_side_button_in_another_window_passes_through() {
        for phase in [Phase::Down, Phase::Dragged, Phase::Up] {
            assert_eq!(route(phase, 3, false), Route::Pass);
        }
    }
}
