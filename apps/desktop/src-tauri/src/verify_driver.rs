//! The verification driver, compiled only with `--features verify-driver`.
//!
//! An agent proving a change drives a real build through this: a Unix socket in the app's own data
//! folder that runs script in the window and snapshots it. Nothing here is reachable over the
//! network, and the socket is the owner's alone. `scripts/verify-desktop.mjs` builds the app with
//! it, talks to it, and owns everything around it.
//!
//! The person's own data never reaches it. It runs only as Pikos Verify, whose data folder holds
//! nothing but a throwaway workspace the launcher creates, and `connect_db` already refuses any
//! workspace outside that folder. A build under any other identifier refuses to start. Script run
//! here has the page's whole IPC surface, whose imports may read any file under the home folder, so
//! this build closes those reads before the driver listens: see [`fence`] and [`guard`].
//!
//! One request per line, one JSON answer per line:
//!
//! ```text
//! {"cmd":"info"}               -> {"ok":true,"identifier":…,"dataDir":…,"workspace":…,"pid":…}
//! {"cmd":"eval","js":"<body>"} -> {"ok":true,"value":…}   the body of an async function
//! {"cmd":"screenshot"}         -> {"ok":true,"png":"<base64>"}
//! {"cmd":"window","bounds":{"x":…,"y":…,"width":…,"height":…}?}
//!                              -> {"ok":true,"x":…,"y":…,"width":…,"height":…}  in points,
//!                                 after moving and sizing the window when bounds are given
//! {"cmd":"windowState","mode":"minimized"|"fullscreen"|"normal"?}
//!                              -> {"ok":true,"minimized":…,"fullscreen":…,"minWidth":…,"minHeight":…}
//!                                 after asking for the mode when one is given
//! {"cmd":"quit"}               -> {"ok":true}   then quits as the Quit menu item does
//! ```

#[cfg(not(debug_assertions))]
compile_error!(
    "the verify driver is for debug builds only, and a release, staging, beta or bench build must \
     never carry it: drop `--features verify-driver`, or build with scripts/verify-desktop.mjs"
);

#[cfg(not(target_os = "macos"))]
compile_error!("the verify driver runs on macOS only");

use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::db::DbState;

/// The one identifier the driver runs under. `tauri.conf.verify.json` gives the build this name,
/// and the launcher refuses an overlay that names another.
pub const IDENTIFIER: &str = "app.pikos.desktop.verify";
const SOCKET: &str = "driver.sock";
const EVAL_TIMEOUT: Duration = Duration::from_secs(30);
const SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase")]
enum Request {
    Info,
    Eval { js: String },
    Screenshot,
    Window { bounds: Option<Bounds> },
    WindowState { mode: Option<WindowMode> },
    OtherMouse { button: i64 },
    Quit,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum WindowMode {
    Minimized,
    Fullscreen,
    Normal,
}

#[derive(Deserialize)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// Called from `setup`. An error stops the launch: a build that carries the driver under any other
/// identifier would hand a script runner to whatever workspace that identifier owns.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let identifier = &app.config().identifier;
    if identifier != IDENTIFIER {
        return Err(format!(
            "the verify driver runs only as Pikos Verify ({IDENTIFIER}), and this build is \
             {identifier}; launch it with scripts/verify-desktop.mjs launch"
        ));
    }
    fence(app)?;

    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("verify driver: finding the data folder failed: {e}"))?;
    std::fs::create_dir_all(&data_dir)
        .map_err(|e| format!("verify driver: creating {}: {e}", data_dir.display()))?;
    let socket = data_dir.join(SOCKET);
    // A socket left by a crashed launch refuses the bind. The launcher only starts this app when
    // no driver answers, so the file is stale.
    match std::fs::remove_file(&socket) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!(
                "verify driver: removing the stale {}: {e}",
                socket.display()
            ))
        }
        _ => {}
    }
    let listener = UnixListener::bind(&socket)
        .map_err(|e| format!("verify driver: binding {}: {e}", socket.display()))?;
    std::fs::set_permissions(&socket, std::fs::Permissions::from_mode(0o600))
        .map_err(|e| format!("verify driver: restricting {}: {e}", socket.display()))?;
    log::info!("verify driver listening on {}", socket.display());

    let handle = app.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            match stream {
                Ok(stream) => serve(&handle, stream, &data_dir),
                Err(e) => log::warn!("verify driver: accepting a connection failed: {e}"),
            }
        }
    });
    Ok(())
}

/// Takes the file system away from the page. The capabilities let an import read any text file or
/// folder under the home folder, which in this build would let a script read the person's files.
/// A forbidden path outranks every capability's allow, and the page reads files only for imports,
/// which here start from no further than the throwaway folder's fixtures an agent writes itself.
fn fence(app: &AppHandle) -> Result<(), String> {
    use tauri_plugin_fs::FsExt;
    app.fs_scope()
        .forbid_directory("/", true)
        .map_err(|e| format!("verify driver: closing the page's file reads failed: {e}"))
}

/// Commands this build refuses, each because it reads a file the page names. Nothing else on the
/// invoke surface reads outside the app's own folder.
const REFUSED: &[&str] = &["save_asset"];

/// The app's handler with [`REFUSED`] answered first, by refusal.
pub fn guard(
    handler: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke: tauri::ipc::Invoke| {
        let command = invoke.message.command().to_string();
        if REFUSED.contains(&command.as_str()) {
            log::warn!("verify driver: refused {command}");
            invoke.resolver.reject(format!(
                "{command} reads a file the page names, which Pikos Verify refuses"
            ));
            return true;
        }
        handler(invoke)
    }
}

fn serve(app: &AppHandle, stream: UnixStream, data_dir: &Path) {
    let Ok(reader) = stream.try_clone() else {
        log::warn!("verify driver: cloning a connection failed");
        return;
    };
    let mut writer = stream;
    for line in BufReader::new(reader).lines() {
        let Ok(line) = line else { return };
        let answer = match serde_json::from_str::<Request>(&line) {
            Ok(request) => answer(app, request, data_dir),
            Err(e) => Err(format!("not a request: {e}")),
        };
        let body = match answer {
            Ok(mut value) => {
                value["ok"] = json!(true);
                value
            }
            Err(error) => json!({ "ok": false, "error": error }),
        };
        if writeln!(writer, "{body}").is_err() {
            return;
        }
    }
}

fn answer(app: &AppHandle, request: Request, data_dir: &Path) -> Result<Value, String> {
    match request {
        Request::Info => {
            let state = app.state::<DbState>();
            let workspace = tauri::async_runtime::block_on(state.current_path());
            Ok(json!({
                "identifier": app.config().identifier,
                "dataDir": data_dir,
                "workspace": workspace,
                "pid": std::process::id(),
            }))
        }
        Request::Eval { js } => eval(app, &js).map(|value| json!({ "value": value })),
        Request::Screenshot => snapshot(app).map(|png| {
            use base64::Engine;
            json!({ "png": base64::engine::general_purpose::STANDARD.encode(png) })
        }),
        Request::Window { bounds } => window_bounds(app, bounds),
        Request::WindowState { mode } => window_state(app, mode),
        Request::OtherMouse { button } => other_mouse_click(app, button).map(|()| json!({})),
        Request::Quit => {
            crate::menu::quit(app);
            Ok(json!({}))
        }
    }
}

/// The window's frame in points, set first when `bounds` is given. Setting it raises the same
/// resize and move events a person's drag does, so the app saves it the same way.
fn window_bounds(app: &AppHandle, bounds: Option<Bounds>) -> Result<Value, String> {
    use tauri::{LogicalPosition, LogicalSize};

    let window = window(app)?;
    if let Some(b) = bounds {
        window
            .set_size(LogicalSize::new(b.width, b.height))
            .map_err(|e| format!("sizing the window: {e}"))?;
        window
            .set_position(LogicalPosition::new(b.x, b.y))
            .map_err(|e| format!("moving the window: {e}"))?;
    }

    let scale = window
        .scale_factor()
        .map_err(|e| format!("reading the window's scale: {e}"))?;
    let size = window
        .inner_size()
        .map_err(|e| format!("reading the window's size: {e}"))?
        .to_logical::<f64>(scale);
    let position = window
        .outer_position()
        .map_err(|e| format!("reading the window's position: {e}"))?
        .to_logical::<f64>(scale);

    Ok(json!({
        "x": position.x,
        "y": position.y,
        "width": size.width,
        "height": size.height,
    }))
}

/// The window's minimised and full-screen state and the smallest content size a person's drag can
/// reach, after asking for `mode` when it is given. Full screen animates, so its state reads true a
/// moment after the request. The minimum is AppKit's own: a frame set in code can go below it, and
/// only a drag is held to it, so reading it is what shows the limit is in place.
fn window_state(app: &AppHandle, mode: Option<WindowMode>) -> Result<Value, String> {
    use objc2_app_kit::NSWindow;

    let window = window(app)?;
    match mode {
        Some(WindowMode::Minimized) => window.minimize(),
        Some(WindowMode::Fullscreen) => window.set_fullscreen(true),
        Some(WindowMode::Normal) => window
            .set_fullscreen(false)
            .and_then(|()| window.unminimize()),
        None => Ok(()),
    }
    .map_err(|e| format!("changing the window's state: {e}"))?;

    let ns_window = window
        .ns_window()
        .map_err(|e| format!("reaching the window failed: {e}"))? as usize;
    let (tx, rx) = mpsc::channel::<(f64, f64)>();
    app.run_on_main_thread(move || {
        // SAFETY: Tauri's ns_window is the live NSWindow behind the main window, and this runs on
        // the main thread.
        let ns_window = unsafe { &*(ns_window as *const NSWindow) };
        let min = ns_window.contentMinSize();
        deliver(&tx, (min.width, min.height));
    })
    .map_err(|e| format!("reaching the main thread failed: {e}"))?;
    let (min_width, min_height) = rx
        .recv_timeout(SNAPSHOT_TIMEOUT)
        .map_err(|e| format!("the main thread didn't read the window's minimum: {e}"))?;

    Ok(json!({
        "minimized": window.is_minimized().map_err(|e| format!("reading minimised: {e}"))?,
        "fullscreen": window.is_fullscreen().map_err(|e| format!("reading full screen: {e}"))?,
        "minWidth": min_width,
        "minHeight": min_height,
    }))
}

/// Presses and releases a mouse button past the right one, by AppKit's number for it (2 is the
/// middle button, 3 and 4 the side buttons), at the middle of the window. The pair goes into the
/// app's own event queue, so it meets the app's event monitors and then the web view, as a real
/// mouse's does once the window server has delivered it. Posting from outside the app would need
/// an accessibility grant the agent doesn't have.
fn other_mouse_click(app: &AppHandle, button: i64) -> Result<(), String> {
    use objc2_app_kit::{NSApplication, NSEvent, NSEventModifierFlags, NSEventType, NSWindow};
    use objc2_core_graphics::{CGEvent, CGEventField};
    use objc2_foundation::NSPoint;

    if !(2..=31).contains(&button) {
        return Err(format!(
            "there's no other mouse button {button}: AppKit numbers them 2 to 31"
        ));
    }
    let ns_window = window(app)?
        .ns_window()
        .map_err(|e| format!("reaching the window failed: {e}"))? as usize;
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    app.run_on_main_thread(move || {
        let Some(mtm) = objc2::MainThreadMarker::new() else {
            deliver(&tx, Err("the window was reached off the main thread".into()));
            return;
        };
        // SAFETY: Tauri's ns_window is the live NSWindow behind the main window, and this runs on
        // the main thread.
        let ns_window = unsafe { &*(ns_window as *const NSWindow) };
        let size = ns_window.frame().size;
        let at = NSPoint::new(size.width / 2.0, size.height / 2.0);
        let post = |kind: NSEventType| -> Result<(), String> {
            let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                kind, at, NSEventModifierFlags::empty(), 0.0, ns_window.windowNumber(), None, 0, 1, 0.0,
            )
            .ok_or("AppKit refused to make the mouse event")?;
            // The constructor has no button number, so it goes in through the event's CGEvent.
            let cg = event.CGEvent().ok_or("the mouse event has no CGEvent")?;
            CGEvent::set_integer_value_field(
                Some(&cg),
                CGEventField::MouseEventButtonNumber,
                button,
            );
            let event = NSEvent::eventWithCGEvent(&cg).ok_or("AppKit refused the CGEvent")?;
            NSApplication::sharedApplication(mtm).postEvent_atStart(&event, false);
            Ok(())
        };
        let posted = post(NSEventType::OtherMouseDown).and_then(|()| post(NSEventType::OtherMouseUp));
        deliver(&tx, posted);
    })
    .map_err(|e| format!("reaching the main thread failed: {e}"))?;
    rx.recv_timeout(SNAPSHOT_TIMEOUT)
        .map_err(|e| format!("the main thread didn't post the click: {e}"))?
}

fn window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("main")
        .ok_or_else(|| "the main window isn't open".to_string())
}

/// Runs `body` as an async function in the window and waits for what it settles to. WebKit hands
/// back only a synchronous result, so the script parks its outcome on `window` and this polls it.
fn eval(app: &AppHandle, body: &str) -> Result<Value, String> {
    let window = window(app)?;
    let id = uuid::Uuid::new_v4().to_string();
    let key = serde_json::to_string(&id).map_err(|e| e.to_string())?;
    // The slot is set before the body runs, so a body that doesn't parse leaves it unset and the
    // first poll can say so rather than wait out the timeout.
    let script = format!(
        "(() => {{
           const slots = (window.__pikosDriver ??= {{}});
           slots[{key}] = null;
           (async () => {{
{body}
           }})().then(
             (value) => {{ slots[{key}] = JSON.stringify({{ ok: true, value: value ?? null }}); }},
             (error) => {{ slots[{key}] = JSON.stringify({{ ok: false, error: String(error?.stack ?? error) }}); }},
           );
         }})();"
    );
    window.eval(script).map_err(|e| format!("eval: {e}"))?;

    let poll = format!(
        "(() => {{
           const slot = window.__pikosDriver?.[{key}];
           if (slot === undefined) return 'missing';
           if (slot === null) return 'pending';
           delete window.__pikosDriver[{key}];
           return slot;
         }})()"
    );
    let started = Instant::now();
    loop {
        let (tx, rx) = mpsc::channel::<String>();
        window
            .eval_with_callback(poll.clone(), move |result| deliver(&tx, result))
            .map_err(|e| format!("eval: {e}"))?;
        let raw = rx
            .recv_timeout(SNAPSHOT_TIMEOUT)
            .map_err(|e| format!("the window stopped answering: {e}"))?;
        // The callback gets the value as JSON, so a string arrives quoted.
        let state = serde_json::from_str::<String>(&raw).unwrap_or(raw);
        match state.as_str() {
            "missing" => {
                return Err(
                    "the script didn't run: it has a syntax error, or the page reloaded \
                     before it finished"
                        .into(),
                )
            }
            "pending" if started.elapsed() > EVAL_TIMEOUT => {
                return Err(format!(
                    "the script hadn't settled after {} s",
                    EVAL_TIMEOUT.as_secs()
                ))
            }
            "pending" => std::thread::sleep(Duration::from_millis(25)),
            outcome => {
                let outcome: Value = serde_json::from_str(outcome)
                    .map_err(|e| format!("the script's result isn't JSON: {e}"))?;
                if outcome["ok"] == json!(true) {
                    return Ok(outcome["value"].clone());
                }
                return Err(outcome["error"].as_str().unwrap_or("failed").to_string());
            }
        }
    }
}

/// What the window's web view shows, as PNG, from WebKit itself. It needs no screen-recording
/// permission and can only ever see this window.
fn snapshot(app: &AppHandle) -> Result<Vec<u8>, String> {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let window = window(app)?;
    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
    window
        .with_webview(move |webview| {
            let Some(mtm) = objc2::MainThreadMarker::new() else {
                deliver(
                    &tx,
                    Err("the web view was reached off the main thread".into()),
                );
                return;
            };
            let tx = std::sync::Mutex::new(Some(tx));
            let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                let Some(tx) = tx.lock().ok().and_then(|mut slot| slot.take()) else {
                    return;
                };
                // SAFETY: WebKit passes null or a live object for each, valid for the call.
                let (image, error) = unsafe { (image.as_ref(), error.as_ref()) };
                let result = image
                    .ok_or_else(|| {
                        error.map_or_else(
                            || "WebKit returned no image".to_string(),
                            |e| e.localizedDescription().to_string(),
                        )
                    })
                    .and_then(|image| {
                        let tiff = image
                            .TIFFRepresentation()
                            .ok_or("the snapshot has no TIFF form")?;
                        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)
                            .ok_or("the snapshot isn't a bitmap")?;
                        // SAFETY: an empty properties dictionary is valid for every file type.
                        let png = unsafe {
                            bitmap.representationUsingType_properties(
                                NSBitmapImageFileType::PNG,
                                &NSDictionary::new(),
                            )
                        }
                        .ok_or("encoding the snapshot as PNG failed")?;
                        Ok(png.to_vec())
                    });
                deliver(&tx, result);
            });
            // SAFETY: on macOS Tauri's platform web view is a WKWebView, alive for this closure.
            let wkwebview = unsafe { &*webview.inner().cast::<WKWebView>() };
            // SAFETY: on the main thread, which `mtm` proves; a default configuration snapshots
            // the visible bounds.
            let config = unsafe { WKSnapshotConfiguration::new(mtm) };
            // SAFETY: as above, and the handler matches the completion block's signature.
            let () = unsafe {
                wkwebview.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler)
            };
        })
        .map_err(|e| format!("reaching the web view failed: {e}"))?;
    rx.recv_timeout(SNAPSHOT_TIMEOUT)
        .map_err(|e| format!("WebKit didn't return the snapshot: {e}"))?
}

/// A reply that arrives after its request stopped waiting has nowhere to go, which the log says.
fn deliver<T>(tx: &mpsc::Sender<T>, value: T) {
    if tx.send(value).is_err() {
        log::warn!("verify driver: an answer came after its request stopped waiting");
    }
}
