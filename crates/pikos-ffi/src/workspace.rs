//! The database, as Swift sees it.
//!
//! A thin async wrapper over `pikos-db`, the single writer behind the desktop app and the CLI.
//! Nothing here reimplements storage logic: a second writer is how two clients end up
//! disagreeing about what a page is.
//!
//! [`Workspace::open`] takes a path, because where the file lives is the caller's business. On
//! iOS it is inside the App Group container so widget extensions can read the same database,
//! but that identifier is a provisioning concern and putting it here would bake a build
//! setting into a Rust crate.
//!
//! One writer in the app process, extensions read-only, WAL mode: [`ReadOnlyWorkspace`]
//! enforces that by type, and WAL comes from `pikos_db::open_pool`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

use pikos_core::calendar::occurrences::{
    virtual_occurrences_in_range, OverrideRow, SeriesPage, SeriesRule,
};
use pikos_core::dates::{next_day, parse_local_iso};
use pikos_core::nlp::quick_add::ParseResult as QuickAddParse;

use crate::series_catch_up::unreadable_repeat;
use crate::{CalendarEntry, Occurrence, RecurringCompletion};
use pikos_db::{
    AppError, DatedPage, NewPage as DbNewPage, PageDate, PageFilter as DbPageFilter,
    PageUpdate as DbPageUpdate,
};
/// What can go wrong, in terms Swift can act on.
///
/// Deliberately coarse. Swift's realistic responses are "tell the user",
/// "retry" and "this is a bug", and a fine-grained enum here would invite
/// `switch` statements that add nothing.
///
/// `message` is written for the person, so a database, file or decoding error's own text never
/// goes in it. That text is `detail`, which can quote what the person wrote, so a log keeps it
/// private. `cause` is [`AppError::log_summary`], safe to log in the open. Both cross to Swift
/// because the phone gives this crate nowhere to log to.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum WorkspaceError {
    /// The workspace could not be opened — a bad path, a corrupt file, or a
    /// migration that failed. Not retryable without changing something.
    #[error("could not open the workspace: {message}")]
    Open {
        message: String,
        cause: String,
        detail: String,
    },

    /// The workspace file is damaged, so only a backup put back over it opens again.
    #[error("the workspace is damaged: {message}")]
    Damaged {
        message: String,
        cause: String,
        detail: String,
    },

    /// The requested row does not exist. Distinct from a failure because it is
    /// routine: a widget can hold a page id that has since been deleted.
    #[error("{entity} {id} was not found")]
    NotFound { entity: String, id: String },

    /// Everything else the data layer reported.
    #[error("{message}")]
    Database {
        message: String,
        cause: String,
        detail: String,
    },

    /// The device has no room left. Distinct because freeing some is all it takes, so sync waits
    /// and tries again instead of giving up on what it couldn't write.
    #[error("{message}")]
    OutOfSpace { message: String, detail: String },

    /// A write was attempted through a read-only handle. A programming error
    /// rather than a runtime condition — see the note on `ReadOnlyWorkspace`.
    #[error("this workspace is read-only")]
    ReadOnly,

    /// An argument could not be used — a reference time that is not a
    /// wall-clock datetime, say. Distinct from `Database` because nothing is
    /// wrong with the workspace: the call was malformed and retrying it
    /// unchanged will fail the same way.
    #[error("{message}")]
    InvalidInput { message: String },

    /// The workspace understood the request and declined it — filing a page
    /// into a folder a calendar owns, say.
    ///
    /// Distinct from `Database` because nothing failed. Collapsing the two
    /// showed the user "could not read or write" over a message that already
    /// explained itself, which reads as a fault in the app rather than a rule
    /// it is enforcing.
    #[error("{message}")]
    Refused { message: String },

    /// The network was the problem — a server that did not answer, a name that
    /// did not resolve, a phone with no signal.
    ///
    /// Distinct because it is the one failure here that is worth retrying
    /// unchanged, and the only one where "try again" is honest advice. Folded
    /// into `Database` it would tell somebody on a train that their workspace
    /// is broken.
    #[error("{message}")]
    Network { message: String, detail: String },

    /// The workspace applied a migration under a number this build gives to a different one.
    /// A released migration never changes, so only a workspace an unreleased build made can be
    /// in this state, and no build can open it as it stands.
    #[error("this workspace was made by another build of Pikos: {message}")]
    MadeByAnotherBuild { message: String },

    /// The workspace has migrations this build doesn't know: it was opened by a newer Pikos.
    #[error("this workspace was made by a newer version of Pikos")]
    TooNew,
}

impl WorkspaceError {
    fn opening(error: AppError) -> Self {
        if let AppError::TooNew { .. } = error {
            return WorkspaceError::TooNew;
        }
        if let AppError::Db(sqlx::Error::Migrate(ref migrate)) = error {
            if let sqlx::migrate::MigrateError::VersionMismatch(_) = **migrate {
                return WorkspaceError::MadeByAnotherBuild {
                    message: error.to_string(),
                };
            }
        }
        let message = why_it_would_not_open(&error).to_string();
        let cause = error.log_summary();
        let detail = error.to_string();

        match error {
            AppError::Corrupt(_) => WorkspaceError::Damaged {
                message,
                cause,
                detail,
            },
            _ => WorkspaceError::Open {
                message,
                cause,
                detail,
            },
        }
    }
}

impl From<AppError> for WorkspaceError {
    fn from(error: AppError) -> Self {
        match error {
            // The data layer's conflicts carry a sentence written for a user, so it passes
            // through rather than being wrapped in a failure message.
            AppError::Conflict(message) => WorkspaceError::Refused { message },
            // Only sync produces one, and it separates "your calendar server is unreachable"
            // from "your notes are damaged".
            AppError::Network(detail) => WorkspaceError::Network {
                message: "The server couldn’t be reached. Check the address and your connection."
                    .to_string(),
                detail,
            },
            AppError::TooNew { .. } => WorkspaceError::TooNew,
            full if full.is_out_of_space() => WorkspaceError::OutOfSpace {
                message: DEVICE_IS_FULL.to_string(),
                detail: full.to_string(),
            },
            other => WorkspaceError::Database {
                message: why_it_failed(&other),
                cause: other.log_summary(),
                detail: other.to_string(),
            },
        }
    }
}

const DEVICE_IS_FULL: &str = "This device is out of space. Free some up, then try again.";

/// Read under "Couldn't save the page", so it says why and what to do next.
fn why_it_failed(error: &AppError) -> String {
    let sentence = match error {
        AppError::Invalid(message) => return message.clone(),
        AppError::NotFound(_) => {
            "What this changes is no longer here. It may have been deleted on another device."
        }
        AppError::Corrupt(_) => {
            "Part of your workspace is damaged. Restore a backup from Settings › Your data."
        }
        _ if is_busy(error) => "Your workspace was busy with another change. Try again.",
        _ => {
            "Your workspace couldn’t be read or saved. Try again, and if it keeps happening, \
             report a bug from Settings › About."
        }
    };

    sentence.to_string()
}

/// Settings can't be reached without a workspace, so nothing here sends the person there.
fn why_it_would_not_open(error: &AppError) -> &'static str {
    match error {
        AppError::Corrupt(_) => "The workspace file is damaged, so opening Pikos again won’t help.",
        _ if error.is_out_of_space() => {
            "This device is out of space. Free some up, then come back to Pikos."
        }
        _ => "The workspace file couldn’t be read. Quit Pikos and open it again.",
    }
}

fn is_busy(error: &AppError) -> bool {
    const SQLITE_BUSY: i32 = 5;
    const SQLITE_LOCKED: i32 = 6;

    matches!(sqlite_code(error), Some(SQLITE_BUSY | SQLITE_LOCKED))
}

/// The primary result code, which is the low byte of the extended one sqlx carries.
fn sqlite_code(error: &AppError) -> Option<i32> {
    let AppError::Db(sqlx::Error::Database(db)) = error else {
        return None;
    };

    let extended: i32 = db.code()?.parse().ok()?;
    Some(extended & 0xFF)
}

/// Why a snapshot was taken, as [`pikos_db::BackupKind`] has it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SnapshotKind {
    BeforeUpdate,
    BeforeImport,
    BeforeRestore,
}

/// A copy of the workspace Pikos made itself, before something rewrote it.
/// One page written as Markdown.
#[derive(Debug, uniffi::Record)]
pub struct ExportedPage {
    /// The `.md`'s path.
    pub file: String,
    /// What the file is missing, in words, or nil for a full export.
    pub shortfall: Option<String>,
}

#[derive(Debug, uniffi::Record)]
pub struct Snapshot {
    pub path: String,
    pub kind: SnapshotKind,
    /// Milliseconds since 1970.
    pub created_at_ms: i64,
}

/// Every snapshot beside the workspace at `workspace_path`, newest first. Needs no open workspace,
/// since a damaged one is when they're wanted most.
#[uniffi::export]
pub fn list_snapshots(workspace_path: String) -> Result<Vec<Snapshot>, WorkspaceError> {
    let folder = pikos_db::backups_dir(&workspace_path);

    pikos_db::list_backups(&workspace_path)?
        .into_iter()
        .map(|backup| {
            let created_at =
                chrono::DateTime::parse_from_rfc3339(&backup.created_at).map_err(|e| {
                    AppError::Internal(format!("reading when {} was made: {e}", backup.file_name))
                })?;

            Ok(Snapshot {
                path: folder
                    .join(&backup.file_name)
                    .to_string_lossy()
                    .into_owned(),
                kind: match backup.kind {
                    pikos_db::BackupKind::PreMigration => SnapshotKind::BeforeUpdate,
                    pikos_db::BackupKind::PreImport => SnapshotKind::BeforeImport,
                    pikos_db::BackupKind::PreRestore => SnapshotKind::BeforeRestore,
                },
                created_at_ms: created_at.timestamp_millis(),
            })
        })
        .collect()
}

/// Put the database at `backup` back over a workspace too damaged to open. The damaged file is kept
/// beside the snapshots. Other devices keep what they have, and this one catches up from iCloud.
#[uniffi::export(async_runtime = "tokio")]
pub async fn restore_damaged_workspace(
    workspace_path: String,
    backup: String,
) -> Result<(), WorkspaceError> {
    put_back(&workspace_path, &backup).await
}

async fn put_back(workspace_path: &str, backup: &str) -> Result<(), WorkspaceError> {
    let restored =
        pikos_db::backups::restore_file_reporting(workspace_path, Path::new(backup)).await;

    match restored {
        Ok(_) => Ok(()),
        Err(failed) => {
            let is_backup_damaged = matches!(failed.error, AppError::Corrupt(_));
            if is_backup_damaged {
                return Err(WorkspaceError::Database {
                    message: "That backup is damaged, so nothing was changed. Choose another one."
                        .to_string(),
                    cause: failed.error.log_summary(),
                    detail: failed.error.to_string(),
                });
            }

            Err(failed.error.into())
        }
    }
}

/// A page without its content, for list and calendar screens.
///
/// Content is excluded on purpose: a list of several hundred pages would
/// otherwise carry every document across the FFI boundary to render titles.
#[derive(Debug, uniffi::Record)]
pub struct PageSummary {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub status: String,
    pub priority: i64,
    pub tags: Vec<String>,
    pub sort_order: i64,
    /// Local wall-clock ISO string. See the note on dates in `lib.rs`.
    pub scheduled_start: Option<String>,
    pub scheduled_end: Option<String>,
    pub completed_at: Option<String>,
    pub parent_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Whether this page repeats.
    ///
    /// Carried because the UI cannot complete a page correctly without knowing:
    /// setting `status` on a recurring head ends the series instead of
    /// completing one occurrence of it. Cheaper than the alternative of asking
    /// per row, and the one flag that changes what a checkbox means.
    pub is_recurring: bool,
    /// True while a calendar owns this page's schedule.
    ///
    /// Carried for the same reason as `is_recurring`: it changes what the UI may
    /// offer, not just what it draws. A locked page's title and dates belong to
    /// the calendar, so rename, move and clear-date are refused at the data
    /// layer — and a menu entry whose only outcome is an error message should
    /// not be shown at all. Derived per row by the summary query, not stored.
    pub schedule_locked: bool,
}

impl From<pikos_db::PageSummary> for PageSummary {
    fn from(p: pikos_db::PageSummary) -> Self {
        PageSummary {
            id: p.id,
            folder_id: p.folder_id,
            title: p.title,
            subtitle: p.subtitle,
            status: p.status,
            priority: p.priority,
            tags: p.tags,
            sort_order: p.sort_order,
            scheduled_start: p.scheduled_start,
            scheduled_end: p.scheduled_end,
            completed_at: p.completed_at,
            parent_id: p.parent_id,
            created_at: p.created_at,
            updated_at: p.updated_at,
            is_recurring: p.is_recurring,
            schedule_locked: p.schedule_locked,
        }
    }
}

/// A page with its document.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Page {
    pub id: String,
    pub folder_id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    /// The Tiptap document, as JSON text. Swift never parses it — it hands it
    /// to the editor webview and stores whatever comes back.
    pub content: String,
    pub status: String,
    pub priority: i64,
    pub tags: Vec<String>,
    pub scheduled_start: Option<String>,
    pub scheduled_end: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    /// Which editor schema wrote `content`. A client finding a version above
    /// its own must not save over the document — see pikos-db migration 023.
    pub content_schema_version: i64,
    /// Carried for the same reason `PageSummary` carries it: an open page
    /// offers the same menu a listed one does, and which entries that menu
    /// may show turns on these two. Without them the editor would have to
    /// guess from the folder, and a detached calendar page would guess wrong.
    pub is_recurring: bool,
    /// See `PageSummary::schedule_locked`.
    pub schedule_locked: bool,
    /// A trashed page is still returned by id, so an editor holding it open can say so.
    pub is_trashed: bool,
    /// The series this page is a done or skipped date of. Reopening it gives the date back to
    /// that series and removes this page.
    pub series_id: Option<String>,
}

impl From<pikos_db::Page> for Page {
    fn from(p: pikos_db::Page) -> Self {
        Page {
            id: p.id,
            folder_id: p.folder_id,
            title: p.title,
            subtitle: p.subtitle,
            content: p.content,
            status: p.status,
            priority: p.priority,
            tags: p.tags,
            scheduled_start: p.scheduled_start,
            scheduled_end: p.scheduled_end,
            completed_at: p.completed_at,
            created_at: p.created_at,
            updated_at: p.updated_at,
            content_schema_version: p.content_schema_version,
            is_recurring: p.is_recurring,
            schedule_locked: p.schedule_locked,
            is_trashed: p.is_trashed,
            series_id: p.series_id,
        }
    }
}

/// A reminder that will fire inside the horizon, placed on the device's clock.
///
/// What the phone hands the OS: one local notification per record, identified
/// by `key`, delivered at `fire_at`. See `pikos_db::reminder_horizon`.
#[derive(Debug, uniffi::Record)]
pub struct UpcomingReminder {
    /// Distinct per (occurrence × lead), and the same key the desktop logs when
    /// it fires the same reminder.
    pub key: String,
    pub page_id: String,
    pub title: String,
    /// The occurrence's own start as stored, for wording — device-local for a
    /// native page, source-zone for a synced one.
    pub scheduled_start: String,
    /// Minutes before the start, or `-2` for the day-before anchor.
    pub minutes_before: i64,
    /// The page asked for this lead itself, rather than taking the phone's default.
    pub is_explicit: bool,
    /// When it fires on the device's clock, `YYYY-MM-DDTHH:MM:SS`.
    pub fire_at: String,
    /// Whether `fire_at` holds through a change of zone. False for a calendar's event, which is
    /// one instant.
    pub is_floating: bool,
}

impl From<pikos_db::UpcomingReminder> for UpcomingReminder {
    fn from(r: pikos_db::UpcomingReminder) -> Self {
        UpcomingReminder {
            key: r.key,
            page_id: r.page_id,
            title: r.title,
            scheduled_start: r.scheduled_start,
            minutes_before: r.minutes_before,
            is_explicit: r.is_explicit,
            fire_at: r.fire_at,
            is_floating: r.is_floating,
        }
    }
}

/// A page in the trash, as the recovery list shows it.
#[derive(Debug, uniffi::Record)]
pub struct TrashedPage {
    pub id: String,
    pub title: String,
    /// The folder it would return to. `None` for the Inbox, and also when its
    /// folder was trashed alongside it — there is no surviving name to show,
    /// and restoring the page alone would not bring the folder back.
    pub folder_name: Option<String>,
    /// When it was trashed, UTC. Drives both the "deleted N days ago" label and
    /// the auto-purge clock.
    pub deleted_at: String,
    /// True while the page still exists in a calendar upstream. Such a row
    /// carries the tombstone that suppresses the upstream event, so the trash
    /// cannot destroy it — deleting it outright would hand the next sync pass a
    /// page to resurrect. Restoring one gives it back to its calendar.
    pub is_synced: bool,
}

#[derive(Debug, uniffi::Record)]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
    pub sort_order: i64,
    /// True for a folder that mirrors a synced calendar.
    ///
    /// Pikos manages it, and the data layer enforces that: it cannot be deleted
    /// and nothing can be filed into it. Carried across so the UI can leave it
    /// out of a folder picker rather than offering a choice that will be
    /// refused.
    pub is_external_calendar: bool,
}

/// Which folder a listing is scoped to.
///
/// The data layer models this as an optional JSON value where absent means
/// "any" and null means "inbox" — a tri-state that does not survive an FFI
/// boundary, and reads as a trap even in Rust. Three named cases instead.
#[derive(Debug, uniffi::Enum)]
pub enum FolderScope {
    /// Every folder, and the inbox.
    Any,
    /// Only pages with no folder.
    Inbox,
    /// One specific folder.
    Folder { id: String },
}

/// Which finished pages a "Completed" section should show.
///
/// One case per view rather than a generic filter, because the views do not ask
/// the same question and a caller assembling the filter itself would have to
/// know that. A date view's Completed means *completed today* across every
/// folder — the things that left its sections since this morning; a folder's
/// means everything ever finished in it. Passing "today" for a folder view
/// would hide last week's work; passing a folder for Today would hide the rest
/// of what was ticked off today.
#[derive(Debug, uniffi::Enum)]
pub enum CompletedScope {
    /// Completed today, in any folder — what Today and Upcoming mean by it.
    Today,
    /// Everything ever completed with no folder.
    Inbox,
    /// Everything ever completed in one folder.
    Folder { id: String },
}
//
// CalDAV account management and a manual sync are plain async functions over the pool and the
// OS keychain, so they port unchanged. Two things structurally don't:
//
//   - Google. The grant waits on a loopback TCP listener inside the app process, and leaving
//     for the browser starts iOS suspending that process. It needs
//     `ASWebAuthenticationSession`; the PKCE half is transport-agnostic.
//   - Background polling. `run_sync_loop` is an in-process timer, which iOS suspends within
//     seconds of backgrounding.
//
// So every sync here is one the user asked for, by hand, with the app open.

/// One connected calendar account.
#[derive(Debug, uniffi::Record)]
pub struct SyncAccount {
    pub id: String,
    /// `caldav` or `google`. Google accounts can appear here — the desktop may
    /// have connected one against the same workspace — but cannot be created
    /// or repaired from the phone.
    pub provider: String,
    /// What the user calls it: an email, or server·username for CalDAV.
    pub display_name: String,
    pub auth_kind: String,
    pub created_at: String,
    /// Set when a poll hit a rejected credential. The account is then skipped
    /// entirely until somebody fixes it, so a screen that does not surface this
    /// shows an account that looks connected and silently syncs nothing.
    pub reconnect_needed: bool,
}

/// One calendar inside an account.
#[derive(Debug, uniffi::Record)]
pub struct SyncCalendar {
    pub id: String,
    pub account_id: String,
    pub display_name: String,
    /// Hex, as the server gave it. `None` when the server said nothing.
    pub color: Option<String>,
    pub enabled: bool,
    pub last_synced_at: Option<String>,
    /// The folder this calendar's events mirror into, once it has one.
    pub folder_id: Option<String>,
    /// How many pages this calendar left behind when it was switched off —
    /// ones the user had edited, so they were kept rather than deleted.
    /// Switching it back on reclaims them and the calendar's values win, which
    /// is worth confirming first. Zero means there is nothing to ask about.
    pub detached_pages: i64,
}

/// An account and its calendars — the shape the settings screen reads.
#[derive(Debug, uniffi::Record)]
pub struct SyncAccountWithCalendars {
    pub account: SyncAccount,
    pub calendars: Vec<SyncCalendar>,
}

/// How one calendar's sync went.
#[derive(Debug, uniffi::Record)]
pub struct CalendarSyncResult {
    pub calendar_id: String,
    /// `synced`, `offline`, or `reconnectNeeded`.
    ///
    /// A string rather than an enum because it is the data layer's own
    /// vocabulary and the desktop already branches on these exact spellings;
    /// two enums that must agree across a language boundary is the drift this
    /// avoids.
    pub status: String,
    /// True when the calendar was re-read from scratch rather than from its
    /// cursor.
    pub full_resync: bool,
}

impl From<pikos_db::SyncAccount> for SyncAccount {
    fn from(a: pikos_db::SyncAccount) -> Self {
        SyncAccount {
            id: a.id,
            provider: a.provider,
            display_name: a.display_name,
            auth_kind: a.auth_kind,
            created_at: a.created_at,
            reconnect_needed: a.reconnect_needed,
        }
    }
}

impl From<pikos_db::SyncCalendar> for SyncCalendar {
    fn from(c: pikos_db::SyncCalendar) -> Self {
        SyncCalendar {
            id: c.id,
            account_id: c.account_id,
            display_name: c.display_name,
            color: c.color,
            enabled: c.enabled,
            last_synced_at: c.last_synced_at,
            folder_id: c.folder_id,
            detached_pages: c.detached_pages,
        }
    }
}

impl From<pikos_db::AccountWithCalendars> for SyncAccountWithCalendars {
    fn from(a: pikos_db::AccountWithCalendars) -> Self {
        SyncAccountWithCalendars {
            account: a.account.into(),
            calendars: a.calendars.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<pikos_calendar_sync::CalendarSyncResult> for CalendarSyncResult {
    fn from(r: pikos_calendar_sync::CalendarSyncResult) -> Self {
        CalendarSyncResult {
            calendar_id: r.calendar_id,
            status: r.status,
            full_resync: r.full_resync,
        }
    }
}
/// How often a page repeats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum RepeatFreq {
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

/// A repeat in the shape an editor can offer: a frequency, how many of them
/// between runs, which days, and when it stops.
///
/// Deliberately narrower than an RRULE, and as wide as the desktop's presets:
/// this is the set of rules a picker can round-trip without losing anything. A
/// rule carrying `BYSETPOS`, `BYMONTHDAY`, `BYWEEKNO` or a fifth weekday cannot
/// be described here, and [`PageRepeat::Fixed`] is what says so instead of
/// quietly flattening it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Repeat {
    pub freq: RepeatFreq,
    /// 1 is every day/week/month/year, 2 is every other, and so on.
    pub interval: u32,
    /// Weekdays for a weekly repeat: 0 is Monday through 6 is Sunday, matching
    /// what the rule layer stores. Empty for daily and yearly, and for a weekly
    /// repeat that names no day, which means "the day it started on". A monthly
    /// repeat names exactly one here when it has a `month_week`, and none otherwise.
    ///
    /// `u32` rather than the `u8` the rule layer uses, because UniFFI maps a
    /// `Vec<u8>` to Swift's `Data`. These are weekday numbers, not bytes, and a
    /// caller should not have to build a byte buffer to say "Tuesday".
    pub weekdays: Vec<u32>,
    /// Which of the month's weekdays a monthly repeat falls on: 1 to 4 for the
    /// first through fourth, -1 for the last. `None` for a monthly repeat on the
    /// start's date, and for every other frequency.
    pub month_week: Option<i32>,
    pub ends: RepeatEnds,
    /// True when the rule says which days in a way these fields can't: a day of the month, a
    /// month, a position spelled with BYSETPOS, weekdays they can't name, or a week start.
    /// `weekdays` and `month_week` are then empty, and a write with this set keeps the stored
    /// rule's own terms for those while the frequency stays the same, as the desktop's editor does
    /// on an interval or end change. A new frequency, or a rule being created, ignores it.
    #[uniffi(default = false)]
    pub keeps_pattern: bool,
}

/// When a repeat stops.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum RepeatEnds {
    Never,
    /// The last day an occurrence can fall on, as `YYYY-MM-DD`.
    OnDay {
        day: String,
    },
    /// After this many occurrences, the first included.
    AfterCount {
        count: u32,
    },
}

/// A repeat in words, each starting with a capital, as a control shows it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RepeatLabel {
    /// "Weekdays", "Tue, Thu", "Weekly until Jun 28": the desktop chip's words.
    pub short: String,
    /// "Every week on Tuesday, Thursday", for where there's room and for VoiceOver, which can't see
    /// the date beside a short "Weekly".
    pub full: String,
}

/// What a page's repeat is, and whether this editor may change it.
#[derive(Debug, uniffi::Enum)]
pub enum PageRepeat {
    /// The page does not repeat.
    Never,
    /// It repeats, and the rule fits [`Repeat`] exactly.
    Editable { repeat: Repeat, label: String },
    /// It repeats in a way the picker cannot represent.
    ///
    /// Shown, never edited. Offering an editor here is not a cosmetic bug: the
    /// user nudges the interval, the rule is rebuilt through a shape that
    /// cannot hold the terms it had, and the rule that was theirs is gone with
    /// nothing logged. `rrule_edit_would_degrade` is the guard, and a rule a
    /// calendar owns lands here too — that one is upstream's to change.
    Fixed { label: String },
}

#[derive(Debug, uniffi::Enum)]
pub enum ListScope {
    Inbox,
    Folder { id: String },
}

/// The orders a folder or the Inbox can be read in, as the desktop offers them.
#[derive(Debug, uniffi::Enum)]
pub enum ListSort {
    Manual,
    Date,
    Title,
    Priority,
}

#[derive(Debug, uniffi::Record)]
pub struct PageWindow {
    pub pages: Vec<PageSummary>,
    /// Where the next window starts, or None at the end of the list.
    pub next: Option<String>,
    /// Every open page in the list, on the first window only.
    pub total: Option<i64>,
}

#[derive(Debug, uniffi::Record)]
pub struct TodayWindow {
    /// Open pages from before today, oldest first, a window at a time.
    pub earlier: PageWindow,
    /// Today's timed pages whose time has passed, soonest first.
    pub slipped_today: Vec<PageSummary>,
    /// Today's pages still to come, with all-day ones at now.
    pub today: Vec<PageSummary>,
}

/// Where a search index last caught up to: a change number, and the counter's epoch it belongs to.
#[derive(Debug, Clone, uniffi::Record)]
pub struct IndexMark {
    pub seq: i64,
    pub epoch: String,
}

#[derive(Debug, uniffi::Record)]
pub struct IndexChanges {
    /// Open pages to add or update.
    pub pages: Vec<PageSummary>,
    /// Pages to take out: finished or trashed since the mark.
    pub removed: Vec<String>,
    /// `pages` is every open page, so whatever the index held before is void.
    pub everything: bool,
    /// What to pass as `since` next time.
    pub mark: IndexMark,
}

#[derive(Debug, uniffi::Record)]
pub struct ViewCounts {
    pub today: i64,
    pub upcoming: i64,
    pub inbox: i64,
    /// Open pages by folder id, for folders that have held one.
    pub folders: std::collections::HashMap<String, i64>,
}

/// Today's list, already split into the two sections it is drawn as.
///
/// Split here rather than in the shell because the rule is not a rendering
/// choice: an all-day item stays in "today" until midnight while a timed one
/// slips the moment it passes, and a shell reimplementing that is a second
/// definition of overdue that drifts from this one.
#[derive(Debug, uniffi::Record)]
pub struct TodaySections {
    /// Already slipped, soonest first. Drawn above, because it is the part
    /// worth acting on.
    pub overdue: Vec<PageSummary>,
    /// Due today and not yet passed.
    pub today: Vec<PageSummary>,
}

/// One day of the Upcoming view.
#[derive(Debug, uniffi::Record)]
pub struct UpcomingDay {
    /// `YYYY-MM-DD`. Deliberately not a label: "Today" / "Tomorrow" / "Thu, 27
    /// Aug" is locale work, and the platform does it better than a second
    /// implementation here would.
    pub date: String,
    pub pages: Vec<PageSummary>,
}

/// One page of done and skipped pages, plus how many the scope holds.
#[derive(Debug, uniffi::Record)]
pub struct CompletedPages {
    pub pages: Vec<PageSummary>,
    /// Done and skipped together, which is what paging runs to.
    pub total: u32,
    /// The done ones alone, which is the count to show.
    pub done: u32,
}

/// What happened to a finished focus session.
#[derive(Debug, uniffi::Enum)]
pub enum FocusOutcome {
    /// Written, and worth telling the user about.
    Recorded { duration_s: i64, label: String },
    /// Under the floor, so nothing was written.
    ///
    /// Not an error: tapping play and moving on is not focus time. It carries a
    /// sentence because a silent discard reads exactly like a silent success.
    TooShort { label: String },
}

/// One colour a folder can be.
#[derive(Debug, uniffi::Record)]
pub struct PaletteColor {
    /// Shown to a person, and read aloud by VoiceOver — a swatch with no name
    /// is a colour nobody who cannot see it can pick.
    pub label: String,
    /// Stored on the folder, `#RRGGBB`.
    pub value: String,
}

/// What clearing the overdue backlog did, and what it would take to undo.
#[derive(Debug, uniffi::Record)]
pub struct OverdueMoveResult {
    /// One sentence for the user, written once and shared with the desktop —
    /// this is the only place they are told that something stayed behind.
    pub label: String,
    /// Every page that can be put back, with the date it came from. Hand this
    /// straight back to `undo_overdue_move`. A series that keeps a moved date
    /// as its own, as one that came from a calendar does, is not in it.
    pub moved: Vec<MovedPage>,
    /// Left where they were because a calendar owns the schedule.
    pub synced_kept: u32,
}

/// One page's move, in the terms the undo needs.
#[derive(Debug, uniffi::Record)]
pub struct MovedPage {
    pub page_id: String,
    pub previous_start: String,
    pub previous_end: Option<String>,
    /// Set on a repeating page, whose date is its series' and is never written back.
    pub series: Option<CaughtUpSeries>,
}

/// How a repeating page came along to today, for the undo.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CaughtUpSeries {
    /// The missed dates taken out of the series.
    pub skipped_dates: Vec<String>,
    /// The copy the overdue date became, as it was made, when the series had no date today.
    pub copy: Option<Page>,
}

/// Narrows a page listing. Every field is optional; an all-default filter lists
/// everything not deleted.
#[derive(Debug, Default, uniffi::Record)]
pub struct PageQuery {
    #[uniffi(default = None)]
    pub folder: Option<FolderScope>,
    /// `"not_started"` or `"done"`.
    #[uniffi(default = None)]
    pub status: Option<String>,
    #[uniffi(default = None)]
    pub tags: Option<Vec<String>>,
    /// Substring match on the title. For full-text search across page bodies,
    /// use [`Workspace::search`] instead — this does not touch the FTS index.
    #[uniffi(default = None)]
    pub title_contains: Option<String>,
    /// Inclusive lower bound on `scheduled_start`.
    #[uniffi(default = None)]
    pub scheduled_after: Option<String>,
    /// Inclusive upper bound on `scheduled_start`.
    #[uniffi(default = None)]
    pub scheduled_before: Option<String>,
    /// When true, only pages that have a schedule at all.
    #[uniffi(default = None)]
    pub has_schedule: Option<bool>,
    /// When true, leave out finished pages.
    ///
    /// What a page list means by "the pages in this folder": desktop's every
    /// view filters on `isOpen`, and the finished ones appear in their own
    /// section fed by [`Workspace::list_completed`], ordered by when they were
    /// completed rather than by where the user filed them.
    #[uniffi(default = None)]
    pub open_only: Option<bool>,
}

impl From<PageQuery> for DbPageFilter {
    fn from(q: PageQuery) -> Self {
        DbPageFilter {
            // The data layer's tri-state: absent for any, JSON null for the inbox, a string for
            // a folder.
            folder_id: match q.folder {
                None | Some(FolderScope::Any) => None,
                Some(FolderScope::Inbox) => Some(serde_json::Value::Null),
                Some(FolderScope::Folder { id }) => Some(serde_json::Value::String(id)),
            },
            status: q.status,
            priority: None,
            tags: q.tags,
            query: q.title_contains,
            scheduled_after: q.scheduled_after,
            scheduled_before: q.scheduled_before,
            has_schedule: q.has_schedule,
            open_only: q.open_only,
        }
    }
}

/// Fields to set when creating a page. Anything omitted takes the column
/// default; `content_schema_version` is stamped by the writer and is not
/// settable, so a client cannot claim a document shape it did not produce.
#[derive(Debug, uniffi::Record)]
pub struct NewPage {
    pub title: String,
    #[uniffi(default = None)]
    pub subtitle: Option<String>,
    #[uniffi(default = None)]
    pub folder_id: Option<String>,
    /// Tiptap JSON. Defaults to an empty document.
    #[uniffi(default = None)]
    pub content: Option<String>,
    #[uniffi(default = None)]
    pub tags: Option<Vec<String>>,
    #[uniffi(default = None)]
    pub scheduled_start: Option<String>,
    #[uniffi(default = None)]
    pub scheduled_end: Option<String>,
}

/// Where a page should be filed. Distinct from [`FolderScope`], which narrows a
/// listing; this one assigns.
#[derive(Debug, uniffi::Enum)]
pub enum FolderAssignment {
    /// Remove the page from any folder, leaving it in the inbox.
    Inbox,
    Folder {
        id: String,
    },
}

/// A partial update. `None` means "leave alone", which is why this cannot use
/// the same type as [`NewPage`] — there, `None` means "use the default".
#[derive(Debug, Default, uniffi::Record)]
pub struct PageEdit {
    #[uniffi(default = None)]
    pub title: Option<String>,
    /// An empty string clears it; the column has no other way to say "none".
    #[uniffi(default = None)]
    pub subtitle: Option<String>,
    /// Tiptap JSON. Setting this re-stamps `content_schema_version`.
    #[uniffi(default = None)]
    pub content: Option<String>,
    /// The body `content` was typed over: an edit made elsewhere since is merged, not overwritten.
    #[uniffi(default = None)]
    pub base_content: Option<String>,
    #[uniffi(default = None)]
    pub status: Option<String>,
    #[uniffi(default = None)]
    pub priority: Option<i64>,
    #[uniffi(default = None)]
    pub tags: Option<Vec<String>>,
    /// Absent leaves the page where it is; see [`FolderAssignment`].
    #[uniffi(default = None)]
    pub folder: Option<FolderAssignment>,
}

#[derive(Debug, uniffi::Record)]
pub struct SearchHit {
    pub page_id: String,
    pub title: String,
    /// The matching text with surrounding context.
    pub excerpt: String,
    /// Which column matched: `"title"`, `"subtitle"`, `"content"` or `"both"`.
    /// Decides the second line, as on the desktop: the subtitle for a subtitle
    /// match, the excerpt for a body match, the page's facts otherwise.
    pub match_source: String,
    pub status: String,
    pub subtitle: Option<String>,
    pub scheduled_start: Option<String>,
    pub scheduled_end: Option<String>,
    pub folder_id: Option<String>,
    pub priority: i64,
    pub tags: Vec<String>,
    /// The start of the body, for a title match with nothing else to show.
    pub content_preview: String,
    pub is_recurring: bool,
    pub schedule_locked: bool,
}

#[derive(Debug, uniffi::Record)]
pub struct PageReminder {
    pub id: String,
    /// Minutes before the start, or a sentinel: `-1` never, `-2` the day before at 09:00.
    pub minutes_before: i64,
}

/// One search, with what it left out.
#[derive(Debug, uniffi::Record)]
pub struct SearchResults {
    pub hits: Vec<SearchHit>,
    /// Completed pages that matched, counted whether or not `hits` carries them,
    /// so the UI can offer to show them.
    pub completed_count: u32,
    /// True when more pages may match than were looked through, or than `hits` carries.
    pub only_closest: bool,
    /// True when the query itself says `is:done`, so completed pages are in
    /// `hits` whatever `include_completed` was.
    pub asked_for_completed: bool,
    /// The words the index matched on, split as FTS5 splits them, for
    /// highlighting. Operators are not among them.
    pub terms: Vec<String>,
    /// The same words as they were typed, for finding them again in the page a hit opens.
    pub searched_text: String,
}

impl From<pikos_db::SearchResult> for SearchHit {
    fn from(r: pikos_db::SearchResult) -> Self {
        SearchHit {
            page_id: r.id,
            title: r.title,
            excerpt: r.excerpt,
            match_source: r.match_source,
            status: r.status,
            subtitle: r.subtitle,
            scheduled_start: r.scheduled_date,
            scheduled_end: r.scheduled_end,
            folder_id: r.folder_id,
            priority: i64::from(r.priority),
            tags: r.tags,
            content_preview: r.content_preview,
            is_recurring: r.is_recurring,
            schedule_locked: r.schedule_locked,
        }
    }
}

/// One page from one parsed line, with what was written beside it.
fn quick_add_page(
    input: pikos_core::nlp::quick_add::ParsedInput,
    folder_id: Option<String>,
    subtitle: Option<String>,
    content: Option<String>,
) -> DatedPage {
    let priority = quick_add_priority(&input.priority).unwrap_or_default();
    let content = content.or_else(|| input.content.as_deref().map(pikos_db::build_tiptap_doc));
    let mut new = dated_page(NewPage {
        title: input.title,
        subtitle,
        folder_id,
        content,
        tags: Some(input.tags),
        scheduled_start: input.scheduled_start,
        scheduled_end: input.scheduled_end,
    });
    new.page.priority = priority;
    // The parser has resolved these against the schedule's shape, as the desktop does.
    new.reminders = input.reminder_minutes.unwrap_or_default();

    new
}

fn dated_page(page: NewPage) -> DatedPage {
    let end = page.scheduled_end;

    DatedPage {
        page: DbNewPage {
            id: None,
            folder_id: page.folder_id,
            title: page.title,
            subtitle: page.subtitle.filter(|s| !s.trim().is_empty()),
            content: page.content.unwrap_or_else(|| EMPTY_DOCUMENT.to_string()),
            status: "not_started".to_string(),
            priority: 0,
            tags: page.tags.unwrap_or_default(),
            scheduled_start: None,
            scheduled_end: None,
            completed_at: None,
            parent_id: None,
            last_opened_at: None,
            created_at: None,
            updated_at: None,
            import_path: None,
        },
        date: page.scheduled_start.map(|start| PageDate { start, end }),
        reminders: Vec::new(),
    }
}

/// The stored priority for what a quick-add line said, or `None` when it said
/// nothing. `0` is "no priority", and is what a new page already has, so
/// "cleared" and "unmentioned" differ only for an *existing* page — a
/// distinction this call never has to make, but one the parser preserves so the
/// edit path can.
fn quick_add_priority(
    priority: &Option<Option<pikos_core::nlp::quick_add::Priority>>,
) -> Option<i64> {
    use pikos_core::nlp::quick_add::Priority as P;
    let named = priority.as_ref()?;
    Some(match named {
        Some(P::Urgent) => 1,
        Some(P::High) => 2,
        Some(P::Medium) => 3,
        Some(P::Low) => 4,
        // `!0` is an explicit clear, already the default on a new page.
        None => 0,
    })
}
/// A read-write handle on a Pikos workspace.
///
/// Exactly one of these should exist per process. SQLite in WAL mode tolerates
/// concurrent readers alongside a single writer, and the app process is that
/// writer; extensions get a [`ReadOnlyWorkspace`].
#[derive(Debug, uniffi::Object)]
pub struct Workspace {
    pub(crate) pool: sqlx::SqlitePool,
    reads: crate::tally::ReadTally,
    keychain: pikos_calendar_sync::Keychain,
}

impl Workspace {
    async fn open_with(
        path: &str,
        keychain: pikos_calendar_sync::Keychain,
    ) -> Result<Arc<Self>, WorkspaceError> {
        let pool = pikos_db::open_pool(path)
            .await
            .map_err(WorkspaceError::opening)?;
        Ok(Arc::new(Workspace {
            pool,
            reads: Default::default(),
            keychain,
        }))
    }

    /// The folder holding the database, where the phone keeps its images and snapshots beside it.
    fn folder(&self) -> std::path::PathBuf {
        self.pool
            .connect_options()
            .get_filename()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default()
    }

    /// Rewrite the database without its free pages, then empty the log. A reader
    /// holding the log open, like the widget mid-refresh, stops the log emptying,
    /// and that is returned rather than passed over: the deleted text would still
    /// be on the device.
    async fn rebuild_file(&self) -> Result<(), WorkspaceError> {
        sqlx::query("VACUUM")
            .execute(&self.pool)
            .await
            .map_err(AppError::from)?;

        let (busy,): (i64,) = sqlx::query_as("PRAGMA wal_checkpoint(TRUNCATE)")
            .fetch_one(&self.pool)
            .await
            .map_err(AppError::from)?;
        let is_log_held = busy != 0;
        if is_log_held {
            return Err(AppError::Io(std::io::Error::other(
                "emptying the database log after deleting everything: another reader holds it open",
            ))
            .into());
        }

        Ok(())
    }

    /// The app's own open, with a keychain a test can read back and hand to the next launch.
    #[cfg(test)]
    pub(crate) async fn open_with_keychain(
        path: &str,
        keychain: pikos_calendar_sync::Keychain,
    ) -> Result<Arc<Self>, WorkspaceError> {
        Self::open_with(path, keychain).await
    }
}

#[uniffi::export(async_runtime = "tokio")]
impl Workspace {
    /// Open (or create) the workspace at `path`, applying any pending
    /// migrations.
    ///
    /// Migrations run here, which is why this is the app's job and not a
    /// widget's: a widget waking to refresh a timeline must never be the
    /// process that migrates the database.
    #[uniffi::constructor]
    pub async fn open(path: String) -> Result<Arc<Self>, WorkspaceError> {
        Self::open_with(&path, pikos_calendar_sync::Keychain::system()).await
    }

    /// Open the existing workspace at `path` for a widget's tick, through
    /// [`pikos_db::open_pool_current`]: a missing file, or one this build would migrate, is
    /// refused rather than changed.
    #[uniffi::constructor]
    pub async fn open_current(path: String) -> Result<Arc<Self>, WorkspaceError> {
        Ok(Arc::new(Workspace {
            pool: open_current_pool(&path).await?,
            reads: Default::default(),
            keychain: pikos_calendar_sync::Keychain::system(),
        }))
    }

    /// The editor schema this build writes. A page whose
    /// `content_schema_version` exceeds this must not be saved over.
    pub fn content_schema_version(&self) -> i64 {
        pikos_db::CONTENT_SCHEMA_VERSION
    }

    pub async fn list_pages(&self, query: PageQuery) -> Result<Vec<PageSummary>, WorkspaceError> {
        let pages = pikos_db::list_pages_impl(&self.pool, Some(query.into())).await?;
        let pages: Vec<PageSummary> = pages.into_iter().map(Into::into).collect();
        Ok(self.reads.noted(pages, Vec::len))
    }

    /// Hand-arrange a folder, or the Inbox when `folder_id` is `None`, in the order given.
    ///
    /// An id from anywhere else is passed over rather than moved in. Arranging never claims a
    /// synced page, as the desktop's reorder does not.
    pub async fn reorder_pages(
        &self,
        folder_id: Option<String>,
        ordered_ids: Vec<String>,
    ) -> Result<(), WorkspaceError> {
        pikos_db::reorder_pages_impl(&self.pool, folder_id.as_deref(), &ordered_ids).await?;
        Ok(())
    }

    /// Pages scheduled for today, plus anything overdue.
    pub async fn list_today(&self) -> Result<Vec<PageSummary>, WorkspaceError> {
        let pages = pikos_db::list_pages_today_impl(&self.pool).await?;
        Ok(pages.into_iter().map(Into::into).collect())
    }

    /// Today, split into overdue and due-today.
    ///
    /// The same rows [`Workspace::list_today`] returns, grouped and ordered.
    /// Both exist because they answer different questions: a widget wants a
    /// flat list of what is due, and the app wants the sections.
    pub async fn list_today_sections(&self) -> Result<TodaySections, WorkspaceError> {
        let pages: Vec<PageSummary> = pikos_db::list_pages_today_impl(&self.pool)
            .await?
            .into_iter()
            .map(Into::into)
            .collect();
        let (today, now) = pikos_db::now_local_parts();
        let groups = pikos_core::views::group_today(pages, &today, &now, |page| {
            page.scheduled_start.as_deref()
        });
        Ok(TodaySections {
            overdue: groups.overdue,
            today: groups.today,
        })
    }

    /// The week ahead, grouped by day.
    ///
    /// The window is today through today+6 and it deliberately overlaps Today:
    /// a view of what is coming that starts tomorrow leaves the reader
    /// wondering where today went. What it does *not* carry is the overdue
    /// backlog — that is Today's job, and an Upcoming list that repeated it
    /// would be the same list twice.
    ///
    /// Only days holding something get an entry. An empty day is a header that
    /// says nothing the next populated one does not.
    pub async fn list_upcoming(&self) -> Result<Vec<UpcomingDay>, WorkspaceError> {
        let (today, now) = pikos_db::now_local_parts();
        let Some(end) = pikos_core::views::upcoming_window_end(&today) else {
            return Err(WorkspaceError::InvalidInput {
                message: format!("today is not a date: {today}"),
            });
        };
        let pages: Vec<PageSummary> = pikos_db::list_pages_impl(
            &self.pool,
            Some(pikos_db::PageFilter {
                scheduled_after: Some(today.clone()),
                // The last day plus a time at its end: the column holds `YYYY-MM-DD` for all-day
                // and `YYYY-MM-DDTHH:MM:SS` for timed, compared lexicographically, so a bare
                // date bound would drop every timed row on the last day
                // (`"2026-09-19T14:00:00" > "2026-09-19"`).
                scheduled_before: Some(format!("{end}T23:59:59")),
                open_only: Some(true),
                ..Default::default()
            }),
        )
        .await?
        .into_iter()
        .map(Into::into)
        .collect();

        let days: Vec<UpcomingDay> =
            pikos_core::views::group_upcoming(pages, &now, |page| page.scheduled_start.as_deref())
                .into_iter()
                .map(|day| UpcomingDay {
                    date: day.date,
                    pages: day.pages,
                })
                .collect();
        Ok(self
            .reads
            .noted(days, |days| days.iter().map(|day| day.pages.len()).sum()))
    }

    /// The next window of the Inbox's or a folder's open pages, in the order `sort` puts them.
    ///
    /// `after` is the `next` of the window before, or None for the top. The cursor is the last
    /// row's place in the order, so the next window starts after it however the list has changed.
    pub async fn list_window(
        &self,
        scope: ListScope,
        sort: ListSort,
        after: Option<String>,
        limit: u32,
    ) -> Result<PageWindow, WorkspaceError> {
        let window = list_window_of(&self.pool, scope, sort, after, limit).await?;
        Ok(self.reads.noted(window, |w| w.pages.len()))
    }

    /// Today a window at a time: what slipped from earlier days, oldest first, read like a list,
    /// and today's own pages whole, split by the same rule [`Workspace::list_today_sections`] uses.
    /// Today's come with the first window only.
    pub async fn list_today_window(
        &self,
        after: Option<String>,
        limit: u32,
    ) -> Result<TodayWindow, WorkspaceError> {
        let (today, now) = pikos_db::now_local_parts();
        let day = chrono::Local::now().date_naive();
        let key = pikos_db::views::ViewKey {
            scope: pikos_db::views::ViewScope::Everywhere,
            sort: pikos_db::views::ViewSort::Date,
            zone: pikos_db::device_zone().name().to_string(),
            dates: Some(pikos_db::views::DateBounds {
                from: None,
                until: day,
            }),
        };
        let first = after.is_none();
        let earlier = window_of(&self.pool, &key, after, limit).await?;
        if !first {
            let window = TodayWindow {
                earlier,
                slipped_today: Vec::new(),
                today: Vec::new(),
            };
            return Ok(self.reads.noted(window, |w| w.earlier.pages.len()));
        }
        let todays: Vec<PageSummary> = pikos_db::list_pages_impl(
            &self.pool,
            Some(pikos_db::PageFilter {
                scheduled_after: Some(today.clone()),
                scheduled_before: Some(format!("{today}T23:59:59")),
                open_only: Some(true),
                ..Default::default()
            }),
        )
        .await?
        .into_iter()
        .map(Into::into)
        .collect();
        let groups = pikos_core::views::group_today(todays, &today, &now, |page| {
            page.scheduled_start.as_deref()
        });
        let window = TodayWindow {
            earlier,
            slipped_today: groups.overdue,
            today: groups.today,
        };
        Ok(self.reads.noted(window, |w| {
            w.earlier.pages.len() + w.slipped_today.len() + w.today.len()
        }))
    }

    /// Move `ids`, in that order, to land after `after` and before `before` in their folder's
    /// manual order, rewriting no other page. None for `after` is the top, for `before` the
    /// bottom. A neighbour that has moved since is a conflict, and the caller re-reads.
    pub async fn move_pages(
        &self,
        ids: Vec<String>,
        after: Option<String>,
        before: Option<String>,
    ) -> Result<(), WorkspaceError> {
        pikos_db::moves::move_pages(
            &self.pool,
            &ids,
            &pikos_db::moves::Placement { after, before },
        )
        .await?;
        Ok(())
    }

    /// What a search index kept outside the workspace has to change to catch up from `since`.
    ///
    /// Every open page when `since` is None or from another epoch of the change counter, which is
    /// when it may have moved backwards; otherwise only the pages written after it, with those
    /// finished or trashed since as ids to remove.
    pub async fn index_changes(
        &self,
        since: Option<IndexMark>,
    ) -> Result<IndexChanges, WorkspaceError> {
        let state = pikos_db::changes::change_state(&self.pool).await?;
        let mark = IndexMark {
            seq: state.seq,
            epoch: state.epoch.clone(),
        };
        match since {
            Some(since) if since.epoch == state.epoch && since.seq <= state.seq => {
                let (written, trashed) =
                    pikos_db::reads::pages_changed_since(&self.pool, since.seq).await?;
                let (open, finished): (Vec<_>, Vec<_>) = written
                    .into_iter()
                    .partition(|page| page.status == "not_started");
                Ok(IndexChanges {
                    pages: open.into_iter().map(Into::into).collect(),
                    removed: trashed
                        .into_iter()
                        .chain(finished.into_iter().map(|p| p.id))
                        .collect(),
                    everything: false,
                    mark,
                })
            }
            _ => {
                let open = pikos_db::list_pages_impl(
                    &self.pool,
                    Some(pikos_db::PageFilter {
                        open_only: Some(true),
                        ..Default::default()
                    }),
                )
                .await?;
                Ok(IndexChanges {
                    pages: open.into_iter().map(Into::into).collect(),
                    removed: Vec::new(),
                    everything: true,
                    mark,
                })
            }
        }
    }

    /// Open pages per view, as the desktop's sidebar counts them, without reading a page.
    pub async fn view_counts(&self) -> Result<ViewCounts, WorkspaceError> {
        let today = chrono::Local::now().date_naive();
        let counts =
            pikos_db::reads::count_views(&self.pool, pikos_db::device_zone().name(), today).await?;
        let counts = ViewCounts {
            today: counts.today,
            upcoming: counts.upcoming,
            inbox: counts.inbox,
            folders: counts.folders.into_iter().collect(),
        };
        Ok(self.reads.noted(counts, |_| 0))
    }

    /// Finished pages for one view, newest first.
    ///
    /// Paginated because a folder accumulates completed pages without limit and
    /// a list that loads all of them is a list that gets slower every week. The
    /// open pages above it have no such bound in practice and are not paginated;
    /// this is the one that grows forever.
    ///
    /// Separate from `list_pages` rather than a status filter on it because the
    /// ordering differs and matters: finished pages read newest-first, by when
    /// they were completed, where open ones follow the order the user arranged
    /// them in.
    pub async fn list_completed(
        &self,
        scope: CompletedScope,
        limit: u32,
        offset: u32,
    ) -> Result<CompletedPages, WorkspaceError> {
        let (folder_id, completed_since) = match scope {
            // `today_local()`, as `list_today` uses, so the two halves of the screen agree on the
            // day.
            CompletedScope::Today => (None, Some(pikos_db::today_local())),
            CompletedScope::Inbox => (Some(serde_json::Value::Null), None),
            CompletedScope::Folder { id } => (Some(serde_json::Value::String(id)), None),
        };
        let response = pikos_db::list_completed_pages_impl(
            &self.pool,
            pikos_db::CompletedPagesFilter {
                folder_id,
                completed_since,
                limit: i64::from(limit),
                offset: i64::from(offset),
            },
        )
        .await?;
        let completed = CompletedPages {
            pages: response.pages.into_iter().map(Into::into).collect(),
            // COUNT(*) is signed but never negative; saturating rather than casting keeps an
            // oversized count from wrapping to near zero and claiming nothing more to load.
            total: u32::try_from(response.total).unwrap_or(u32::MAX),
            done: u32::try_from(response.done).unwrap_or(u32::MAX),
        };
        Ok(self.reads.noted(completed, |c| c.pages.len()))
    }

    pub async fn get_page(&self, id: String) -> Result<Page, WorkspaceError> {
        // Not a failure: a widget or deep link can hold an id deleted since.
        match pikos_db::get_page(&self.pool, &id).await? {
            Some(page) => Ok(self.reads.noted(page.into(), |_| 1)),
            None => Err(WorkspaceError::NotFound {
                entity: "page".into(),
                id,
            }),
        }
    }

    /// Create a page.
    ///
    /// A `scheduled_start` becomes a real schedule row, not just a value on the
    /// page. `pages.scheduled_start` is a *denormalised* copy of the page's
    /// earliest `page_schedules` row, recomputed from that table whenever a
    /// schedule changes — so a date written straight onto the page looks right
    /// until the first reschedule, then silently vanishes. Writing the row is
    /// what makes the date real.
    pub async fn create_page(&self, page: NewPage) -> Result<Page, WorkspaceError> {
        let mut created = self.create_pages(vec![page]).await?;
        Ok(created.swap_remove(0))
    }

    /// Create several pages, or none of them if one can't be written.
    pub async fn create_pages(&self, pages: Vec<NewPage>) -> Result<Vec<Page>, WorkspaceError> {
        let new = pages.into_iter().map(dated_page).collect();
        let created = pikos_db::create_dated_pages_impl(&self.pool, new).await?;

        Ok(created.into_iter().map(Page::from).collect())
    }

    /// Give a page a date, or another one.
    ///
    /// Pages can carry several schedules; the earliest still ahead is the one
    /// the page shows. Adding a date does not replace the ones already there.
    pub async fn schedule_page(
        &self,
        page_id: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
    ) -> Result<(), WorkspaceError> {
        pikos_db::create_page_schedule_impl(
            &self.pool,
            pikos_db::NewPageSchedule {
                page_id,
                scheduled_start,
                scheduled_end,
                timezone: None,
                rule_id: None,
                original_date: None,
            },
        )
        .await?;
        Ok(())
    }

    /// Make a page recurring.
    ///
    /// `scheduled_start` is snapped onto the first date the rule actually
    /// permits, so a M/W/F rule anchored to a Sunday starts on the Monday
    /// rather than showing a first run on a day the series excludes. Snapping
    /// is idempotent, so an already-valid anchor is left alone.
    ///
    /// The page's own date is then set from the snapped anchor. A recurring
    /// page owns that field directly — the occurrences after the first are
    /// expanded at display time and have no rows to derive it from.
    pub async fn set_recurrence(
        &self,
        page_id: String,
        rrule: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
        timezone: String,
    ) -> Result<(), WorkspaceError> {
        let (anchor, scheduled_end) = pikos_recurrence::snap_schedule_to_rule(
            &rrule,
            &scheduled_start,
            scheduled_end.as_deref(),
        );

        pikos_db::create_recurrence_rule_impl(
            &self.pool,
            pikos_db::NewRecurrenceRule {
                page_id: page_id.clone(),
                rrule,
                rrule_exdates: Vec::new(),
                scheduled_start: anchor.clone(),
                scheduled_end: scheduled_end.clone(),
                timezone,
            },
        )
        .await?;

        pikos_db::update_page_impl(
            &self.pool,
            page_id,
            DbPageUpdate {
                scheduled_start: Some(serde_json::Value::String(anchor)),
                scheduled_end: Some(match scheduled_end {
                    Some(end) => serde_json::Value::String(end),
                    None => serde_json::Value::Null,
                }),
                ..Default::default()
            },
        )
        .await?;
        Ok(())
    }

    /// Tick or untick a page, whatever kind it is.
    ///
    /// The single safe entry point for a checkbox, and the reason it exists is
    /// that the unsafe one is indistinguishable at the call site. Setting
    /// `status` on a recurring head ends the series; completing an occurrence
    /// of it clones the head and advances it. A caller that has to know which
    /// kind of page it holds before it can tick a box will eventually hold one
    /// it has not checked — and the failure is silent and destroys data.
    ///
    /// The first version of this lived in Swift and read `is_recurring` from
    /// the cached page list, defaulting to false when the page was not in it.
    /// That is safe for the list screen and a trap for everything else: a
    /// widget action or an App Intent completing a page it never listed would
    /// take the corrupting path. Deciding here removes the trap rather than
    /// documenting it.
    ///
    /// Unticking a done or skipped date of a series gives the date back to the series, which
    /// removes that date's own page. Flipping its status would leave the series counting the
    /// date as closed.
    pub async fn set_page_status(&self, page_id: String, done: bool) -> Result<(), WorkspaceError> {
        let page = pikos_db::get_page(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "page".into(),
                id: page_id.clone(),
            })?;

        if page.is_recurring {
            if done {
                self.complete_recurring_occurrence(page_id, None).await?;
                return Ok(());
            }
            // With nothing completed, the head itself is what is ticked.
            if self
                .uncomplete_latest_recurring_occurrence(page_id.clone())
                .await?
            {
                return Ok(());
            }
        }

        if done {
            return close_page(&self.pool, page_id, Closed::Done).await;
        }

        if let Some((series_id, date)) = closed_date_of(&self.pool, &page).await? {
            return self.uncomplete_recurring_occurrence(series_id, date).await;
        }

        pikos_db::update_page_impl(
            &self.pool,
            page_id,
            pikos_db::PageUpdate {
                status: Some("not_started".to_string()),
                completed_at: Some(serde_json::Value::Null),
                ..Default::default()
            },
        )
        .await?;
        Ok(())
    }

    /// Let a page go without doing it. It stays, marked skipped, under Completed and on its day.
    ///
    /// A repeating page skips its next-due date and returns it, which is what
    /// `uncomplete_recurring_occurrence` takes to undo the skip. Any other page returns nothing and
    /// is brought back by `set_page_status`.
    pub async fn skip_page(&self, page_id: String) -> Result<Option<String>, WorkspaceError> {
        let page = pikos_db::get_page(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "page".into(),
                id: page_id.clone(),
            })?;

        if page.is_recurring {
            let closed = close_occurrence(&self.pool, page_id, None, Closed::Skipped).await?;
            return Ok(date_closed_by(&closed));
        }

        close_page(&self.pool, page_id, Closed::Skipped).await?;
        Ok(None)
    }

    /// Skip one date of a repeating page, and return it for the undo, as `skip_page` does.
    ///
    /// The date keeps a page of its own, unlike `delete_occurrences`, which leaves nothing. A
    /// series made in Pikos can skip any of its dates, not only the oldest open one.
    pub async fn skip_recurring_occurrence(
        &self,
        page_id: String,
        occurrence: Occurrence,
    ) -> Result<Option<String>, WorkspaceError> {
        let closed =
            close_occurrence(&self.pool, page_id, Some(occurrence), Closed::Skipped).await?;
        Ok(date_closed_by(&closed))
    }

    /// Skip every open occurrence before today, bounded as `complete_occurrences_to_today` is.
    /// Returns the dates skipped, oldest first.
    pub async fn skip_occurrences_to_today(
        &self,
        page_id: String,
        max_steps: u32,
    ) -> Result<Vec<String>, WorkspaceError> {
        close_occurrences_to_today(&self.pool, page_id, max_steps, Closed::Skipped).await
    }

    /// Complete one occurrence of a recurring page.
    ///
    /// Not the same operation as setting `status` to done, and the difference is
    /// destructive rather than cosmetic. A recurring page is stored as a head
    /// row plus a rule; completing an occurrence clones the head at that date,
    /// marks the clone done, and *advances the head* to the next open
    /// occurrence. Flipping the head's own status instead marks the whole
    /// series finished — `pikos-db` says so directly above
    /// `set_pages_status_impl`: "a plain status flip would corrupt the series".
    ///
    /// Pass an `occurrence` to complete a particular one — the block the user
    /// tapped in the calendar, which for a series with a backlog is usually not
    /// the oldest one open. Omit it and the next-due occurrence is completed,
    /// which is what ticking the page in a list means. A page a calendar owns
    /// has no next-due to fall back on: its own date stays pinned to where the
    /// series began, so it must be told which occurrence, and refuses otherwise.
    pub async fn complete_recurring_occurrence(
        &self,
        page_id: String,
        occurrence: Option<Occurrence>,
    ) -> Result<RecurringCompletion, WorkspaceError> {
        let result = close_occurrence(&self.pool, page_id, occurrence, Closed::Done).await?;
        Ok(RecurringCompletion {
            clone_id: result.clone.id,
            head_status: result.head.status,
            head_scheduled_start: result.head.scheduled_start,
        })
    }

    /// Undo the most recent completed occurrence of a series.
    ///
    /// Returns false when there is nothing to undo — no rule, no completions,
    /// or a schedule a calendar owns — which is the caller's signal to fall back
    /// to a plain status flip. Deciding *which* occurrence here rather than in
    /// the UI keeps the whole `completedOccurrences` map off the wire, and keeps
    /// the choice somewhere it can be tested.
    pub async fn uncomplete_latest_recurring_occurrence(
        &self,
        page_id: String,
    ) -> Result<bool, WorkspaceError> {
        let Some(page) = pikos_db::get_page(&self.pool, &page_id).await? else {
            return Ok(false);
        };
        // `schedule_locked` does the work: a calendar owns that schedule, so walking its head
        // back isn't ours to do. `is_recurring` is belt and braces, since the check below
        // refuses a page with no completions map anyway.
        if !page.is_recurring || page.schedule_locked {
            return Ok(false);
        }
        let Some(completed) = page.completed_occurrences else {
            return Ok(false);
        };
        // Zero-padded ISO dates, so the lexical maximum is the calendar maximum.
        let Some(newest) = completed.keys().max().cloned() else {
            return Ok(false);
        };
        self.uncomplete_recurring_occurrence(page_id, newest)
            .await?;
        Ok(true)
    }

    /// Undo one completed occurrence, and let the head recompute.
    ///
    /// The mirror of the above: it drops the completion record and re-derives
    /// the head, which walks back to the re-opened occurrence.
    pub async fn uncomplete_recurring_occurrence(
        &self,
        page_id: String,
        occurrence_date: String,
    ) -> Result<(), WorkspaceError> {
        pikos_db::uncomplete_recurring_occurrence_impl(
            &self.pool,
            pikos_db::UncompleteRecurringInput {
                page_id,
                occurrence_date,
            },
        )
        .await?;
        Ok(())
    }

    /// Delete one date of a repeating page, leaving the rest of the series.
    ///
    /// Nothing is left behind: no page, no history, nothing under Completed. Skipping a date, which
    /// keeps it, is `skip_recurring_occurrence`. `trash_page` on the head takes the whole series.
    ///
    /// `occurrence_date` is the rule's own date, a `CalendarEntry`'s `original_date`, not the day
    /// the block was drawn on, which differ once an occurrence has been moved.
    ///
    /// Deleting a date twice, or one the rule never produced, does nothing, so a retry after a
    /// dropped response is safe.
    pub async fn delete_occurrence(
        &self,
        page_id: String,
        occurrence_date: String,
    ) -> Result<(), WorkspaceError> {
        pikos_db::skip_occurrence_impl(
            &self.pool,
            pikos_db::SkipOccurrenceInput {
                page_id,
                occurrence_date,
            },
        )
        .await?;
        Ok(())
    }

    /// Move one occurrence of a series to a new time, leaving the rest alone.
    ///
    /// The third thing a calendar needs and the only one that changes the shape
    /// of the series rather than a set membership. What it does depends on where
    /// the series came from, and the difference is in `pikos-db`, not here:
    ///
    ///   - A **native** series has no upstream to reclaim the date, so the
    ///     occurrence leaves the series. It becomes an ordinary page at the new
    ///     time and the original date joins the rule's exclusions, in one
    ///     transaction — before that was three client-issued writes, and a
    ///     failure between them left both the new page *and* the un-excluded
    ///     occurrence on the calendar.
    ///   - A **detached** series keeps the occurrence in-series as an override
    ///     row, because `original_date` is what lets a later re-link overwrite
    ///     that row with the provider's value. A clone would be re-mirrored
    ///     beside it: one occurrence, two blocks, permanently.
    ///   - An **active mirror** is refused. Its times are the calendar's.
    ///
    /// `rule_id` and `original_date` come off the `CalendarEntry` that was
    /// drawn; both are `None` on a real block, which has a row of its own and
    /// moves through `set_page_schedule` instead.
    ///
    /// `timezone` is the caller's own — the zone the new wall clock is written
    /// in, which for a phone is the zone its owner is standing in.
    pub async fn move_occurrence(
        &self,
        rule_id: String,
        original_date: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
        timezone: String,
    ) -> Result<(), WorkspaceError> {
        pikos_db::reschedule_virtual_occurrence_impl(
            &self.pool,
            pikos_db::RescheduleVirtualInput {
                rule_id,
                original_date,
                scheduled_start,
                scheduled_end,
                timezone,
            },
        )
        .await?;
        // The result's merged exclusions are for a caller holding rules in memory. The phone
        // re-reads the visible range after every write, so passing them on would be a second
        // source of truth.
        Ok(())
    }

    /// Move one date of a repeating page, leaving the rest of the series where it is.
    ///
    /// `move_occurrence` keyed by the page, because the date most often moved is the head's
    /// own, whose block is a real row and carries no rule id. Moving the head's date this way
    /// takes it out of the series like any other date, so the head goes on from the series'
    /// next date rather than snapping the whole series to the day picked.
    pub async fn move_page_date(
        &self,
        page_id: String,
        original_date: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
        timezone: String,
    ) -> Result<(), WorkspaceError> {
        let rule = pikos_db::get_recurrence_rule_impl(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "repeat rule of page".to_string(),
                id: page_id.clone(),
            })?;

        self.move_occurrence(
            rule.id,
            original_date,
            scheduled_start,
            scheduled_end,
            timezone,
        )
        .await
    }

    /// Whether moving `original_date` to `scheduled_start` can be answered This and following:
    /// a series made in Pikos, moved from and to a day after its first. The Mac's move prompt
    /// asks the same, so both apps offer the split in the same places.
    pub async fn can_split_page_series(
        &self,
        page_id: String,
        original_date: String,
        scheduled_start: String,
    ) -> Result<bool, WorkspaceError> {
        let Some(page) = pikos_db::get_page(&self.pool, &page_id).await? else {
            return Ok(false);
        };
        let Some(rule) = pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await? else {
            return Ok(false);
        };

        let day_key = |iso: &str| iso.get(..10).unwrap_or(iso).to_string();
        let first_day = day_key(&rule.scheduled_start);
        let is_native = page.sync_state.is_none();
        let is_after_first =
            day_key(&original_date) > first_day && day_key(&scheduled_start) > first_day;

        Ok(is_native && is_after_first)
    }

    /// This and following, keyed by the page as `move_page_date` is: the series ends before
    /// the moved date and a copy of its page repeats on from where that date went.
    pub async fn split_page_series(
        &self,
        page_id: String,
        original_date: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
        timezone: String,
    ) -> Result<(), WorkspaceError> {
        let rule = pikos_db::get_recurrence_rule_impl(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "repeat rule of page".to_string(),
                id: page_id.clone(),
            })?;

        pikos_db::split_series_impl(
            &self.pool,
            pikos_db::SplitSeriesInput {
                rule_id: rule.id,
                original_date,
                scheduled_start,
                scheduled_end,
                timezone,
            },
        )
        .await?;
        Ok(())
    }

    /// The earlier occurrences of a series that are still open, oldest first.
    ///
    /// The question behind the scope prompt: acting on one occurrence of a
    /// series that has fallen behind is ambiguous, and this is what decides
    /// whether to ask. Empty means there is nothing to ask about — the gesture
    /// commits on its own.
    ///
    /// Bounded on both sides. The head is the oldest open occurrence, so it is
    /// where the search starts; today is where it stops, because an occurrence
    /// that has not happened yet is not missed. The gestured date is dropped
    /// from the result — it is the thing being acted on, not part of the
    /// backlog behind it — and so is anything already excluded from the series:
    /// the rule's own exdates, dates already done or skipped, and dates already
    /// deleted.
    ///
    /// Two things only a synced series has. Occurrences before the day the
    /// calendar was connected are provider history rather than work anybody
    /// missed, so `synced_since` floors the result. And a *moved* occurrence is
    /// an override row, not a gap — its original date is already out of the
    /// head's derivation, so it is neither open nor missed.
    pub async fn occurrence_backlog(
        &self,
        page_id: String,
        occurrence_date: String,
    ) -> Result<Vec<String>, WorkspaceError> {
        let (Some(page), Some(rule)) = (
            pikos_db::get_page(&self.pool, &page_id).await?,
            pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await?,
        ) else {
            return Ok(Vec::new());
        };
        let Some(head_start) = page.scheduled_start.as_deref() else {
            return Ok(Vec::new());
        };

        let (today, _) = pikos_db::now_local_parts();
        let excluded = self.dates_out_of_series(&page, &rule).await?;
        let open = pikos_core::open_series_dates(
            &pikos_core::OpenSeries {
                head_start,
                rrule: &rule.rrule,
                rule_start: &rule.scheduled_start,
                excluded: &excluded,
                synced_since: page.synced_since.as_deref(),
            },
            &today,
        )
        .map_err(unreadable_repeat)?;

        Ok(open
            .into_iter()
            .filter(|date| date != &occurrence_date)
            .collect())
    }

    /// Delete several dates. Returns them in the order given, so an undo can put exactly those back.
    pub async fn delete_occurrences(
        &self,
        page_id: String,
        dates: Vec<String>,
    ) -> Result<Vec<String>, WorkspaceError> {
        for date in &dates {
            self.delete_occurrence(page_id.clone(), date.clone())
                .await?;
        }
        Ok(dates)
    }

    /// Put several deleted dates back.
    pub async fn restore_occurrences(
        &self,
        page_id: String,
        dates: Vec<String>,
    ) -> Result<(), WorkspaceError> {
        for date in dates {
            self.restore_occurrence(page_id.clone(), date).await?;
        }
        Ok(())
    }

    /// Complete every open occurrence up to today — the other backlog arm.
    ///
    /// Each day becomes its own done page, by repeating the ordinary single completion until the
    /// head reaches today. `max_steps` is the number of days the caller asked about. Returns how
    /// many were completed, which can be fewer.
    pub async fn complete_occurrences_to_today(
        &self,
        page_id: String,
        max_steps: u32,
    ) -> Result<u32, WorkspaceError> {
        let dates =
            close_occurrences_to_today(&self.pool, page_id, max_steps, Closed::Done).await?;
        Ok(u32::try_from(dates.len()).unwrap_or(u32::MAX))
    }

    /// Put a deleted date back. Does nothing when the date wasn't deleted.
    pub async fn restore_occurrence(
        &self,
        page_id: String,
        occurrence_date: String,
    ) -> Result<(), WorkspaceError> {
        pikos_db::undo_skip_occurrence_impl(
            &self.pool,
            pikos_db::SkipOccurrenceInput {
                page_id,
                occurrence_date,
            },
        )
        .await?;
        Ok(())
    }

    pub async fn update_page(&self, id: String, edit: PageEdit) -> Result<Page, WorkspaceError> {
        let updated = pikos_db::update_page_impl(
            &self.pool,
            id,
            DbPageUpdate {
                title: edit.title,
                subtitle: edit.subtitle.map(|s| {
                    let trimmed = s.trim();
                    if trimmed.is_empty() {
                        serde_json::Value::Null
                    } else {
                        serde_json::Value::String(trimmed.to_string())
                    }
                }),
                content: edit.content,
                base_content: edit.base_content,
                status: edit.status,
                priority: edit.priority,
                tags: edit.tags,
                folder_id: match edit.folder {
                    None => None,
                    Some(FolderAssignment::Inbox) => Some(serde_json::Value::Null),
                    Some(FolderAssignment::Folder { id }) => Some(serde_json::Value::String(id)),
                },
                ..Default::default()
            },
        )
        .await?;
        Ok(updated.into())
    }

    /// Create everything one quick-add line asks for.
    ///
    /// "standup every weekday at 9am #work" is one user action, and this is the
    /// one call that performs it: parse the line, create the page or pages,
    /// give them their dates, and attach a recurrence rule when there is one.
    /// Doing it here rather than in Swift keeps the ordering — a rule's anchor
    /// has to be snapped before it is written — in the same place as the rules
    /// that require it.
    ///
    /// `reference` is "now" as a wall-clock ISO string, so the same line parses
    /// the same way in the app, a widget, and a test. `timezone` is the IANA
    /// name stored on a recurrence rule.
    ///
    /// Returns the created pages: one for a single or recurring line, several
    /// for one that named specific days ("run m/w/f").
    ///
    /// `subtitle` and `content` are what was written beside the line, and every page gets them.
    /// `content` replaces the body the line's `//` gave, so it must already hold that.
    ///
    /// All or nothing for one page or several, so an error means trying again adds nothing twice.
    /// A recurrence rule is a write of its own: when it fails the page is trashed again rather
    /// than left behind as a silent one-off.
    pub async fn create_from_quick_add(
        &self,
        input: String,
        reference: String,
        folder_id: Option<String>,
        timezone: String,
        subtitle: Option<String>,
        content: Option<String>,
    ) -> Result<Vec<Page>, WorkspaceError> {
        let now = pikos_core::dates::parse_local_iso(&reference).ok_or_else(|| {
            WorkspaceError::InvalidInput {
                message: format!("reference is not a wall-clock datetime: {reference}"),
            }
        })?;

        match pikos_core::nlp::quick_add::parse_input(&input, now) {
            QuickAddParse::Single { input } => {
                let page = quick_add_page(input, folder_id, subtitle, content);
                let created = pikos_db::create_dated_pages_impl(&self.pool, vec![page]).await?;
                Ok(created.into_iter().map(Page::from).collect())
            }
            QuickAddParse::Finite { inputs } => {
                let pages = inputs
                    .into_iter()
                    .map(|input| {
                        quick_add_page(input, folder_id.clone(), subtitle.clone(), content.clone())
                    })
                    .collect();
                let created = pikos_db::create_dated_pages_impl(&self.pool, pages).await?;
                Ok(created.into_iter().map(Page::from).collect())
            }
            QuickAddParse::Recurring { input, rrule } => {
                // The rule owns the date: a non-rule schedule row would linger at the anchor and
                // fight it for the head.
                let anchor = input
                    .scheduled_start
                    .clone()
                    .unwrap_or_else(|| pikos_core::dates::format_date_only(&now));
                let scheduled_end = input.scheduled_end.clone();
                let mut head = quick_add_page(input, folder_id, subtitle, content);
                head.date = None;
                let mut created = pikos_db::create_dated_pages_impl(&self.pool, vec![head]).await?;
                let page = created.swap_remove(0);

                if let Err(error) = self
                    .set_recurrence(page.id.clone(), rrule, anchor, scheduled_end, timezone)
                    .await
                {
                    // A page with no rule would pass as an ordinary one-off. Take it back.
                    if let Err(trash_error) = self.trash_page(page.id.clone()).await {
                        log::warn!(
                            "quick add: could not take back page {} after its repeat failed: {trash_error}",
                            page.id
                        );
                    }
                    return Err(error);
                }
                Ok(vec![self.get_page(page.id).await?])
            }
        }
    }

    /// Every repeating page's rule in words, by page id. One read for all of them, so a menu can
    /// say how its page repeats the moment it opens.
    pub async fn repeat_labels(&self) -> Result<HashMap<String, RepeatLabel>, WorkspaceError> {
        let rules = pikos_db::list_recurrence_rules_impl(&self.pool).await?;

        Ok(rules
            .into_iter()
            .map(|rule| (rule.page_id, repeat_label(rule.rrule)))
            .collect())
    }

    /// What a page repeats as, and whether this editor may change it.
    pub async fn page_repeat(&self, page_id: String) -> Result<PageRepeat, WorkspaceError> {
        let Some(rule) = pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await? else {
            return Ok(PageRepeat::Never);
        };

        let locked = pikos_db::get_page(&self.pool, &page_id)
            .await?
            .is_some_and(|page| page.schedule_locked);
        if locked {
            return Ok(PageRepeat::Fixed {
                label: rule_in_words(&rule.rrule),
            });
        }

        Ok(read_repeat(rule.rrule))
    }

    /// Make a page repeat, or change how it already does.
    ///
    /// Creates the rule when there is none and rewrites it when there is, so a
    /// caller does not have to know which — and so the two cannot drift apart,
    /// which is what a second rule row on one page would be.
    ///
    /// The page needs a date first. A repeat is a pattern *from* somewhere, and
    /// the anchor is what every occurrence is derived from; inventing one here
    /// would put the series on a day the user never chose.
    ///
    /// Refused when the existing rule is one this picker cannot represent, and
    /// when a calendar owns it. `page_repeat` reports both as `Fixed` and
    /// applies the identical test, so a UI that asks first never reaches
    /// either — but a stale list row can, which is why they are checked here
    /// rather than trusted to the caller.
    pub async fn set_page_repeat(
        &self,
        page_id: String,
        // `pattern`, not `repeat`, which is a Swift keyword needing back-quotes at every call.
        pattern: Repeat,
    ) -> Result<(), WorkspaceError> {
        let page = pikos_db::get_page(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "page".into(),
                id: page_id.clone(),
            })?;
        let Some(anchor) = page.scheduled_start.clone() else {
            return Err(WorkspaceError::Refused {
                message: "Give the page a date first — a repeat needs somewhere to start."
                    .to_string(),
            });
        };

        match pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await? {
            Some(existing) => {
                let rrule = write_repeat(pattern, Some(existing.rrule))?;
                // The anchor moves with the rule, or the derivation drags the head back on the
                // next recompute.
                let (start, end) = pikos_recurrence::snap_schedule_to_rule(
                    &rrule,
                    &anchor,
                    page.scheduled_end.as_deref(),
                );
                pikos_db::update_recurrence_rule_impl(
                    &self.pool,
                    existing.id,
                    pikos_db::RecurrenceRuleUpdate {
                        rrule: Some(rrule),
                        scheduled_start: Some(start),
                        scheduled_end: Some(match end {
                            Some(value) => serde_json::Value::String(value),
                            None => serde_json::Value::Null,
                        }),
                        ..Default::default()
                    },
                )
                .await?;
            }
            None => {
                self.set_recurrence(
                    page_id,
                    write_repeat(pattern, None)?,
                    anchor,
                    page.scheduled_end.clone(),
                    pikos_db::device_zone().to_string(),
                )
                .await?;
            }
        }
        Ok(())
    }

    /// Stop a page repeating, leaving the page itself where it is.
    ///
    /// Not a delete: the head survives as an ordinary one-off on the date it
    /// was last sitting on, which is what somebody switching "Repeat" to
    /// "Never" means. Refused on a calendar's rule, which is upstream's.
    pub async fn remove_page_repeat(&self, page_id: String) -> Result<(), WorkspaceError> {
        let Some(rule) = pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await? else {
            return Ok(());
        };
        pikos_db::delete_recurrence_rule_impl(&self.pool, &rule.id).await?;
        Ok(())
    }

    /// Give a page a date, replacing whatever one-off date it already had.
    ///
    /// The everyday "move this to Thursday". Distinct from
    /// [`Workspace::schedule_page`], which *adds* a date — a page can carry
    /// several, and the earliest still ahead is the one it shows. Adding when
    /// the user meant moving leaves the old date behind to resurface once the
    /// new one passes, which reads as the app forgetting the edit.
    ///
    /// Shapes must match: both all-day (`YYYY-MM-DD`) or both timed
    /// (`YYYY-MM-DDTHH:MM:SS`). Mixing them is how a multi-day all-day event
    /// ends up with a time on one end only, and the storage format has no way
    /// to represent that.
    ///
    /// **A repeating page moves its series.** Its date belongs to its rule, so the
    /// rule's anchor moves with it, realigned and snapped as the desktop does
    /// ([`pikos_recurrence::resolve_anchor_move`]); a date the rule cannot yield
    /// lands on the nearest one it can.
    ///
    /// Refused on a page a calendar owns, by the data layer: its schedule is
    /// upstream's.
    pub async fn set_page_schedule(
        &self,
        page_id: String,
        scheduled_start: String,
        scheduled_end: Option<String>,
    ) -> Result<Page, WorkspaceError> {
        let page = pikos_db::get_page(&self.pool, &page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "page".into(),
                id: page_id.clone(),
            })?;
        let start = pikos_core::dates::parse_local_iso(&scheduled_start).ok_or_else(|| {
            WorkspaceError::InvalidInput {
                message: format!("not a wall-clock date or datetime: {scheduled_start}"),
            }
        })?;
        let all_day = pikos_core::dates::is_all_day_iso(&scheduled_start);

        if let Some(ref end) = scheduled_end {
            let parsed = pikos_core::dates::parse_local_iso(end).ok_or_else(|| {
                WorkspaceError::InvalidInput {
                    message: format!("not a wall-clock date or datetime: {end}"),
                }
            })?;
            if pikos_core::dates::is_all_day_iso(end) != all_day {
                return Err(WorkspaceError::InvalidInput {
                    message: "the start and end must both be all-day or both carry a time"
                        .to_string(),
                });
            }
            if parsed < start {
                return Err(WorkspaceError::InvalidInput {
                    message: "the end cannot be before the start".to_string(),
                });
            }
        }

        let rule = if page.is_recurring {
            if page.schedule_locked {
                return Err(WorkspaceError::Refused {
                    message: "This series belongs to a calendar. Move it there.".to_string(),
                });
            }
            pikos_db::get_recurrence_rule_impl(&self.pool, &page_id).await?
        } else {
            None
        };
        let (scheduled_start, scheduled_end, moved_rrule) = match &rule {
            Some(rule) => {
                let moved = pikos_recurrence::resolve_anchor_move(
                    &rule.rrule,
                    &scheduled_start,
                    scheduled_end.as_deref(),
                );
                (moved.start, moved.end, moved.rrule)
            }
            None => (scheduled_start, scheduled_end, None),
        };

        pikos_db::replace_page_schedule_impl(
            &self.pool,
            pikos_db::NewPageSchedule {
                page_id: page_id.clone(),
                scheduled_start: scheduled_start.clone(),
                scheduled_end: scheduled_end.clone(),
                timezone: None,
                rule_id: None,
                original_date: None,
            },
        )
        .await?;
        // The rule update recomputes the head, settling a date the snap couldn't see was
        // skipped or completed.
        if let Some(rule) = rule {
            pikos_db::update_recurrence_rule_impl(
                &self.pool,
                rule.id,
                pikos_db::RecurrenceRuleUpdate {
                    rrule: moved_rrule.filter(|moved| *moved != rule.rrule),
                    scheduled_start: Some(scheduled_start),
                    scheduled_end: Some(
                        scheduled_end.map_or(serde_json::Value::Null, serde_json::Value::String),
                    ),
                    ..Default::default()
                },
            )
            .await?;
        }
        self.get_page(page_id).await
    }

    /// Take a page's date away, leaving any recurrence it has intact.
    ///
    /// A page can carry several schedule rows and they are not all the same
    /// kind. The one-off ones are what "clear the date" means; a row with a
    /// `rule_id` is a *materialised occurrence* of a series — a single instance
    /// somebody dragged to another slot — and deleting those would silently
    /// undo those moves, or, on a head, strip the series of the anchor it is
    /// expanded from. So only the rule-less rows go, which is the same line
    /// desktop's `clearSchedule` draws.
    ///
    /// Each row goes through `delete_page_schedule_impl` rather than one bulk
    /// `DELETE`, because that function is where the two things a bare delete
    /// would skip live: the refusal on a calendar-owned row, and the denorm
    /// refresh that stops `pages.scheduled_start` pointing at a row that is no
    /// longer there.
    ///
    /// Returns how many rows were removed, so a caller can tell "cleared" from
    /// "there was nothing to clear" without listing them itself.
    ///
    /// **Not atomic.** Each row is its own transaction. A failure partway
    /// leaves the earlier deletions in place, which is the same shape as the
    /// desktop path and the benign direction to fail in: a page with fewer
    /// dates than it had, never one whose denorm disagrees with its rows.
    pub async fn clear_page_schedule(&self, page_id: String) -> Result<u32, WorkspaceError> {
        let schedules = pikos_db::list_page_schedules_impl(&self.pool, &page_id).await?;
        let mut cleared = 0;
        for schedule in schedules.into_iter().filter(|s| s.rule_id.is_none()) {
            pikos_db::delete_page_schedule_impl(&self.pool, schedule.id).await?;
            cleared += 1;
        }
        Ok(cleared)
    }

    /// Move everything overdue onto today.
    ///
    /// The one-tap answer to a Today view whose Overdue section has grown past
    /// reading. Every page keeps its wall-clock shape — a 9:00–10:00 from last
    /// week is 9:00–10:00 today, a two-day all-day span is still two days —
    /// because what slipped is the day, not the appointment. A repeating page
    /// comes along as `move_series_to_today` takes it.
    ///
    /// A page a calendar owns is left alone and *counted*, never silently
    /// skipped, because that schedule is not ours. The result's `label` says so
    /// in a sentence.
    ///
    /// Which pages are overdue is decided here rather than taken from the
    /// caller. A list on screen is as old as the last refresh, and a bulk write
    /// keyed on a stale list moves pages the user can no longer see.
    ///
    /// Writes run one at a time, and one refusal does not strand the rest: each
    /// goes through the same write a single date edit does, so a page that has
    /// become locked since the plan was made fails alone.
    pub async fn move_overdue_to_today(
        &self,
        timezone: String,
    ) -> Result<OverdueMoveResult, WorkspaceError> {
        let (today, _) = pikos_db::now_local_parts();
        let open = pikos_db::list_pages_impl(
            &self.pool,
            Some(pikos_db::PageFilter {
                open_only: Some(true),
                has_schedule: Some(true),
                ..Default::default()
            }),
        )
        .await?;

        // Today's overdue predicate, so the button acts on the set shown above it.
        let overdue: Vec<&pikos_db::PageSummary> = open
            .iter()
            .filter(|p| {
                p.scheduled_start
                    .as_deref()
                    .is_some_and(|start| pikos_core::views::is_overdue(start, &today))
            })
            .collect();
        let rows: Vec<pikos_core::OverdueRow<'_>> = overdue
            .iter()
            .map(|p| pikos_core::OverdueRow {
                id: &p.id,
                scheduled_start: p.scheduled_start.as_deref(),
                scheduled_end: p.scheduled_end.as_deref(),
                is_recurring: p.is_recurring,
                schedule_locked: p.schedule_locked,
            })
            .collect();

        let plan = pikos_core::plan_move_overdue_to_today(&rows, &today);
        let label = pikos_core::move_overdue_to_today_label(&plan);

        let mut moved = Vec::with_capacity(plan.moves.len());
        for m in &plan.moves {
            // Serial: each write reads the schedule rows back, and concurrent readers are the
            // WAL contention the desktop's bulk toggle serialises away.
            if m.is_recurring {
                match self.catch_up_series(m, &today, &timezone).await {
                    Ok(undo) => moved.extend(undo),
                    Err(error) => log::warn!(
                        "move_overdue_to_today: catching up the series of page {} failed: {error}",
                        m.page_id
                    ),
                }
                continue;
            }

            match self
                .set_page_schedule(m.page_id.clone(), m.start.clone(), m.end.clone())
                .await
            {
                Ok(_) => moved.push(MovedPage {
                    page_id: m.page_id.clone(),
                    previous_start: m.previous_start.clone(),
                    previous_end: m.previous_end.clone(),
                    series: None,
                }),
                // One page unwritable since the plan was made must not strand the rest.
                Err(_) => continue,
            }
        }

        Ok(OverdueMoveResult {
            label,
            moved,
            synced_kept: plan.synced_kept,
        })
    }

    /// Move one overdue repeating page to today, with its series caught up: every date it missed
    /// leaves the series, so today shows it once and it goes on from its next date. A series with
    /// no date today has its overdue one moved there as a copy, written in `timezone`, the phone's
    /// own.
    ///
    /// Returns what `undo_overdue_move` takes to put it back, or nothing when it can't be.
    pub async fn move_series_to_today(
        &self,
        page_id: String,
        timezone: String,
    ) -> Result<Option<MovedPage>, WorkspaceError> {
        let page = self.stored_page(&page_id).await?;

        let (today, _) = pikos_db::now_local_parts();
        let row = pikos_core::OverdueRow {
            id: &page.id,
            scheduled_start: page.scheduled_start.as_deref(),
            scheduled_end: page.scheduled_end.as_deref(),
            is_recurring: page.is_recurring,
            schedule_locked: page.schedule_locked,
        };
        let plan = pikos_core::plan_move_overdue_to_today(&[row], &today);
        let series = plan.moves.iter().find(|m| m.is_recurring).ok_or_else(|| {
            WorkspaceError::InvalidInput {
                message: "only an overdue repeating page can be caught up to today".to_string(),
            }
        })?;

        self.catch_up_series(series, &today, &timezone).await
    }

    /// Put a bulk move back, from the result it returned.
    ///
    /// The reason the move needs no confirmation: it is reversible, cheap and
    /// visible. Returns how many went back, which is not always the length of
    /// what was handed in — a page edited in between is a page whose write
    /// fails, and overwriting that edit would be a worse answer than skipping
    /// it.
    pub async fn undo_overdue_move(&self, moved: Vec<MovedPage>) -> Result<u32, WorkspaceError> {
        let mut restored = 0u32;
        for page in moved {
            if let Some(series) = page.series {
                match self
                    .put_series_back(&page.page_id, &page.previous_start, series)
                    .await
                {
                    Ok(()) => restored += 1,
                    Err(error) => log::warn!(
                        "undo_overdue_move: putting the series of page {} back failed: {error}",
                        page.page_id
                    ),
                }
                continue;
            }

            if self
                .set_page_schedule(page.page_id, page.previous_start, page.previous_end)
                .await
                .is_ok()
            {
                restored += 1;
            }
        }
        Ok(restored)
    }

    /// Every reminder that will fire in the next `horizon_days`, soonest
    /// first, placed on the clock of `timezone` — the zone the phone is in.
    ///
    /// The phone cannot run the desktop's every-minute loop, so it plans
    /// ahead: the answer here becomes one local notification per record, and
    /// the whole set is re-planned whenever the workspace changes. The six
    /// rules deciding what reminds are the desktop's own, composed forward
    /// rather than copied — see `pikos_db::reminder_horizon`.
    ///
    /// `default_minutes` is the lead for a page with no reminder rows, the
    /// same global default the desktop's settings carry; the phone keeps its
    /// own copy of that preference, since delivery is per device.
    pub async fn upcoming_reminders(
        &self,
        timezone: String,
        horizon_days: u32,
        default_minutes: i64,
    ) -> Result<Vec<UpcomingReminder>, WorkspaceError> {
        let zone: chrono_tz::Tz =
            timezone
                .parse()
                .map_err(|_not_a_zone| WorkspaceError::InvalidInput {
                    message: format!("not an IANA time zone: {timezone}"),
                })?;
        let reminders = pikos_db::upcoming_reminders(
            &self.pool,
            chrono::Utc::now(),
            zone,
            chrono::Duration::days(i64::from(horizon_days)),
            default_minutes,
        )
        .await?;
        Ok(reminders.into_iter().map(Into::into).collect())
    }

    /// Add a reminder to a page, as minutes before its scheduled start.
    ///
    /// For the one path that builds a page by hand from a parsed line — the
    /// phone's quick-add sheet when a picked date overrides the parse — so a
    /// lead typed on that line is written rather than dropped. `-2` is the
    /// day-before sentinel an all-day page carries instead of a lead; the
    /// parser hands over whichever the schedule's shape calls for.
    pub async fn add_page_reminder(
        &self,
        page_id: String,
        minutes_before: i64,
    ) -> Result<(), WorkspaceError> {
        pikos_db::create_page_reminder(&self.pool, &page_id, minutes_before).await?;
        Ok(())
    }

    /// A page's own reminder rows, smallest lead first. Empty means the page
    /// takes the default; a single `-1` row means it reminds never.
    pub async fn list_page_reminders(
        &self,
        page_id: String,
    ) -> Result<Vec<PageReminder>, WorkspaceError> {
        let rows = pikos_db::list_page_reminders(&self.pool, &page_id).await?;
        let reminders: Vec<PageReminder> = rows
            .into_iter()
            .map(|r| PageReminder {
                id: r.id,
                minutes_before: r.minutes_before,
            })
            .collect();
        Ok(self.reads.noted(reminders, Vec::len))
    }

    pub async fn delete_page_reminder(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::delete_page_reminder(&self.pool, &id).await?;
        Ok(())
    }

    /// Remove every reminder row from a page, returning it to the default.
    pub async fn clear_page_reminders(&self, page_id: String) -> Result<(), WorkspaceError> {
        pikos_db::delete_page_reminders(&self.pool, &page_id).await?;
        Ok(())
    }

    pub async fn trash_page(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::soft_delete_page_impl(&self.pool, &id).await?;
        Ok(())
    }

    /// What is in the trash, newest first.
    ///
    /// Exists because the phone had no way back. Swipe-to-delete was wired and
    /// nothing listed or restored, which made a mis-swipe unrecoverable on the
    /// one device most likely to produce one.
    pub async fn list_trashed_pages(&self) -> Result<Vec<TrashedPage>, WorkspaceError> {
        let rows = pikos_db::list_trashed_pages_impl(&self.pool).await?;
        let trashed: Vec<TrashedPage> = rows
            .into_iter()
            .map(|t| TrashedPage {
                id: t.id,
                title: t.title,
                folder_name: t.folder_name,
                deleted_at: t.deleted_at,
                is_synced: t.is_synced,
            })
            .collect();
        Ok(self.reads.noted(trashed, Vec::len))
    }

    /// How long the trash keeps a page before purging it.
    ///
    /// Surfaced so the UI can say "deleted pages are removed after 30 days"
    /// with the number the data layer actually uses, rather than a second copy
    /// that drifts.
    pub fn trash_retention_days(&self) -> i64 {
        pikos_db::TRASH_RETENTION_DAYS
    }

    pub async fn restore_page(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::restore_page_impl(&self.pool, &id).await?;
        Ok(())
    }

    /// Destroys one trashed page, the Mac trash's Delete forever. A calendar's page stays in the
    /// trash, as [`pikos_db::delete_page_impl`] decides.
    pub async fn delete_trashed_page(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::delete_page_impl(&self.pool, &id).await?;
        Ok(())
    }

    /// Destroys every trashed page a calendar doesn't hold, returning how many went.
    pub async fn empty_trash(&self) -> Result<i64, WorkspaceError> {
        Ok(pikos_db::purge_trashed_pages_older_than(&self.pool, 0).await?)
    }
    //
    // Manual by construction; see the note above `SyncAccount`.

    /// Every connected account with its calendars, dormant ones included.
    ///
    /// Dormant accounts are listed rather than filtered because a disconnect is
    /// reversible: the row survives so a later reconnect re-links detached
    /// pages by their iCal UID instead of duplicating every event. Hiding them
    /// would make reconnecting look like connecting, which is the outcome that
    /// duplicates a calendar.
    pub async fn sync_status(&self) -> Result<Vec<SyncAccountWithCalendars>, WorkspaceError> {
        let accounts = pikos_db::get_sync_status_impl(&self.pool).await?;
        Ok(accounts.into_iter().map(Into::into).collect())
    }

    /// Connect a CalDAV server, or repair the connection to one already known.
    ///
    /// The password goes to the OS keychain and never to the database.
    /// Discovery runs first, so a wrong URL or password fails before anything
    /// is stored — which is also why this is slow enough to need a spinner.
    ///
    /// An account already known by provider and display name is *reused* rather
    /// than duplicated, whether it is dormant or active. That is what makes
    /// reconnecting safe: a second row would re-sync every event a second time
    /// and leave the first row's mirrors orphaned.
    pub async fn connect_caldav(
        &self,
        base_url: String,
        username: String,
        password: String,
    ) -> Result<SyncAccountWithCalendars, WorkspaceError> {
        let account = pikos_calendar_sync::connect_caldav(
            &self.pool,
            self.keychain.clone(),
            base_url,
            username,
            password,
        )
        .await?;
        Ok(account.into())
    }

    /// Swap the password on a CalDAV account whose credential stopped working.
    ///
    /// Takes the password alone: the base URL and username are already in the
    /// keychain blob, and re-collecting them would let a typo create a *second*
    /// account instead of repairing this one. Nothing is written until the new
    /// password proves itself against the server.
    pub async fn reconnect_caldav(
        &self,
        account_id: String,
        password: String,
    ) -> Result<SyncAccountWithCalendars, WorkspaceError> {
        let account = pikos_calendar_sync::reconnect_caldav(
            &self.pool,
            self.keychain.clone(),
            &account_id,
            password,
        )
        .await?;
        Ok(account.into())
    }

    /// Disconnect an account: release its credential and stop syncing it.
    ///
    /// Dormancy, not deletion. The row and its calendars stay so a later
    /// reconnect re-links the pages this account mirrored rather than creating
    /// a second copy of every one of them.
    pub async fn disconnect_sync_account(&self, account_id: String) -> Result<(), WorkspaceError> {
        pikos_calendar_sync::disconnect_account(&self.pool, self.keychain.clone(), &account_id)
            .await?;
        Ok(())
    }

    /// Turn one calendar's mirroring on or off.
    ///
    /// Switching off is not free and the UI should say so: pages the user
    /// edited are kept and detached, and un-actioned mirrors are deleted.
    /// `SyncCalendar::detached_pages` counts what a re-enable would reclaim —
    /// and a reclaim lets the calendar's values win over the local edits, which
    /// is why it is worth confirming rather than doing quietly.
    pub async fn set_calendar_enabled(
        &self,
        sync_calendar_id: String,
        enabled: bool,
    ) -> Result<SyncCalendar, WorkspaceError> {
        let calendar =
            pikos_db::toggle_sync_calendar_impl(&self.pool, &sync_calendar_id, enabled, None)
                .await?;
        Ok(calendar.into())
    }

    /// Sync one account now, from where each calendar left off.
    ///
    /// The ordinary "pull down to refresh" of calendar sync. Nothing calls this
    /// on a timer on iOS — see the note above `SyncAccount`.
    pub async fn sync_account_now(
        &self,
        account_id: String,
    ) -> Result<Vec<CalendarSyncResult>, WorkspaceError> {
        let results = pikos_calendar_sync::resync_account_auto(
            &self.pool,
            self.keychain.clone(),
            &account_id,
        )
        .await?;
        Ok(results.into_iter().map(Into::into).collect())
    }

    /// Re-read an account's calendars in full, discarding every cursor.
    ///
    /// The repair path for a mirror that has drifted — an upstream change a
    /// cursor advanced past, or a deletion made while nothing was polling.
    /// Deliberately not a teardown: unchanged events are recognised by their
    /// etag, so this leaves pages, folders and timestamps alone. Slower than a
    /// plain sync and worth offering separately rather than instead.
    pub async fn resync_account_fully(
        &self,
        account_id: String,
    ) -> Result<Vec<CalendarSyncResult>, WorkspaceError> {
        let results = pikos_calendar_sync::refresh_account_auto(
            &self.pool,
            self.keychain.clone(),
            &account_id,
        )
        .await?;
        Ok(results.into_iter().map(Into::into).collect())
    }

    /// Full-text search across titles and page bodies.
    ///
    /// Completed pages are left out unless `include_completed` is set or the
    /// query says `is:done`, and are counted either way.
    pub async fn search(
        &self,
        query: String,
        include_completed: bool,
        limit: u32,
    ) -> Result<SearchResults, WorkspaceError> {
        let results = search_in(&self.pool, query, include_completed, limit).await?;
        Ok(self.reads.noted(results, |r| r.hits.len()))
    }

    /// Every read since the workspace opened, for the phone's count check.
    pub fn read_count(&self) -> crate::tally::ReadCount {
        self.reads.count()
    }

    /// Note that a page was opened, which is what orders [`Workspace::recent_pages`].
    ///
    /// Reading is not authoring, so this does not claim a synced page the way
    /// an edit does.
    pub async fn mark_page_opened(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::update_page_impl(
            &self.pool,
            id,
            pikos_db::PageUpdate {
                last_opened_at: Some(serde_json::Value::String(pikos_db::now_iso())),
                ..Default::default()
            },
        )
        .await?;
        Ok(())
    }

    /// The pages opened most recently, newest first, for search to suggest
    /// before anything is typed.
    pub async fn recent_pages(&self, limit: u32) -> Result<Vec<PageSummary>, WorkspaceError> {
        let mut pages: Vec<pikos_db::PageSummary> = pikos_db::list_pages_impl(&self.pool, None)
            .await?
            .into_iter()
            .filter(|p| p.last_opened_at.is_some())
            .collect();
        pages.sort_by(|a, b| b.last_opened_at.cmp(&a.last_opened_at));
        Ok(pages
            .into_iter()
            .take(limit as usize)
            .map(Into::into)
            .collect())
    }

    pub async fn create_folder(
        &self,
        name: String,
        color: Option<String>,
    ) -> Result<Folder, WorkspaceError> {
        let folder = pikos_db::create_folder_impl(
            &self.pool,
            pikos_db::NewFolder {
                name,
                parent_id: None,
                color,
                icon: None,
            },
        )
        .await?;
        Ok(folder_of(folder))
    }

    /// Rename a folder.
    ///
    /// A calendar-owned folder is deliberately not refused here: the data layer
    /// allows its name and colour to be edited and only locks its *placement*,
    /// so refusing would be this layer inventing a rule the desktop does not
    /// have.
    pub async fn rename_folder(&self, id: String, name: String) -> Result<Folder, WorkspaceError> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(WorkspaceError::InvalidInput {
                message: "a folder needs a name".to_string(),
            });
        }
        let folder = pikos_db::update_folder_impl(
            &self.pool,
            id,
            pikos_db::FolderUpdate {
                name: Some(trimmed.to_string()),
                ..Default::default()
            },
        )
        .await?;
        Ok(folder_of(folder))
    }

    /// Record a finished focus session against a page.
    ///
    /// The timing is the caller's: a running session is never persisted, because
    /// a session whose end the app did not see is a guess, and a guess inside a
    /// total is worse than a missing session. What crosses here is the two
    /// wall-clock instants it actually spanned.
    ///
    /// The duration is computed from them rather than taken as a third argument,
    /// so a caller cannot report a length its own timestamps disagree with. A
    /// session under the floor is declined and says so.
    ///
    /// Both strings are local wall clocks, `yyyy-MM-ddTHH:mm:ss`.
    pub async fn record_focus_session(
        &self,
        page_id: String,
        started_at: String,
        ended_at: String,
    ) -> Result<FocusOutcome, WorkspaceError> {
        let (Some(start), Some(end)) = (
            pikos_core::dates::parse_local_iso(&started_at),
            pikos_core::dates::parse_local_iso(&ended_at),
        ) else {
            return Err(WorkspaceError::InvalidInput {
                message: format!(
                    "a focus session needs two local timestamps, got {started_at} and {ended_at}"
                ),
            });
        };

        match pikos_core::finish_session((end - start).num_seconds()) {
            pikos_core::FocusOutcome::TooShort { label } => Ok(FocusOutcome::TooShort { label }),
            pikos_core::FocusOutcome::Recorded { duration_s, label } => {
                // The data layer would report a generic failure, and "the workspace could not be
                // read" is wrong for a page deleted since a widget, deep link or stale list.
                if pikos_db::get_page(&self.pool, &page_id).await?.is_none() {
                    return Err(WorkspaceError::NotFound {
                        entity: "page".into(),
                        id: page_id,
                    });
                }
                pikos_db::create_focus_session(
                    &self.pool,
                    &page_id,
                    &started_at,
                    &ended_at,
                    duration_s,
                )
                .await?;
                Ok(FocusOutcome::Recorded { duration_s, label })
            }
        }
    }

    /// `M:SS`, or `H:MM:SS` past an hour — the ticking label beside a running
    /// session.
    ///
    /// Served rather than formatted per platform because it is the same clock on
    /// both, and because the floor it counts towards is already here: a phone
    /// that rendered the running time its own way and then said something
    /// different from the desktop when the session ended would be two
    /// implementations agreeing by luck.
    pub fn focus_elapsed_label(&self, seconds: i64) -> String {
        pikos_core::elapsed_label(seconds)
    }

    /// The workspace as one CSV.
    ///
    /// Column-for-column what the desktop writes, because it is the same
    /// function: the header names are a contract with the importer, so a phone
    /// export that round-trips anywhere else is a phone export that round-trips
    /// here.
    ///
    /// `include_synced` decides whether calendar events the user never touched
    /// come too. Off by default everywhere: a mirror nobody actioned is the
    /// calendar's copy of its own event, not the user's work, and including it
    /// silently doubles a calendar the person already has.
    pub async fn export_csv(&self, include_synced: bool) -> Result<String, WorkspaceError> {
        Ok(pikos_db::export::build_export_csv(&self.pool, include_synced).await?)
    }

    /// Every scheduled page as one RFC 5545 calendar.
    pub async fn export_ics(&self, include_synced: bool) -> Result<String, WorkspaceError> {
        Ok(pikos_db::export_ics::build_export_ics(&self.pool, include_synced).await?)
    }

    /// The workspace as a tree of Markdown files written into `destination`, with
    /// the images its pages show copied from `assets_dir` into `assets/` beside
    /// them, as the desktop exports. Returns what the export is missing, in words, or nil for a
    /// full one.
    pub async fn export_markdown(
        &self,
        destination: String,
        assets_dir: String,
        include_synced: bool,
    ) -> Result<Option<String>, WorkspaceError> {
        let export = pikos_db::export::write_markdown_export(
            &self.pool,
            Path::new(&destination),
            Path::new(&assets_dir),
            include_synced,
        )
        .await?;

        Ok(export.shortfall.sentence())
    }

    /// One page as Markdown written into `destination`, the file the desktop's "Export as
    /// Markdown" writes. The file is in `destination` itself, or in a folder of its
    /// own there with the page's images beside it.
    pub async fn export_page_markdown(
        &self,
        page_id: String,
        destination: String,
        assets_dir: String,
    ) -> Result<ExportedPage, WorkspaceError> {
        let (file, shortfall) = pikos_db::export::write_page_markdown(
            &self.pool,
            &page_id,
            Path::new(&destination),
            Path::new(&assets_dir),
        )
        .await?;

        Ok(ExportedPage {
            file: file.to_string_lossy().into_owned(),
            shortfall: shortfall.sentence(),
        })
    }

    /// Copy the whole database to `destination`.
    ///
    /// A byte copy of the file would not do: SQLite in WAL mode is three files
    /// and possibly a writer mid-commit, so a copy taken that way can be missing
    /// its most recent writes or refuse to open. This takes a read lock and
    /// writes one defragmented file.
    ///
    /// Everything is in it — the trash, and the sync bookkeeping. Credentials
    /// are not: those live in the keychain and never reach the database.
    pub async fn backup_database(&self, destination: String) -> Result<(), WorkspaceError> {
        Ok(pikos_db::export::backup_to(&self.pool, &destination).await?)
    }

    /// Put the database at `backup` back as this workspace, through the Mac's restore: what is
    /// there is snapshotted first, and with device sync started every restored row goes out as a
    /// new write and what the backup lacks is deleted on every device.
    ///
    /// This handle is closed when it returns, whether the restore worked or not, since every row
    /// under it may have changed: open the workspace again before anything else.
    pub async fn restore_backup(&self, backup: String) -> Result<(), WorkspaceError> {
        let workspace_path = self
            .pool
            .connect_options()
            .get_filename()
            .to_string_lossy()
            .to_string();
        pikos_db::close_pool(&self.pool).await;

        put_back(&workspace_path, &backup).await
    }

    /// Note what a new workspace's first-run pages are, right after seeding them, so turning on
    /// device sync can tell a workspace nobody has used from one with work in it.
    pub async fn record_first_run_seed(&self) -> Result<(), WorkspaceError> {
        pikos_db::replica::record_seed(&self.pool).await?;
        Ok(())
    }

    /// Delete everything in the workspace.
    ///
    /// Every page, folder, schedule, repeat and calendar link, with no trash to
    /// recover from afterwards — this is the button for handing the phone on,
    /// not for tidying up. The caller is expected to have asked twice; nothing
    /// here confirms.
    ///
    /// Calendar accounts are disconnected first so their credentials leave the
    /// keychain, where the database cannot reach them. That is best-effort on
    /// purpose: a server that will not answer must not be able to stop somebody
    /// wiping their own device, so a failure there is logged past rather than
    /// returned. The local rows go either way.
    ///
    /// Deleting the rows is not enough for a phone being handed on, so this also
    /// empties `assets/` and removes `backups/` beside the database, and rebuilds
    /// the file so the deleted text is not left in its free pages or its log. The
    /// handle stays open, so the app and the widget carry on without a relaunch.
    pub async fn delete_all_data(&self) -> Result<(), WorkspaceError> {
        if let Err(error) =
            pikos_calendar_sync::disconnect_all_accounts(&self.pool, self.keychain.clone()).await
        {
            log::warn!("delete_all_data: could not disconnect the sync accounts: {error}");
        }
        pikos_db::export::reset_workspace(&self.pool).await?;

        let folder = self.folder();
        empty_folder(&folder.join("assets"))?;
        remove_folder(&folder.join("backups"))?;
        self.rebuild_file().await
    }

    /// The colours a folder can be.
    ///
    /// Served rather than declared in Swift, because the palette is a design
    /// decision with one home and three consumers already. A fourth copy is one
    /// more place for a colour to be added and not arrive, and the symptom is a
    /// folder coloured on the phone in a shade the desktop's picker cannot show
    /// or change.
    ///
    /// Two rows of eight, in order: the saturated eight are what a person picks
    /// for their own folders, and the pastel eight are where a synced calendar
    /// is mapped, so an imported calendar reads as ambient beside work somebody
    /// chose to colour. A picker that reorders them loses that.
    pub fn palette_colors(&self) -> Vec<PaletteColor> {
        pikos_core::PALETTE_COLORS
            .iter()
            .map(|c| PaletteColor {
                label: c.label.to_string(),
                value: c.value.to_string(),
            })
            .collect()
    }

    /// Set a folder's colour, or clear it.
    ///
    /// Offered on a calendar's folder as well as a regular one, and that is the
    /// deliberate exception to everything else being locked: the name, the
    /// placement and the existence of such a folder belong to the calendar, but
    /// what colour it is in *this* app does not.
    ///
    /// The write goes through `update_folder_impl` rather than straight at the
    /// column, because for a synced folder it has a second half: the pick
    /// latches `sync_calendar.color_user_set`, and re-discovery then stops
    /// pulling the provider's colour back over it. Writing the folder row alone
    /// would hold until the next sync and then silently revert.
    pub async fn set_folder_color(
        &self,
        id: String,
        color: Option<String>,
    ) -> Result<Folder, WorkspaceError> {
        let folder = pikos_db::update_folder_impl(
            &self.pool,
            id,
            pikos_db::FolderUpdate {
                // Tri-state: absent leaves the column, null clears it, a string sets it.
                // Collapsing the last two would make "no colour" unreachable.
                color: Some(match color {
                    Some(value) => serde_json::Value::String(value),
                    None => serde_json::Value::Null,
                }),
                ..Default::default()
            },
        )
        .await?;
        Ok(folder_of(folder))
    }

    /// Put folders in the order given, which is the order both apps list them in.
    pub async fn reorder_folders(&self, ordered_ids: Vec<String>) -> Result<(), WorkspaceError> {
        pikos_db::reorder_folders_impl(&self.pool, &ordered_ids).await?;
        Ok(())
    }

    /// Move a folder to the trash, taking its pages with it.
    ///
    /// Soft, and cascading: the folder and every page filed in it are marked
    /// deleted in one transaction, so the sidebar cannot lose the folder while
    /// its pages stay visible. Recoverable through `restore_folder`, which is
    /// why the UI can offer this without a second confirmation beyond naming
    /// what goes with it.
    ///
    /// Refused for a folder a calendar owns — that one is not the user's to
    /// delete, and the message says so.
    pub async fn trash_folder(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::soft_delete_folder_impl(&self.pool, id).await?;
        Ok(())
    }

    /// Bring a trashed folder and its pages back.
    pub async fn restore_folder(&self, id: String) -> Result<(), WorkspaceError> {
        pikos_db::restore_folder_impl(&self.pool, id).await?;
        Ok(())
    }

    pub async fn list_folders(&self) -> Result<Vec<Folder>, WorkspaceError> {
        let folders = pikos_db::list_folders_impl(&self.pool).await?;
        let folders: Vec<Folder> = folders.into_iter().map(folder_of).collect();
        Ok(self.reads.noted(folders, Vec::len))
    }

    /// Everything to draw for a visible range, in one call.
    ///
    /// `start` and `end` are `YYYY-MM-DD`; `end` is inclusive, being the last
    /// day shown. One day for a phone, seven for a week grid — the same call
    /// either way.
    ///
    /// Three sources go in and one list comes out:
    ///
    /// 1. Pages whose schedule *overlaps* the range, not merely starts in it,
    ///    so a multi-day event that began earlier still appears.
    /// 2. Every recurrence rule, and the head page of each — the head is
    ///    usually outside the range, since the point of a series is that it
    ///    was anchored once and runs on. Omitting these was the mistake worth
    ///    guarding against: expansion needs the head, and without it a weekly
    ///    standup silently shows nothing at all.
    /// 3. Materialised override rows in the range, whose dates are folded into
    ///    each rule's exclusions so an overridden occurrence is drawn once,
    ///    from its row, rather than twice.
    pub async fn calendar_range(
        &self,
        start: String,
        end: String,
    ) -> Result<Vec<CalendarEntry>, WorkspaceError> {
        calendar_range_impl(&self.pool, &start, &end).await
    }

    /// A read-only handle onto the same workspace, for passing to code that
    /// must not write.
    pub fn read_only(&self) -> Arc<ReadOnlyWorkspace> {
        Arc::new(ReadOnlyWorkspace {
            pool: self.pool.clone(),
        })
    }
}

/// A rule in words, for a chip and for VoiceOver.
#[uniffi::export]
pub fn repeat_label(rrule: String) -> RepeatLabel {
    let words = rule_in_words(&rrule);
    let mut letters = words.chars();
    let full: String = letters
        .next()
        .into_iter()
        .flat_map(char::to_uppercase)
        .chain(letters)
        .collect();

    let is_readable = pikos_recurrence::parse_rrule(&rrule).is_some();
    let short = if is_readable {
        pikos_recurrence::rrule_to_short_label(&rrule)
    } else {
        full.clone()
    };

    RepeatLabel { short, full }
}

/// What a rule repeats as, and whether the editor may change it.
#[uniffi::export]
pub fn read_repeat(rrule: String) -> PageRepeat {
    let label = rule_in_words(&rrule);
    match editable_options(&rrule).and_then(repeat_from) {
        Some(repeat) => PageRepeat::Editable { repeat, label },
        None => PageRepeat::Fixed { label },
    }
}

/// The rule an editor's choice makes. `replacing` is the rule it was made from, whose own pattern
/// [`Repeat::keeps_pattern`] carries over, and which is refused when it's one the editor can't hold.
#[uniffi::export]
pub fn write_repeat(pattern: Repeat, replacing: Option<String>) -> Result<String, WorkspaceError> {
    if pattern.interval == 0 {
        return Err(WorkspaceError::InvalidInput {
            message: "a repeat has to happen at least every 1".to_string(),
        });
    }
    if pattern.weekdays.iter().any(|day| *day > 6) {
        return Err(WorkspaceError::InvalidInput {
            message: "weekdays are 0 (Monday) through 6 (Sunday)".to_string(),
        });
    }
    if let Some(week) = pattern.month_week {
        if pattern.freq != RepeatFreq::Monthly
            || pattern.weekdays.len() != 1
            || !MONTH_WEEKS.contains(&week)
        {
            return Err(WorkspaceError::InvalidInput {
                message:
                    "a week of the month is 1 to 4 or -1, on a monthly repeat naming one weekday"
                        .to_string(),
            });
        }
    }
    let (count, until) = match &pattern.ends {
        RepeatEnds::Never => (None, None),
        RepeatEnds::AfterCount { count: 0 } => {
            return Err(WorkspaceError::InvalidInput {
                message: "a repeat that ends has to happen at least once".to_string(),
            });
        }
        RepeatEnds::AfterCount { count } => (Some(*count), None),
        RepeatEnds::OnDay { day } => {
            if chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_err() {
                return Err(WorkspaceError::InvalidInput {
                    message: format!("an end day is YYYY-MM-DD, not {day:?}"),
                });
            }
            (None, Some(day.clone()))
        }
    };

    let mut options = pikos_recurrence::RecurrenceOptions {
        freq: Some(match pattern.freq {
            RepeatFreq::Daily => pikos_recurrence::Freq::Daily,
            RepeatFreq::Weekly => pikos_recurrence::Freq::Weekly,
            RepeatFreq::Monthly => pikos_recurrence::Freq::Monthly,
            RepeatFreq::Yearly => pikos_recurrence::Freq::Yearly,
        }),
        interval: pattern.interval,
        byweekday: match (pattern.freq, pattern.month_week) {
            // The engine rejects bare weekdays on a monthly or yearly rule, so they are dropped
            // and a weekly-to-monthly switch can't produce a rule that fails to enumerate.
            (RepeatFreq::Weekly, _) if !pattern.weekdays.is_empty() => {
                Some(pattern.weekdays.iter().map(|d| *d as u8).collect())
            }
            (RepeatFreq::Monthly, Some(_)) => {
                Some(pattern.weekdays.iter().map(|d| *d as u8).collect())
            }
            _ => None,
        },
        byweekday_ordinals: match (pattern.freq, pattern.month_week) {
            (RepeatFreq::Monthly, Some(week)) => Some(vec![Some(week)]),
            _ => None,
        },
        count,
        until,
        ..Default::default()
    };

    if let Some(replaced) = replacing {
        // The read's test, so a stale row can't edit what the sheet showed as locked.
        let stored =
            editable_options(&replaced).filter(|stored| repeat_from(stored.clone()).is_some());
        let Some(stored) = stored else {
            return Err(WorkspaceError::Refused {
                message:
                    "This repeat is more detailed than Pikos can edit here. Change it on the desktop."
                        .to_string(),
            });
        };
        if pattern.keeps_pattern && stored.freq == options.freq {
            options.byweekday = stored.byweekday;
            options.byweekday_ordinals = stored.byweekday_ordinals;
            options.bysetpos = stored.bysetpos;
            options.bymonthday = stored.bymonthday;
            options.bymonth = stored.bymonth;
            options.wkst = stored.wkst;
        }
    }

    Ok(pikos_recurrence::build_rrule(&options))
}

/// A repeat and the first date it falls on, before any page has it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PlacedRepeat {
    pub rrule: String,
    pub scheduled_start: String,
    pub scheduled_end: Option<String>,
}

/// Where a schedule lands once it repeats by `rrule`: its own day, or the first one after it the
/// rule allows.
#[uniffi::export]
pub fn place_on_repeat(
    rrule: String,
    scheduled_start: String,
    scheduled_end: Option<String>,
) -> PlacedRepeat {
    let (scheduled_start, scheduled_end) =
        pikos_recurrence::snap_schedule_to_rule(&rrule, &scheduled_start, scheduled_end.as_deref());
    PlacedRepeat {
        rrule,
        scheduled_start,
        scheduled_end,
    }
}

/// A repeat moved to start on another day, by the rule a stored series moves by
/// ([`Workspace::set_page_schedule`]): a weekly repeat on one day follows to the new one.
#[uniffi::export]
pub fn move_repeat(
    rrule: String,
    scheduled_start: String,
    scheduled_end: Option<String>,
) -> PlacedRepeat {
    let moved =
        pikos_recurrence::resolve_anchor_move(&rrule, &scheduled_start, scheduled_end.as_deref());
    PlacedRepeat {
        rrule: moved.rrule.unwrap_or(rrule),
        scheduled_start: moved.start,
        scheduled_end: moved.end,
    }
}

/// Remove everything inside `folder` and keep the folder, since the phone's image handler
/// refuses to serve from one that is missing. A folder that was never made is already empty.
fn empty_folder(folder: &Path) -> Result<(), AppError> {
    let entries = match std::fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(AppError::io_at("reading", folder, error)),
    };

    for entry in entries {
        let path = entry
            .map_err(|error| AppError::io_at("reading", folder, error))?
            .path();
        let removed = if path.is_dir() {
            std::fs::remove_dir_all(&path)
        } else {
            std::fs::remove_file(&path)
        };
        removed.map_err(|error| AppError::io_at("deleting", &path, error))?;
    }

    Ok(())
}

fn remove_folder(folder: &Path) -> Result<(), AppError> {
    match std::fs::remove_dir_all(folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(AppError::io_at("deleting", folder, error))
        }
        _ => Ok(()),
    }
}

/// A rule's terms, or `None` when rewriting it through them would lose one.
fn editable_options(rrule: &str) -> Option<pikos_recurrence::RecurrenceOptions> {
    let would_degrade = pikos_recurrence::rrule_edit_would_degrade(rrule);
    if would_degrade {
        return None;
    }

    pikos_recurrence::parse_rrule(rrule)
}

/// Labels any rule, including ones the picker can't hold, so a reader who can't change a repeat is
/// still told what it is.
fn rule_in_words(rrule: &str) -> String {
    pikos_recurrence::rrule_to_label(rrule).unwrap_or_else(|| "Repeats".to_string())
}

/// The empty Tiptap document, matching what the editor produces for a new page.
/// FTS5 needs something to prefix-match on; below this a plain query is too
/// broad to run. The desktop palette holds the same floor.
const MIN_FTS_QUERY_CHARS: usize = 2;

async fn list_window_of(
    pool: &sqlx::SqlitePool,
    scope: ListScope,
    sort: ListSort,
    after: Option<String>,
    limit: u32,
) -> Result<PageWindow, WorkspaceError> {
    let key = pikos_db::views::ViewKey {
        scope: match scope {
            ListScope::Inbox => pikos_db::views::ViewScope::Inbox,
            ListScope::Folder { id } => pikos_db::views::ViewScope::Folder(id),
        },
        sort: match sort {
            ListSort::Manual => pikos_db::views::ViewSort::Manual,
            ListSort::Date => pikos_db::views::ViewSort::Date,
            ListSort::Title => pikos_db::views::ViewSort::Title,
            ListSort::Priority => pikos_db::views::ViewSort::Priority,
        },
        zone: pikos_db::device_zone().name().to_string(),
        dates: None,
    };

    window_of(pool, &key, after, limit).await
}

async fn window_of(
    pool: &sqlx::SqlitePool,
    key: &pikos_db::views::ViewKey,
    after: Option<String>,
    limit: u32,
) -> Result<PageWindow, WorkspaceError> {
    let after = after
        .map(|text| serde_json::from_str(&text))
        .transpose()
        .map_err(|_not_a_cursor| WorkspaceError::InvalidInput {
            message: "not a cursor this list gave out".to_string(),
        })?;
    let window = pikos_db::views::list_view(pool, key, after.as_ref(), limit as usize).await?;
    Ok(PageWindow {
        pages: window.rows.into_iter().map(Into::into).collect(),
        next: window
            .next
            .map(|cursor| serde_json::to_string(&cursor).unwrap_or_default()),
        total: window.total,
    })
}

async fn search_in(
    pool: &sqlx::SqlitePool,
    query: String,
    include_completed: bool,
    limit: u32,
) -> Result<SearchResults, WorkspaceError> {
    // A plain query is full-text search. One carrying an operator (`tag:`, `folder:`, `is:`,
    // `priority:`, `due:`) becomes a structured query with full-text search on the leftover
    // words, which FTS5 can't express since the operators are questions about columns.
    let (_, now) = pikos_db::now_local_parts();
    let parsed = pikos_core::parse_search_query(&query, now);
    let asked_for_completed = matches!(
        parsed.status,
        Some(pikos_core::SearchStatus::Done | pikos_core::SearchStatus::Skipped)
    );
    let indexed_text = if parsed.has_operators {
        parsed.text.as_str()
    } else {
        query.as_str()
    };
    let terms = pikos_db::fts_tokens(indexed_text);
    let searched_text = indexed_text.trim().to_owned();
    let (results, completed_count, is_cut) = if parsed.has_operators {
        let (rows, is_cut) = filtered_search(pool, &parsed).await?;
        let completed = rows.iter().filter(|r| r.status != "not_started").count();
        let shows_done = include_completed || asked_for_completed;
        let rows = rows
            .into_iter()
            .filter(|r| shows_done || r.status == "not_started")
            .collect();
        (rows, completed, is_cut)
    } else if query.trim().chars().count() < MIN_FTS_QUERY_CHARS {
        (Vec::new(), 0, false)
    } else {
        let response = pikos_db::search_pages_impl(pool, query, Some(include_completed)).await?;
        let completed = usize::try_from(response.completed_count).unwrap_or(0);
        let is_cut = response.results.len() >= pikos_db::SEARCH_RESULT_LIMIT;
        (response.results, completed, is_cut)
    };
    // The data layer returns its own capped set, so the cap is applied here. A larger limit
    // won't get more results; that fix belongs in `search_pages_impl`.
    let only_closest = is_cut || results.len() > limit as usize;
    Ok(SearchResults {
        only_closest,
        hits: results
            .into_iter()
            .take(limit as usize)
            .map(Into::into)
            .collect(),
        completed_count: u32::try_from(completed_count).unwrap_or(u32::MAX),
        asked_for_completed,
        terms,
        searched_text,
    })
}

const EMPTY_DOCUMENT: &str = r#"{"type":"doc","content":[{"type":"paragraph"}]}"#;

/// A read-only handle, for widget and intent extensions.
///
/// The restriction is structural rather than advisory: this type simply has no
/// write methods, so an extension holding one cannot write however carelessly
/// it is used. That matters because SQLite in WAL mode permits exactly one
/// writer, and a widget refresh racing the app for it would block the app —
/// the visible symptom being a keystroke that does not appear.
#[derive(Debug, uniffi::Object)]
pub struct ReadOnlyWorkspace {
    pool: sqlx::SqlitePool,
}

#[uniffi::export(async_runtime = "tokio")]
impl ReadOnlyWorkspace {
    /// Open an existing workspace read-only.
    ///
    /// Fails if the file does not exist rather than creating one, since a widget
    /// that silently creates an empty database looks to the user like their notes
    /// have vanished. One this build would migrate is [`WorkspaceError::Refused`],
    /// through [`pikos_db::open_pool_current`].
    #[uniffi::constructor]
    pub async fn open_existing(path: String) -> Result<Arc<Self>, WorkspaceError> {
        if !std::path::Path::new(&path).exists() {
            return Err(WorkspaceError::Open {
                message: "There’s no workspace on this device yet. Open Pikos to start one."
                    .to_string(),
                cause: "no workspace file".to_string(),
                detail: format!("no workspace at {path}"),
            });
        }

        Ok(Arc::new(ReadOnlyWorkspace {
            pool: open_current_pool(&path).await?,
        }))
    }

    /// The app's search, for Siri finding a page by name.
    pub async fn search(
        &self,
        query: String,
        include_completed: bool,
        limit: u32,
    ) -> Result<SearchResults, WorkspaceError> {
        search_in(&self.pool, query, include_completed, limit).await
    }

    pub async fn list_pages(&self, query: PageQuery) -> Result<Vec<PageSummary>, WorkspaceError> {
        let pages = pikos_db::list_pages_impl(&self.pool, Some(query.into())).await?;
        Ok(pages.into_iter().map(Into::into).collect())
    }

    /// The app's own read of the Inbox or a folder, see [`Workspace::list_window`].
    pub async fn list_window(
        &self,
        scope: ListScope,
        sort: ListSort,
        after: Option<String>,
        limit: u32,
    ) -> Result<PageWindow, WorkspaceError> {
        list_window_of(&self.pool, scope, sort, after, limit).await
    }

    pub async fn list_today(&self) -> Result<Vec<PageSummary>, WorkspaceError> {
        let pages = pikos_db::list_pages_today_impl(&self.pool).await?;
        Ok(pages.into_iter().map(Into::into).collect())
    }

    pub async fn get_page(&self, id: String) -> Result<Page, WorkspaceError> {
        match pikos_db::get_page(&self.pool, &id).await? {
            Some(page) => Ok(page.into()),
            None => Err(WorkspaceError::NotFound {
                entity: "page".into(),
                id,
            }),
        }
    }

    /// The calendar's range query, read-only — see [`Workspace::calendar_range`].
    ///
    /// Present here because a calendar is exactly the kind of thing an
    /// extension shows, and a widget reaching for it must not be able to open
    /// a writable handle to get it.
    pub async fn calendar_range(
        &self,
        start: String,
        end: String,
    ) -> Result<Vec<CalendarEntry>, WorkspaceError> {
        calendar_range_impl(&self.pool, &start, &end).await
    }

    /// The folder list, for pickers outside the app.
    ///
    /// A read like any other here. It exists so a Shortcuts folder parameter
    /// does not have to open a writable handle to populate itself — the one
    /// case where a *query*, rather than an intent run, needed the database.
    pub async fn list_folders(&self) -> Result<Vec<Folder>, WorkspaceError> {
        let folders = pikos_db::list_folders_impl(&self.pool).await?;
        Ok(folders.into_iter().map(folder_of).collect())
    }
}

async fn open_current_pool(path: &str) -> Result<sqlx::SqlitePool, WorkspaceError> {
    pikos_db::open_pool_current(path)
        .await
        .map_err(|error| match error {
            AppError::Conflict(_) => WorkspaceError::from(error),
            other => WorkspaceError::opening(other),
        })
}

/// Shared by both handles. A free function rather than a trait: it needs the
/// pool and nothing else, and two one-line forwarding methods are cheaper to
/// read than a trait with two implementors.
async fn calendar_range_impl(
    pool: &sqlx::SqlitePool,
    start: &str,
    end: &str,
) -> Result<Vec<CalendarEntry>, WorkspaceError> {
    let drawn = pikos_db::list_pages_overlapping_impl(pool, start, end).await?;
    let rules = pikos_db::list_recurrence_rules_impl(pool).await?;

    // Everything the range query returned is drawn. The rule heads gathered below are inputs
    // to the expansion, not blocks: a standup anchored in March must not draw itself there when
    // projecting onto June.
    let mut heads: Vec<pikos_db::PageSummary> = Vec::new();
    for rule in &rules {
        let known = drawn
            .iter()
            .chain(heads.iter())
            .any(|p| p.id == rule.page_id);
        if known {
            continue;
        }
        // Sequential `get_page`: rule counts are in the tens, and a variadic IN costs more code.
        if let Some(page) = pikos_db::get_page(pool, &rule.page_id).await? {
            heads.push(page_summary_of(page));
        }
    }

    // By rule, never by date range: an override moved out of the visible week must still
    // suppress its original slot, which a range query on where it moved to misses.
    let rule_ids: Vec<String> = rules.iter().map(|r| r.id.clone()).collect();
    let overrides = pikos_db::list_page_schedules_for_rules_impl(pool, &rule_ids).await?;

    let series_pages: Vec<SeriesPage> = drawn
        .iter()
        .chain(heads.iter())
        .map(|p| SeriesPage {
            id: p.id.clone(),
            scheduled_start: p.scheduled_start.clone(),
            completed_dates: p
                .completed_occurrences
                .as_ref()
                .map(|m| m.keys().cloned().collect())
                .unwrap_or_default(),
            skipped_dates: p.skipped_occurrences.clone().unwrap_or_default(),
            synced_since: p.synced_since.clone(),
        })
        .collect();

    let series_rules: Vec<SeriesRule> = rules
        .into_iter()
        .map(|rule| SeriesRule {
            id: rule.id,
            page_id: rule.page_id,
            rrule: rule.rrule,
            exdates: rule.rrule_exdates,
            scheduled_start: rule.scheduled_start,
            scheduled_end: rule.scheduled_end,
        })
        .collect();

    let override_rows: Vec<OverrideRow> = overrides
        .iter()
        .filter_map(|row| {
            Some(OverrideRow {
                rule_id: row.rule_id.clone()?,
                original_date: row.original_date.clone()?,
            })
        })
        .collect();

    // One day past the last visible, since the engine takes a half-open interval.
    let (Some(_), Some(to)) = (parse_local_iso(start), parse_local_iso(end).map(next_day)) else {
        return Err(WorkspaceError::InvalidInput {
            message: format!("calendar range needs two YYYY-MM-DD dates, got {start} and {end}"),
        });
    };
    let to = pikos_core::dates::format_local_iso(&to);

    let virtuals =
        virtual_occurrences_in_range(&series_pages, &series_rules, &override_rows, start, &to);

    let mut entries: Vec<CalendarEntry> = drawn
        .iter()
        .filter_map(|page| {
            let scheduled_start = page.scheduled_start.clone()?;
            Some(entry_of(
                page,
                page.id.clone(),
                scheduled_start,
                page.scheduled_end.clone(),
                None,
                None,
            ))
        })
        .collect();

    for occurrence in virtuals {
        let Some(page) = drawn
            .iter()
            .chain(heads.iter())
            .find(|p| p.id == occurrence.page_id)
        else {
            continue;
        };
        let key = format!("{}@{}", occurrence.page_id, occurrence.original_date);
        entries.push(entry_of(
            page,
            key,
            occurrence.scheduled_start,
            occurrence.scheduled_end,
            Some(occurrence.original_date),
            Some(occurrence.rule_id),
        ));
    }

    entries.extend(moved_occurrences(
        &overrides,
        &series_rules,
        drawn.iter().chain(heads.iter()),
        start,
        &to,
    ));

    Ok(entries)
}

/// How a page or a date stops being open.
#[derive(Clone, Copy)]
enum Closed {
    Done,
    Skipped,
}

impl Closed {
    fn status(self) -> &'static str {
        match self {
            Closed::Done => "done",
            Closed::Skipped => "skipped",
        }
    }
}

/// Close a page that doesn't repeat.
///
/// `completed_at` is stamped because `update_page_impl` writes it only when a caller supplies it,
/// and the Completed section selects on it: a page closed without one is in no view, on the
/// desktop too. It is the local wall clock, not UTC, because the section compares its day to the
/// local day.
async fn close_page(
    pool: &sqlx::SqlitePool,
    page_id: String,
    closed: Closed,
) -> Result<(), WorkspaceError> {
    pikos_db::update_page_impl(
        pool,
        page_id,
        pikos_db::PageUpdate {
            status: Some(closed.status().to_string()),
            completed_at: Some(serde_json::Value::String(pikos_db::now_local_iso())),
            ..Default::default()
        },
    )
    .await?;
    Ok(())
}

/// Close the named date of a series, or its next-due one when none is named.
async fn close_occurrence(
    pool: &sqlx::SqlitePool,
    page_id: String,
    occurrence: Option<Occurrence>,
    closed: Closed,
) -> Result<pikos_db::CompleteRecurringResult, WorkspaceError> {
    let (occurrence_date, scheduled_start, scheduled_end) = match occurrence {
        Some(o) => (
            Some(o.original_date),
            Some(o.scheduled_start),
            o.scheduled_end,
        ),
        None => (None, None, None),
    };
    let input = pikos_db::CompleteRecurringInput {
        page_id,
        occurrence_date,
        scheduled_start,
        scheduled_end,
        expected_occurrence_date: None,
    };

    Ok(match closed {
        Closed::Done => pikos_db::complete_recurring_page_impl(pool, input).await?,
        Closed::Skipped => pikos_db::skip_recurring_page_impl(pool, input).await?,
    })
}

/// Close the next-due date until the head reaches today, and return the dates closed.
///
/// `max_steps` bounds it, since a loop driven only by "is the head still behind" would run until
/// the rule ran out if a close ever failed to advance it. A step that leaves the head in place
/// stops the loop too.
async fn close_occurrences_to_today(
    pool: &sqlx::SqlitePool,
    page_id: String,
    max_steps: u32,
    closed: Closed,
) -> Result<Vec<String>, WorkspaceError> {
    let (today, _) = pikos_db::now_local_parts();
    let mut dates = Vec::new();

    for _ in 0..max_steps {
        let Some(page) = pikos_db::get_page(pool, &page_id).await? else {
            break;
        };
        let Some(start) = page.scheduled_start else {
            break;
        };
        let is_behind =
            page.status == "not_started" && pikos_core::views::day_key(&start) < today.as_str();
        if !is_behind {
            break;
        }

        let result = close_occurrence(pool, page_id.clone(), None, closed).await?;
        dates.extend(date_closed_by(&result));

        let is_stuck = result.head.scheduled_start.as_ref() == Some(&start);
        if is_stuck {
            break;
        }
    }

    Ok(dates)
}

/// The rule's date a close was recorded under, which its undo is keyed by.
fn date_closed_by(result: &pikos_db::CompleteRecurringResult) -> Option<String> {
    result
        .head
        .completed_occurrences
        .as_ref()?
        .iter()
        .find(|(_, page_id)| **page_id == result.clone.id)
        .map(|(date, _)| date.clone())
}

/// The series and date a done or skipped page stands for, or None for a page of its own.
async fn closed_date_of(
    pool: &sqlx::SqlitePool,
    page: &pikos_db::Page,
) -> Result<Option<(String, String)>, WorkspaceError> {
    let Some(series_id) = &page.series_id else {
        return Ok(None);
    };
    let Some(series) = pikos_db::get_page(pool, series_id).await? else {
        return Ok(None);
    };
    let date = series
        .completed_occurrences
        .and_then(|closed| closed.into_iter().find(|(_, id)| *id == page.id))
        .map(|(date, _)| date);

    Ok(date.map(|date| (series_id.clone(), date)))
}

/// A calendar series' occurrences that were moved off their rule, drawn where they went.
///
/// As the desktop's expansion draws them: only on a series with a sync origin, since a native
/// move clones rather than writing an override row, and not once the original occurrence is
/// done, skipped or deleted, when its own page or nothing stands there instead. The expansion
/// already keeps them off their original slot. Keyed and dated by the original occurrence, which
/// is what closing or deleting one records.
fn moved_occurrences<'a>(
    overrides: &[pikos_db::PageSchedule],
    rules: &[SeriesRule],
    pages: impl Iterator<Item = &'a pikos_db::PageSummary> + Clone,
    from: &str,
    to_exclusive: &str,
) -> Vec<CalendarEntry> {
    let day = |iso: &str| iso.get(..10).unwrap_or(iso).to_string();
    overrides
        .iter()
        .filter_map(|row| {
            let rule_id = row.rule_id.as_ref()?;
            let original = day(row.original_date.as_deref()?);
            let rule = rules.iter().find(|r| &r.id == rule_id)?;
            let page = pages
                .clone()
                .find(|p| p.id == rule.page_id && p.sync_state.is_some())?;
            let completed = page
                .completed_occurrences
                .as_ref()
                .is_some_and(|done| done.keys().any(|k| day(k) == original));
            let skipped = page
                .skipped_occurrences
                .as_ref()
                .is_some_and(|skips| skips.iter().any(|k| day(k) == original));
            let last_day = day(row.scheduled_end.as_deref().unwrap_or(&row.scheduled_start));
            let visible =
                day(&row.scheduled_start).as_str() < to_exclusive && last_day.as_str() >= from;
            (!completed && !skipped && visible).then(|| {
                entry_of(
                    page,
                    format!("{}@{}", page.id, original),
                    row.scheduled_start.clone(),
                    row.scheduled_end.clone(),
                    Some(original),
                    Some(rule_id.clone()),
                )
            })
        })
        .collect()
}

/// One entry, from a page plus whichever schedule this occurrence has.
/// The operator path: a structured listing, narrowed by the residual text.
///
/// A free function rather than a method, because everything in `impl Workspace`
/// is exported over the FFI and this takes types that do not cross it.
///
/// The order matters. The filter runs first and full-text search second, over
/// the whole index, and the two sets are intersected — so a mixed query keeps
/// FTS5's ranking and its excerpts instead of degrading to a table scan. The
/// residual text is deliberately *not* passed as `PageFilter::query`: that
/// field is an unindexed `LIKE` over title and body which `list_pages_impl`
/// documents as test-only.
///
/// Completed pages are returned; [`Workspace::search`] counts and hides them.
async fn filtered_search(
    pool: &sqlx::SqlitePool,
    parsed: &pikos_core::ParsedSearchQuery,
) -> Result<(Vec<pikos_db::SearchResult>, bool), WorkspaceError> {
    let mut filter = pikos_db::PageFilter::default();

    if let Some(name) = &parsed.folder {
        let folders = pikos_db::list_folders_impl(pool).await?;
        match pikos_db::fuzzy_match_folder(name, &folders) {
            Some(folder) => filter.folder_id = Some(serde_json::Value::String(folder.id.clone())),
            // No folder row backs the inbox: it is the pages with no folder.
            None if name.eq_ignore_ascii_case("inbox") => {
                filter.folder_id = Some(serde_json::Value::Null)
            }
            // A name nothing matches narrows to nothing; the unfiltered set answers another
            // question.
            None => return Ok((Vec::new(), false)),
        }
    }

    if let Some(status) = parsed.status {
        filter.status = Some(status.as_str().to_string());
    }
    filter.priority = parsed.priority;
    if !parsed.tags.is_empty() {
        filter.tags = Some(parsed.tags.clone());
    }
    filter.scheduled_after = parsed.due_from.clone();
    filter.scheduled_before = parsed.due_to.clone();
    // A date bound needs a scheduled page; requiring one stops unscheduled rows surviving the
    // NULL comparison.
    if parsed.scheduled || parsed.due_from.is_some() || parsed.due_to.is_some() {
        filter.has_schedule = Some(true);
    }

    let summaries = pikos_db::list_pages_impl(pool, Some(filter)).await?;

    // A single leftover character is matched on the title rather than thrown away.
    if parsed.text.chars().count() < MIN_FTS_QUERY_CHARS {
        let needle = parsed.text.to_lowercase();
        let rows = summaries
            .into_iter()
            .filter(|p| needle.is_empty() || p.title.to_lowercase().contains(&needle))
            .map(summary_as_hit)
            .collect();
        return Ok((rows, false));
    }

    let allowed: std::collections::HashSet<String> =
        summaries.iter().map(|p| p.id.clone()).collect();
    let found = pikos_db::search_pages_impl(pool, parsed.text.clone(), Some(true))
        .await?
        .results;
    let is_cut = found.len() >= pikos_db::SEARCH_RESULT_LIMIT;
    let rows = found
        .into_iter()
        .filter(|r| allowed.contains(&r.id))
        .collect();

    Ok((rows, is_cut))
}

/// The data layer's folder as the one that crosses the boundary.
fn folder_of(folder: pikos_db::Folder) -> Folder {
    Folder {
        id: folder.id,
        name: folder.name,
        color: folder.color,
        sort_order: folder.sort_order,
        is_external_calendar: folder.is_external_calendar,
    }
}

/// A page summary as a search hit, for the one path with no FTS row to show: a
/// query whose free text is too short for the index, where the filter did all
/// the work and the title carried the rest.
///
/// The excerpt is empty rather than invented. There is no match inside the body
/// to quote — the page is here for its tags, its folder or its date — and a
/// made-up excerpt would claim otherwise.
fn summary_as_hit(page: pikos_db::PageSummary) -> pikos_db::SearchResult {
    pikos_db::SearchResult {
        id: page.id,
        title: page.title,
        excerpt: String::new(),
        match_source: "title".to_string(),
        status: page.status,
        scheduled_date: page.scheduled_start,
        scheduled_end: page.scheduled_end,
        folder_id: page.folder_id,
        priority: i32::try_from(page.priority).unwrap_or(0),
        tags: page.tags,
        is_recurring: page.is_recurring,
        schedule_locked: page.schedule_locked,
        // The subtitle fills both fields: a summary carries only one, and with no body excerpt
        // to give, the subtitle is the nearest true thing for `content_preview`.
        content_preview: page.subtitle.clone().unwrap_or_default(),
        subtitle: page.subtitle,
    }
}

/// A parsed rule as a [`Repeat`], or `None` when it has no frequency the shape names.
///
/// Every rule `rrule_edit_would_degrade` passes comes back, so the phone locks what the desktop
/// locks. One whose days [`days_of`] can't express comes back with `keeps_pattern` instead of
/// a guess: `FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1`, "the last Friday", read as weekdays alone would
/// save back as "every month on a Friday".
fn repeat_from(options: pikos_recurrence::RecurrenceOptions) -> Option<Repeat> {
    let freq = repeat_freq(options.freq?);
    if options.count == Some(0) {
        return None;
    }
    let ends = match (options.count, options.until.clone()) {
        (Some(count), _) => RepeatEnds::AfterCount { count },
        (None, Some(day)) => RepeatEnds::OnDay { day },
        (None, None) => RepeatEnds::Never,
    };
    let interval = options.interval.max(1);
    Some(match days_of(freq, &options) {
        Some((weekdays, month_week)) => Repeat {
            freq,
            interval,
            weekdays,
            month_week,
            ends,
            keeps_pattern: false,
        },
        None => Repeat {
            freq,
            interval,
            weekdays: Vec::new(),
            month_week: None,
            ends,
            keeps_pattern: true,
        },
    })
}

fn repeat_freq(freq: pikos_recurrence::Freq) -> RepeatFreq {
    match freq {
        pikos_recurrence::Freq::Daily => RepeatFreq::Daily,
        pikos_recurrence::Freq::Weekly => RepeatFreq::Weekly,
        pikos_recurrence::Freq::Monthly => RepeatFreq::Monthly,
        pikos_recurrence::Freq::Yearly => RepeatFreq::Yearly,
    }
}

/// The weekdays and week of the month a rule falls on, or `None` when a term [`Repeat`] has no
/// field for says which days: a day of the month, a month, BYSETPOS, a week start, a fifth or a
/// second weekday, an ordinal on a weekly or yearly rule, or bare weekdays outside a weekly one.
fn days_of(
    freq: RepeatFreq,
    options: &pikos_recurrence::RecurrenceOptions,
) -> Option<(Vec<u32>, Option<i32>)> {
    let more = options.bysetpos.as_ref().is_some_and(|v| !v.is_empty())
        || options.bymonthday.as_ref().is_some_and(|v| !v.is_empty())
        || options.bymonth.as_ref().is_some_and(|v| !v.is_empty())
        || options.wkst.is_some();
    if more {
        return None;
    }
    let weekdays = options.byweekday.clone().unwrap_or_default();
    let ordinals = options.byweekday_ordinals.clone().unwrap_or_default();
    let month_week = match (freq, weekdays.as_slice(), ordinals.as_slice()) {
        (_, _, []) => None,
        (RepeatFreq::Monthly, [_], [Some(week)]) if MONTH_WEEKS.contains(week) => Some(*week),
        _ => return None,
    };
    if !weekdays.is_empty() && freq != RepeatFreq::Weekly && month_week.is_none() {
        return None;
    }
    Some((weekdays.into_iter().map(u32::from).collect(), month_week))
}

/// The weeks of the month a monthly repeat can name: the desktop's presets
/// offer the first four and the last. A fifth is left to the rule layer, since
/// most months do not have one and a picker offering it would promise a gap.
const MONTH_WEEKS: [i32; 5] = [1, 2, 3, 4, -1];

fn entry_of(
    page: &pikos_db::PageSummary,
    key: String,
    scheduled_start: String,
    scheduled_end: Option<String>,
    original_date: Option<String>,
    rule_id: Option<String>,
) -> CalendarEntry {
    CalendarEntry {
        page_id: page.id.clone(),
        key,
        title: page.title.clone(),
        status: page.status.clone(),
        priority: page.priority,
        folder_id: page.folder_id.clone(),
        tags: page.tags.clone(),
        created_at: page.created_at.clone(),
        scheduled_start,
        scheduled_end,
        is_virtual: original_date.is_some(),
        original_date,
        is_recurring: page.is_recurring,
        is_synced_origin: page.synced_since.is_some(),
        rule_id,
        schedule_locked: page.schedule_locked,
        subtitle: page.subtitle.clone(),
        page_scheduled_start: page.scheduled_start.clone(),
        page_scheduled_end: page.scheduled_end.clone(),
    }
}

/// Narrow a full page row to the summary shape the range query returns, so
/// everything downstream sees one kind of thing.
fn page_summary_of(page: pikos_db::Page) -> pikos_db::PageSummary {
    pikos_db::PageSummary {
        id: page.id,
        folder_id: page.folder_id,
        title: page.title,
        subtitle: page.subtitle,
        status: page.status,
        priority: page.priority,
        tags: page.tags,
        sort_order: page.sort_order,
        scheduled_start: page.scheduled_start,
        scheduled_end: page.scheduled_end,
        completed_at: page.completed_at,
        links: page.links,
        parent_id: page.parent_id,
        last_opened_at: page.last_opened_at,
        created_at: page.created_at,
        updated_at: page.updated_at,
        schedule_locked: page.schedule_locked,
        sync_state: page.sync_state,
        detach_is_reversible: page.detach_is_reversible,
        timezone: page.timezone,
        completed_occurrences: page.completed_occurrences,
        skipped_occurrences: page.skipped_occurrences,
        mirror_location: page.mirror_location,
        mirror_attendees: page.mirror_attendees,
        pending_description: page.pending_description,
        synced_since: page.synced_since,
        is_recurring: page.is_recurring,
        row_seq: page.row_seq,
        series_id: page.series_id,
    }
}

#[cfg(test)]
#[path = "workspace_calendar_sync_tests.rs"]
mod calendar_sync_tests;

#[cfg(test)]
#[path = "workspace_error_tests.rs"]
mod workspace_error_tests;
