//! iCloud sync on the Mac: the workspace half of the bridge to the Swift transport, `PikosSyncMac`,
//! which the build script links in when the `icloud-sync` feature is on.
//!
//! Swift calls one function, [`pikos_replica_call`], with an operation name and JSON; Rust
//! calls `pikos_sync_start` and `pikos_sync_stop`. A C ABI that small keeps the Swift side
//! free of a second copy of the Rust code.

use std::collections::BTreeMap;
use std::ffi::{c_char, CStr, CString};
use std::sync::{Mutex, OnceLock};

use pikos_replica::codec::FieldMap;
use pikos_replica::merge::Value;
use pikos_replica::{Hlc, RecordName};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter, Manager};

use super::icloud_settings::{ICloudSyncState, UnsentGuard};
use crate::error::{AppError, AppResult};

const CONTAINER: &str = env!("PIKOS_ICLOUD_CONTAINER");

const STATUS_EVENT: &str = "icloud-sync:status";

static WORKSPACE: OnceLock<(SqlitePool, AppHandle)> = OnceLock::new();

/// What the Swift transport last reported, while sync is on.
static LINE: Mutex<Option<Line>> = Mutex::new(None);

#[derive(Clone)]
struct Line {
    text: String,
    action: String,
    syncing: bool,
    progress: String,
    sent_percent: Option<i64>,
    stopped: bool,
    refused: i64,
}

extern "C" {
    fn pikos_sync_start(container: *const c_char, zone: *const c_char);
    fn pikos_sync_stop();
    fn pikos_sync_report(state: *const c_char) -> *mut c_char;
    fn pikos_sync_report_free(report: *mut c_char);
}

/// Holds on to the workspace just opened, and syncs again if sync was on when the app last ran.
pub fn attach(app: AppHandle, pool: SqlitePool) {
    let assets = app
        .path()
        .app_data_dir()
        .map(|dir| dir.join(pikos_db::assets::ASSET_DIR));
    if WORKSPACE.set((pool.clone(), app)).is_err() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        if let Ok(assets) = assets {
            if let Err(e) = pikos_db::replica::images::set_assets_dir(&pool, &assets).await {
                log::error!("icloud: setting the images folder failed: {e}");
            }
        }
        let resuming = match pikos_db::replica::meta(&pool).await {
            Ok(meta) => meta.started && !meta.paused,
            Err(e) => {
                log::error!(
                    "icloud: reading whether sync was on failed, so it isn't resumed: {}",
                    e.log_summary()
                );
                false
            }
        };
        if resuming {
            if let Err(e) = hand_over(&pool).await {
                log::error!("icloud: resuming sync failed: {e}");
            }
        }
    });
}

async fn hand_over(pool: &SqlitePool) -> AppResult<()> {
    let meta = pikos_db::replica::meta(pool).await?;
    let zone = pikos_replica::zone::zone_name(&meta.workspace_id);
    log::info!("icloud: sync started in {zone}");
    let (Ok(container), Ok(zone)) = (CString::new(CONTAINER), CString::new(zone)) else {
        return Err(AppError::Internal(
            "a container or zone name held a NUL".into(),
        ));
    };
    unsafe { pikos_sync_start(container.as_ptr(), zone.as_ptr()) }; // SAFETY: NUL-terminated for the call, and Swift copies both
    Ok(())
}

fn stop_transport() {
    unsafe { pikos_sync_stop() }; // SAFETY: takes nothing, and Swift ignores a call while stopped
    *LINE.lock().unwrap() = None;
}

fn announce() {
    if let Some((_, app)) = WORKSPACE.get() {
        let _ = app.emit(STATUS_EVENT, ());
    }
}

pub async fn state(pool: &SqlitePool) -> AppResult<ICloudSyncState> {
    let meta = pikos_db::replica::meta(pool).await?;
    let on = meta.started && !meta.paused;
    let line = LINE.lock().unwrap().clone();
    let line = match (on, line) {
        (false, _) => Line {
            text: "Off".to_owned(),
            action: "none".to_owned(),
            syncing: false,
            progress: String::new(),
            sent_percent: None,
            // Turned off, nothing sends, so what waits counts as stuck.
            stopped: true,
            refused: 0,
        },
        (true, Some(line)) => line,
        (true, None) => Line {
            text: "Starting…".to_owned(),
            action: "none".to_owned(),
            syncing: false,
            progress: String::new(),
            sent_percent: None,
            stopped: false,
            refused: 0,
        },
    };
    let summary = pikos_db::replica::summary(pool).await?;
    let to_send = summary.pending;
    let is_stuck = line.stopped || summary.needs_update;
    Ok(ICloudSyncState {
        on,
        text: line.text,
        action: line.action,
        syncing: line.syncing,
        progress: line.progress,
        stopped: on && line.stopped,
        guard: UnsentGuard::new(to_send, line.syncing, is_stuck, line.refused),
        to_send,
        sent_percent: line.sent_percent,
    })
}

/// The sync report a tester pastes into a message; the transport adds its log and strips what pages hold.
pub async fn report(pool: &SqlitePool) -> AppResult<String> {
    let sync = state(pool).await?;
    let meta = pikos_db::replica::meta(pool).await?;
    let zone = pikos_replica::zone::zone_name(&meta.workspace_id);
    let header = format!(
        "Pikos {} on the Mac\nSync {} in {zone}\n{}",
        env!("CARGO_PKG_VERSION"),
        if sync.on { "on" } else { "off" },
        sync.text
    );
    let header = CString::new(header)
        .map_err(|_nul| AppError::Internal("the sync state held a NUL".into()))?;

    tauri::async_runtime::spawn_blocking(move || {
        let reply = unsafe { pikos_sync_report(header.as_ptr()) }; // SAFETY: NUL-terminated for the call, and Swift copies it
        if reply.is_null() {
            return Err(AppError::Internal(
                "the sync report couldn't be made".into(),
            ));
        }
        let text = unsafe { CStr::from_ptr(reply) }
            .to_string_lossy()
            .into_owned(); // SAFETY: Swift returns a NUL-terminated copy
        unsafe { pikos_sync_report_free(reply) }; // SAFETY: freed once, by the side that allocated it
        Ok(text)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

/// Pausing keeps recording changes, so turning sync back on sends what was made meanwhile.
pub async fn set_on(pool: &SqlitePool, on: bool) -> AppResult<()> {
    if on {
        let meta = pikos_db::replica::start(pool).await?;
        if meta.paused {
            pikos_db::replica::set_paused(pool, false).await?;
        }
        hand_over(pool).await?;
    } else {
        stop_transport();
        pikos_db::replica::set_paused(pool, true).await?;
    }
    announce();
    Ok(())
}

/// What the status line offers, joining another account or uploading again: both start this
/// device over as a new one, which merges its pages into whatever iCloud holds.
pub async fn act(pool: &SqlitePool) -> AppResult<()> {
    stop_transport();
    pikos_db::replica::forget(pool).await?;
    set_on(pool, true).await
}

/// Runs `op` with the JSON in `input` and returns `{"ok": …}` or `{"err": "…"}` as JSON, in a buffer
/// the caller frees with [`pikos_replica_free`].
///
/// # Safety
/// `op` must be a NUL-terminated string, `input` must point to `input_len` readable bytes, and
/// `output_len` must be writable.
#[no_mangle]
pub unsafe extern "C" fn pikos_replica_call(
    op: *const c_char,
    input: *const u8,
    input_len: usize,
    output_len: *mut usize,
) -> *mut u8 {
    // SAFETY: the caller guarantees `op` is NUL-terminated and `input` spans `input_len` bytes.
    let (op, input) = unsafe {
        (
            CStr::from_ptr(op).to_string_lossy().into_owned(),
            std::slice::from_raw_parts(input, input_len),
        )
    };
    let reply = match tauri::async_runtime::block_on(dispatch(&op, input)) {
        Ok(value) => serde_json::json!({ "ok": value }),
        Err(failed) => {
            log::warn!("icloud: {op} failed: {}", failed.message);
            serde_json::json!({ "err": failed.message, "full": failed.device_full })
        }
    };
    let mut bytes = reply.to_string().into_bytes().into_boxed_slice();
    unsafe { *output_len = bytes.len() }; // SAFETY: the caller guarantees `output_len` is writable

    let ptr = bytes.as_mut_ptr();
    std::mem::forget(bytes);
    ptr
}

/// Frees a buffer [`pikos_replica_call`] returned.
///
/// # Safety
/// `ptr` and `len` must be exactly what one call to [`pikos_replica_call`] returned, freed once.
#[no_mangle]
pub unsafe extern "C" fn pikos_replica_free(ptr: *mut u8, len: usize) {
    // SAFETY: the caller hands back the pointer and length of a boxed slice this module leaked.
    drop(unsafe { Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

#[derive(Serialize, Deserialize)]
enum Wire {
    #[serde(rename = "i")]
    Integer(i64),
    #[serde(rename = "r")]
    Real(f64),
    #[serde(rename = "t")]
    Text(String),
}

#[derive(Serialize, Deserialize)]
struct WireRecord {
    name: String,
    fields: BTreeMap<String, Wire>,
}

#[derive(Serialize)]
struct Address {
    name: String,
    store_name: String,
}

#[derive(Serialize)]
struct Built {
    record: WireRecord,
    store_name: String,
    built_at: String,
    system_fields: Option<Vec<u8>>,
}

#[derive(Deserialize)]
struct Sent {
    name: String,
    built_at: String,
}

#[derive(Deserialize)]
struct NamedData {
    name: String,
    data: Vec<u8>,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Request {
    Pending {
        limit: i64,
    },
    Build {
        names: Vec<String>,
    },
    Sent {
        sent: Vec<Sent>,
    },
    Apply {
        records: Vec<WireRecord>,
    },
    EngineState {},
    SetEngineState {
        state: Vec<u8>,
    },
    FetchFinished {},
    HeldFor {},
    Hold {
        reason: String,
    },
    AccountUser {},
    SetAccountUser {
        user: String,
    },
    Expire {},
    RequeueDeleted {
        store_names: Vec<String>,
    },
    RetryHeld {},
    MissingImages {},
    ImagesAsked {
        names: Vec<String>,
    },
    SaveSystemFields {
        records: Vec<NamedData>,
    },
    Join {
        zones: Vec<String>,
    },
    Status {
        text: String,
        action: String,
        syncing: bool,
        progress: String,
        sent_percent: Option<i64>,
        stopped: bool,
        refused: i64,
    },
    Summary {},
}

/// Why a call failed, for Swift's log, and whether room on the device is all it needs.
struct Failed {
    message: String,
    device_full: bool,
}

impl From<String> for Failed {
    fn from(message: String) -> Self {
        Failed {
            message,
            device_full: false,
        }
    }
}

async fn dispatch(op: &str, input: &[u8]) -> Result<serde_json::Value, Failed> {
    let (pool, app) = WORKSPACE
        .get()
        .ok_or_else(|| "sync hasn't started".to_string())?;
    let body: serde_json::Value = serde_json::from_slice(input).map_err(|e| unreadable(op, &e))?;
    let request: Request =
        serde_json::from_value(serde_json::json!({ op: body })).map_err(|e| unreadable(op, &e))?;
    let failed = |e: pikos_db::error::AppError| Failed {
        message: format!("{}: {e}", e.log_summary()),
        device_full: e.is_out_of_space(),
    };

    match request {
        Request::Pending { limit } => {
            let names = pikos_db::replica::build::pending(pool, limit)
                .await
                .map_err(failed)?;
            json(&names.iter().map(address).collect::<Vec<_>>())
        }
        Request::Build { names } => {
            let names = names
                .iter()
                .map(|n| parse_name(n))
                .collect::<Result<Vec<_>, _>>()?;
            let built = pikos_db::replica::build::build(pool, &names)
                .await
                .map_err(failed)?;
            let built: Vec<Built> = built
                .into_iter()
                .map(|b| Built {
                    store_name: b.name.store_name(),
                    record: WireRecord {
                        name: b.name.to_string(),
                        fields: to_wire(&b.fields),
                    },
                    built_at: b.clock.to_string(),
                    system_fields: b.system_fields,
                })
                .collect();
            json(&built)
        }
        Request::Sent { sent } => {
            let sent = sent
                .iter()
                .map(|s| Ok((parse_name(&s.name)?, parse_clock(&s.built_at)?)))
                .collect::<Result<Vec<_>, String>>()?;
            let still = pikos_db::replica::build::sent(pool, &sent)
                .await
                .map_err(failed)?;
            json(&still.iter().map(ToString::to_string).collect::<Vec<_>>())
        }
        Request::Apply { records } => {
            let records: Vec<_> = records
                .into_iter()
                .map(|r| (r.name, from_wire(r.fields)))
                .collect();
            let applied = pikos_db::replica::apply::apply_fetched(pool, &records)
                .await
                .map_err(failed)?;
            if applied.changed > 0 {
                let _ = app.emit(super::sync_loop::SYNC_APPLIED_EVENT, ());
            }
            Ok(applied_reply(&applied))
        }
        Request::EngineState {} => {
            let state = pikos_db::replica::engine_state(pool)
                .await
                .map_err(failed)?;
            json(&state)
        }
        Request::SetEngineState { state } => {
            pikos_db::replica::set_engine_state(pool, &state)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::FetchFinished {} => {
            pikos_db::replica::fetch_finished(pool)
                .await
                .map_err(failed)?;
            super::assets::FETCH_CAUGHT_UP.notify_one();
            Ok(serde_json::Value::Null)
        }
        Request::HeldFor {} => {
            let reason = pikos_db::replica::held_for(pool).await.map_err(failed)?;
            json(&reason)
        }
        Request::Hold { reason } => {
            pikos_db::replica::hold(pool, &reason)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::AccountUser {} => {
            let user = pikos_db::replica::account_user(pool)
                .await
                .map_err(failed)?;
            json(&user)
        }
        Request::SetAccountUser { user } => {
            pikos_db::replica::set_account_user(pool, &user)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::Expire {} => {
            let forgotten = pikos_db::replica::expire(pool).await.map_err(failed)?;
            json(&forgotten.iter().map(address).collect::<Vec<_>>())
        }
        Request::RequeueDeleted { store_names } => {
            pikos_db::replica::requeue_deleted(pool, &store_names)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::RetryHeld {} => {
            let applied = pikos_db::replica::apply::retry_held(pool)
                .await
                .map_err(failed)?;
            if applied.changed > 0 {
                let _ = app.emit(super::sync_loop::SYNC_APPLIED_EVENT, ());
            }
            Ok(applied_reply(&applied))
        }
        Request::MissingImages {} => {
            let missing = pikos_db::replica::images::missing(pool)
                .await
                .map_err(failed)?;
            json(&missing.iter().map(address).collect::<Vec<_>>())
        }
        Request::ImagesAsked { names } => {
            let names = names
                .iter()
                .map(|n| parse_name(n))
                .collect::<Result<Vec<_>, String>>()?;
            pikos_db::replica::images::asked(pool, &names)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::SaveSystemFields { records } => {
            let records = records
                .into_iter()
                .map(|r| Ok((parse_name(&r.name)?, r.data)))
                .collect::<Result<Vec<_>, String>>()?;
            pikos_db::replica::build::save_system_fields(pool, &records)
                .await
                .map_err(failed)?;
            Ok(serde_json::Value::Null)
        }
        Request::Join { zones } => {
            let zone = pikos_db::replica::join(pool, &zones)
                .await
                .map_err(failed)?;
            json(&zone)
        }
        Request::Status {
            text,
            action,
            syncing,
            progress,
            sent_percent,
            stopped,
            refused,
        } => {
            *LINE.lock().unwrap() = Some(Line {
                text,
                action,
                syncing,
                progress,
                sent_percent,
                stopped,
                refused,
            });
            let _ = app.emit(STATUS_EVENT, ());
            Ok(serde_json::Value::Null)
        }
        Request::Summary {} => {
            let summary = pikos_db::replica::summary(pool).await.map_err(failed)?;
            Ok(serde_json::json!({
                "pending": summary.pending,
                "needs_update": summary.needs_update,
                "last_fetch_at": summary.last_fetch_at,
                "last_sent_at": summary.last_sent_at,
                "last_received_at": summary.last_received_at,
            }))
        }
    }
}

/// serde's own text can quote the request, which carries record fields, so only its category
/// and position go back to Swift and into the log.
fn unreadable(op: &str, e: &serde_json::Error) -> String {
    format!(
        "{op}: unreadable request (Serde/{:?} at {}:{})",
        e.classify(),
        e.line(),
        e.column()
    )
}

fn json<T: Serialize>(value: &T) -> Result<serde_json::Value, Failed> {
    serde_json::to_value(value).map_err(|e| e.to_string().into())
}

fn address(name: &RecordName) -> Address {
    Address {
        name: name.to_string(),
        store_name: name.store_name(),
    }
}

fn applied_reply(applied: &pikos_db::replica::apply::Applied) -> serde_json::Value {
    serde_json::json!({
        "changed": applied.changed,
        "held": applied.held,
        "refetch": applied.refetch.iter().map(address).collect::<Vec<_>>(),
    })
}

fn parse_name(name: &str) -> Result<RecordName, String> {
    name.parse().map_err(|e| format!("{name}: {e}"))
}

fn parse_clock(clock: &str) -> Result<Hlc, String> {
    clock.parse().map_err(|e| format!("{clock}: {e}"))
}

fn to_wire(map: &FieldMap) -> BTreeMap<String, Wire> {
    map.iter()
        .filter_map(|(key, value)| {
            let wire = match value {
                Value::Null => return None,
                Value::Integer(v) => Wire::Integer(*v),
                Value::Real(v) => Wire::Real(*v),
                Value::Text(v) => Wire::Text(v.clone()),
            };
            Some((key.clone(), wire))
        })
        .collect()
}

fn from_wire(fields: BTreeMap<String, Wire>) -> FieldMap {
    fields
        .into_iter()
        .map(|(key, wire)| {
            let value = match wire {
                Wire::Integer(v) => Value::Integer(v),
                Wire::Real(v) => Value::Real(v),
                Wire::Text(v) => Value::Text(v),
            };
            (key, value)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unreadable_request_names_the_op_without_quoting_the_records() {
        let body = serde_json::json!({
            "records": [{ "name": "page:1", "fields": { "title": { "i": "Buy milk" } } }]
        });
        let err = serde_json::from_value::<Request>(serde_json::json!({ "apply": body }))
            .err()
            .unwrap();
        assert!(
            err.to_string().contains("Buy milk"),
            "serde quotes the value: {err}"
        );

        let message = unreadable("apply", &err);

        assert!(
            message.starts_with("apply: unreadable request (Serde/Data"),
            "{message}"
        );
        assert!(!message.contains("Buy milk"), "{message}");
    }
}
