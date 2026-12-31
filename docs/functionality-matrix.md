# Pikos functionality matrix

**Single source of truth for how each operation behaves across page origins and surfaces.**
Rows are operations at the granularity a user performs them; columns are the origin of the
thing being operated on (does it come from Pikos or a calendar?) and the surface it's
performed from.

The iOS column describes `apps/ios`, a native SwiftUI app over the same Rust, not a second
implementation.

Use it for: checking a new feature covers every origin, and settling "what should this
do?" for a case the app itself doesn't make obvious.

---

## Legend

| Symbol | Meaning                                                               |
| ------ | --------------------------------------------------------------------- |
| ✅     | Supported, no caveat                                                  |
| ⚠️     | Supported, but this origin behaves differently from Native            |
| 🚫     | The product refuses it, by a guard or by never offering it            |
| ❌     | Offered by the UI but fails: a real gap                               |
| —      | The concept doesn't exist here, so there's nothing to allow or refuse |
| ○      | The affordance doesn't exist on this surface: a gap, not a refusal    |

⚠️ is reserved for a **divergence between columns**. A caveat that lands the same way on
every origin is ✅ with the footnote carrying it. Otherwise a row of four ⚠️ says only
"this feature has a catch", which the footnote already said.

## Column definitions

| Column       | Meaning                                                                              | Discriminator                                                                   |
| ------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **Native**   | Page created in Pikos                                                                | no `page_sync` row                                                              |
| **Synced**   | Live mirror of an external calendar event                                            | `page_sync.sync_state = 'active'` → derived `schedule_locked = true`            |
| **Detached** | Was synced, link severed (upstream deleted, or calendar unsynced, while Pikos-owned) | `sync_state = 'detached'`; **unlocked**, but still lives in its external folder |
| **CLI**      | `pikos` binary over the same `pikos-db` writer                                       | headless; expands a rule only to name one occurrence, never to draw it; no UI   |
| **iOS**      | `apps/ios`, a SwiftUI app over the same `pikos-db` writer through UniFFI             | one writer, shared workspace file                                               |
| **iCloud**   | What the person's other devices see once the change syncs                            | native and detached pages, regular folders, and everything under them           |

## Reading the iOS column

It shares the origin columns' behaviour wherever it does anything at all: the guards are in
`pikos-db`, so a mirror is as locked on the phone as in the app. What differs is how much of
the surface exists, and five facts explain nearly every `○`:

- **Holding a row lifts it to schedule, so arranging is a mode.** Date, priority, tags,
  folder and repeat are all editable, each from the long-press menu, and several rows at once
  from select mode. Select mode is also where a hand-sorted list is rearranged, by its rows'
  handles, because a held row is already carrying its page to the day. That same held page,
  kept over the title, opens the switcher, and a folder in it takes the drop.
- **Reminders are planned, not polled.** The desktop fires them from a task that wakes every
  clock minute, and iOS suspends that within seconds of backgrounding, so the model inverts:
  the workspace is asked what fires next, up to a year out, and the soonest sixty become local
  notifications, as iOS holds only 64. They are re-planned on every write, on the way to the
  background, when a synced change arrives in the background, and by a background refresh. If
  none of those tops them up, the sixtieth arrives with a notice to open Pikos. A reminder set
  on the page is Time Sensitive, so it comes through a Focus, and a default one isn't. The rows that stay `○` are the ones that need the polling model — the
  daily summary, the fired log — and quiet hours are `—`, since a Focus mode is the same
  control system-wide. A reminder is set from quick add's line or changed in the page header.
- **A hold before every drag.** A page held in the list drops onto an hour of today, drawn under
  the list, which is the desktop's drag from list to calendar. On the grid, a held block moves, a
  block's edge held briefly resizes it, and empty grid held until a block appears draws one out to
  a length. The hold is what tells each from a scroll.
- **One occurrence at a time, from the calendar.** Long-pressing a block completes or skips
  _that_ occurrence, which is what a series with a backlog needs — the head sits on last
  Monday while the block on screen is this Thursday — and asks the desktop's scope question
  when there is a backlog, as an action sheet. The list's checkbox does not ask: it is the
  next occurrence due, and a tick there means that one.
- **Sync is not polled.** The desktop's five-minute poll is an in-process timer, which iOS
  suspends. A sync runs on return to the foreground when the last one is over fifteen minutes
  old, inside the reminders' background refresh, and on demand. Every ✅ in §9 means "on the
  next of those".

## Reading the iCloud column

Sync is Apple-only: the Mac and the phone share one
iCloud container through Apple's sync engine, which needs macOS 14 or iOS 17. A cell says what
the person's other devices see once the change arrives. The CLI and MCP write through the same
writer as the app, so their changes travel the same way. These facts explain nearly every cell:

- **A page travels with what hangs off it.** Title, subtitle, folder, priority, status, order,
  trash state, body, tags, schedule rows, the repeat rule, completed and skipped days, moved
  occurrences, reminders and focus sessions, plus regular folders. Everything worked out from
  those, like search, the cached time a list sorts by and the counts, is rebuilt on each device
  from what arrived and never sent.
- **The later write wins, field by field.** Two devices editing different fields of one page
  both keep their edit. The same field keeps the later one. The body is one field, so two
  devices editing one note at once keep the later save.
- **The calendar layer stays on each device.** A live mirror, its calendar folder, accounts and
  credentials never sync. Each device mirrors the calendars it's connected to, so an edit to a
  mirror's body, a tick or a skip on a calendar series stays where it was made. A page joins
  sync when it detaches and leaves the other devices when it re-links. A detached page still
  sits in its calendar folder, which doesn't sync, so elsewhere it shows in the Inbox until
  that folder becomes a regular one.
- **What belongs to a device stays there:** when a page was last opened, the notification
  history, and app settings like the default lead, quiet hours, the summary time and sort
  choices. A reminder therefore fires on every device that has it.
- **Deleting for good sends a tombstone.** Emptying the trash, the 30-day sweep and `--hard`
  remove the page everywhere, dated from when it was trashed, so a restore made on another
  device after that still wins. An edit made elsewhere after the delete brings the page back
  with everything under it.
- **Images travel as files of their own.** Each image a page shows is sent once, beside its page,
  and lands in the other device's images folder. A page that arrives before its image shows the
  broken-image placeholder until the image lands.
- **A device away for more than 90 days sends everything again.** Deletes are remembered for 90
  days, so a device that missed one could hold pages the others no longer have; on its return it
  sends what it kept, and those pages come back everywhere rather than living on it alone.
- **It's off until the person turns it on.** Settings has a switch on the phone and the Mac, with a
  line under it saying what sync is doing. Turned off, changes are still recorded and are sent once
  it's back on. On a different iCloud account, or after the person deletes Pikos's data from
  iCloud, sync pauses and Settings offers to sync with the new account or upload again.

## Row vocabulary (recurring)

Restated here with storage, since the matrix is read cell-by-cell. Canonical
definitions (and the rest of the domain vocabulary): [`glossary.md`](./glossary.md).

| Term                      | What it is                                                                                                                                                               | Storage                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| **Head** (materialized)   | The real page that owns the rule. Always sits on the **oldest-open occurrence** — for native _and_ synced.                                                               | `pages` row + `page_recurrence_rules`                              |
| **Virtual occurrence**    | A client-rendered expansion of the rule. Not in the DB.                                                                                                                  | none — `expand_recurrence_range` over IPC                          |
| **Done clone**            | Real page minted when an occurrence is completed.                                                                                                                        | `pages` row + `completed_set(page_id, occurrence_date) → clone_id` |
| **Detached clone**        | Native "move one occurrence" result: an independent real page, original date EXDATE'd. Native only.                                                                      | `pages` row + `rrule_exdates` entry                                |
| **Materialized override** | One occurrence of a **synced** series pinned off-rule — by the provider, or by the user on a detached series. Renders as a real, completable block; locked while active. | `page_schedules` row with `rule_id` + `original_date`              |

---

## 1. Page lifecycle

| #    | Functionality                     | Native             | Synced                  | Detached                  | CLI                                                                                                    | iOS                                                                                                                | iCloud                                    |
| ---- | --------------------------------- | ------------------ | ----------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| F1   | Create page                       | ✅                 | 🚫 ¹                    | 🚫 ¹                      | ✅ `add` ²                                                                                             | ✅ quick add / new page                                                                                            | ✅ arrives whole                          |
| F2   | Open in editor                    | ✅                 | ✅ read-only mirror ³   | ✅                        | ✅ `read`                                                                                              | ✅ same webview                                                                                                    | —                                         |
| F3   | Adjust page title                 | ✅                 | 🚫 locked ⁴             | ✅                        | ⚠️ `update --title`, refused on synced ⁴                                                               | ✅ header or long press                                                                                            | ✅                                        |
| F4   | Edit body / content               | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `update --content`, markdown, replaces body; an open editor with no unsaved typing shows it at once | ✅ typing over a newer body is merged with it, block by block; with no unsaved typing the newer body shows at once | ⚠️ the later save wins the whole body     |
| F5   | Add an image to a page            | ✅ opens full size | ✅ marks owned ⁵        | ✅                        | ○                                                                                                      | ✅ photo picker, or pasted; a tap opens it full size                                                               | ✅ the file travels once, beside its page |
| F6   | Adjust subtitle                   | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `update --subtitle`, `""` clears, never adds one                                                    | ✅ editor header                                                                                                   | ✅                                        |
| F7   | Adjust priority                   | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `update --priority`                                                                                 | ✅ long press                                                                                                      | ✅                                        |
| F8   | Add / remove tags                 | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `update --tag` / `--untag`                                                                          | ✅ long press                                                                                                      | ✅ each tag on its own                    |
| F9   | Toggle status (non-recurring)     | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `done` / `status`, which takes `not_started`, `done` or `skipped`                                   | ✅                                                                                                                 | ✅                                        |
| F125 | Skip a page, and bring it back    | ✅                 | ✅ marks owned ⁵        | ✅                        | ✅ `status <id> skipped` / `not_started`                                                               | ✅ long press → Skip, or select mode's More                                                                        | ✅                                        |
| F10  | Move page to another folder       | ✅                 | 🚫 locked ⁶             | ✅ ⁶                      | ✅ `update --folder` ⁶                                                                                 | ✅ long press → Move                                                                                               | ✅                                        |
| F11  | Drag page from list onto a folder | ✅ ⁶               | 🚫 locked ⁶             | ✅ ⁶                      | —                                                                                                      | ✅ held over the title, onto the switcher                                                                          | ✅                                        |
| F12  | Reorder in page list              | ✅                 | ✅ doesn't mark owned ⁵ | ✅                        | —                                                                                                      | ✅ select mode's handles                                                                                           | ✅                                        |
| F13  | Delete page                       | ✅ soft → trash    | ⚠️ soft + tombstone ⁷   | ⚠️ soft, stays detached ⁸ | ✅ soft; ⚠️ `--hard` ⁹                                                                                 | ✅ long press; a series asks                                                                                       | ✅ trashed everywhere                     |
| F14  | Restore from trash                | ✅                 | ✅ resumes sync ⁷       | ✅ stays detached ⁸       | ✅ `restore`                                                                                           | ✅                                                                                                                 | ✅                                        |

¹ `create_page_impl` rejects any create targeting an external-calendar folder
(`crates/pikos-db/src/pages.rs`). Only the reconciler seeds pages there, via raw SQL.
² Parsed by the Rust Quick Add parser the phone runs (`pikos_core::nlp::quick_add`), so the
CLI and the phone read a line the same way.
³ Normal editor: title + schedule + recurrence render read-only with a "from \<calendar\>"
affordance; body, tags, priority, status, reminders stay live (`MetadataHeader.tsx`).
⁴ Locked mirror. Backend rejects title/`scheduled_start`/`scheduled_end` on an active-synced
page (`pages.rs` → `sync::ensure_page_schedule_unlocked`, which the CLI surfaces as exit code
4, `Conflict`); the editor and the calendar popover render the title read-only, and the
page-list context menu drops its "Clear Date" item on a locked page, so the reject is never
reachable from the UI.
⁵ Ownership (`page_sync.user_modified = 1`, set by `update_page_impl`'s `marks_ownership`)
makes the page **Pikos-owned** → an upstream delete or unsync **detaches** instead of
hard-deleting. `last_opened_at` and `sort_order` are both excluded: reading a page and
arranging it in a list author nothing, so neither changes its lifecycle. A user who only ever
_rearranges_ a synced event will see it disappear on an upstream delete rather than detach, which is
the intended read of "they never made it theirs".
⁶ The guard keys on the page's **live link**, not on the folder (`update_page_impl`'s placement
lock): an active `page_sync` row pins the page to its calendar folder, and no page of any
origin may move _into_ an external-calendar folder. Those stay system-managed. A detached page
is the user's, so it files anywhere, and re-linking it moves it back
(`reclaim_calendar_folder`), keeping "a synced page lives in its calendar folder" true. The
editor renders the folder as a read-only label while locked; the page list drops its "Move to
Folder" menu item and skips locked pages in the sidebar-folder drop (`useThreePanelDnD`'s
`unlockedIds`), so the reject is unreachable from the UI. The
_inbound_ half is unreachable too, but by a different mechanism worth knowing before
anyone unifies the two sidebar components: `writableFolders` hides calendar folders from
the menu, and a calendar folder renders as `ExternalCalendarItem`, which registers no dnd
droppable at all. Only `FolderItem` (user folders) does. So no page of any origin can be
dropped onto a calendar folder, and the guard is never reached from the UI.
⁷ Soft-delete + `sync_state = 'tombstoned'` so the next poll can't resurrect it (`pages.rs`).
Doubles as the "hide this event" affordance. Restore flips the tombstone back to `active` and
resumes syncing. Its calendar re-reads in full on the next pass, so an upstream edit made while
the page was in the trash arrives rather than waiting for the event to change again.
⁸ `soft_delete_page_impl` only tombstones an **active** link, and `restore_page_impl` only
un-tombstones what that delete set. So detached survives the trash round-trip.
⁹ `pikos delete` soft-deletes through the app's own path (`soft_delete_page_impl`, the same
trash and tombstone semantics as the desktop, every origin). `--hard` destroys
(`hard_delete_page_impl`, no trash) and is refused on any link that isn't detached, active
_and_ tombstoned (`hard_delete_would_resurrect`), because the cascade would take the
tombstone with the page and the next poll would resurrect the event. A **detached** page is
the only `page_sync`-bearing page it destroys, which is right: nothing upstream re-creates
it.

## 2. Schedule (non-recurring)

| #   | Functionality                                   | Native                | Synced                               | Detached                          | CLI                         | iOS                          | iCloud                                   |
| --- | ----------------------------------------------- | --------------------- | ------------------------------------ | --------------------------------- | --------------------------- | ---------------------------- | ---------------------------------------- |
| F15 | Adjust page date                                | ✅                    | 🚫 locked ⁴                          | ✅                                | ✅ `update --due` ¹⁰        | ✅ hold → When, or the date  | ✅                                       |
| F16 | Adjust page time                                | ✅                    | 🚫 locked ⁴                          | ✅                                | ✅ `--due` with a time ¹⁰   | ✅ same sheet                | ✅                                       |
| F17 | Adjust duration (end)                           | ✅                    | 🚫 locked ⁴                          | ✅                                | ✅ `--end` ¹⁰               | ✅ same sheet                | ✅                                       |
| F18 | Clear the schedule                              | ✅                    | 🚫 locked ⁴                          | ✅                                | ✅ `update --unschedule` ¹⁰ | ✅ hold → When › No Date     | ✅                                       |
| F19 | Drag block on calendar                          | ✅                    | 🚫 locked ¹¹                         | ✅                                | —                           | ○                            | ✅                                       |
| F20 | Resize block on calendar                        | ✅                    | 🚫 locked ¹¹                         | ✅                                | —                           | ○                            | ✅                                       |
| F21 | Drag page from list onto calendar               | ✅                    | 🚫 locked ¹²                         | ✅                                | —                           | ⚠️ onto today's hours only   | ✅                                       |
| F22 | Set / change per-page reminder                  | ✅ timed only ¹³      | ✅ same ¹³                           | ✅ same ¹³                        | ⚠️ `reminders add` ¹³       | ✅ page header, same options | ✅                                       |
| F23 | Reminder fires with no explicit lead set        | ✅ global default ¹³  | ✅ same ¹³                           | ✅ same ¹³                        | —                           | ✅ per-device default        | ⚠️ each device's own default             |
| F24 | Several leads on one page                       | ✅ each fires once ¹³ | ✅ same ¹³                           | ✅ same ¹³                        | —                           | ✅ one notification each     | ✅                                       |
| F25 | Re-timing re-arms a reminder that already fired | ✅ ¹³                 | 🚫 locked; upstream move re-arms ¹³  | ✅ page and override ¹³           | ✅ `update --due` ¹³        | ✅ re-planned on every write | ⚠️ not on a device that already fired it |
| F26 | Timezone semantics                              | floats (device-local) | ⚠️ timed absolute, all-day floats ¹⁴ | ⚠️ floats, converted at detach ¹⁵ | —                           | same store, same rules       | floats on each device                    |

¹⁰ Three flags, and none of them changes a page's shape by inference: `--due` moves it
(zero-padded date, or a full timed ISO), `--all-day` is the only way to drop an existing time,
and `--end` sets the end, on its own, to extend without moving. `resolve_schedule_change`
settles every refusal before the first write, so a partial update can't half-apply: an
unparseable value, an `--end` in the other shape or ahead of its start, `--end` alone on an
unscheduled page, `--all-day` with a time, `--due` with `--all-day`, and a bare date pointed
at a timed page, which names both ways to say what was meant instead of silently converting. A locked mirror or a recurring page is refused up front with a
surface-appropriate message. **Duration is the one thing inferred:** a bare timed `--due`
shifts the end with the start, and a move within all-day keeps the span, because a drag in the
app keeps its length. `--unschedule` removes every one-off schedule row, as the app's Clear
Date does, and `--no-end` drops only the end; both take the same refusals.
¹¹ `useTimedDrag` / `useTimedResize` / `useAllDayDrag` / `useMonthDrag` short-circuit on
`scheduleLocked`, and `PageBlock` also suppresses the grab/resize _affordances_ so the cursor never
advertises a move that can't happen (`PageBlock.tsx`). A month chip moves by whole days, as far as
the pointer moved from the day it was grabbed, keeping its clock times and its length
(`moveScheduleToDay`); a repeating page asks which dates move, as on the week grid.
¹² Synced pages _are_ in a page list: their calendar folder's, plus search and Today. The
list-to-calendar drag and the Today-nav drop both filter locked pages through
`useThreePanelDnD`'s `unlockedIds` before calling `scheduleOnce`, and the ghost preview is
suppressed for a locked drag so no drop is advertised. A mixed multi-select still schedules its
unlocked members. A detached page schedules normally. Dropped on a month day, which has no hours,
each page keeps its own time and length on that day, and an undated page lands all-day.
¹³ Reminders are user-owned and stay editable on every **timed** synced event, one-off and
recurring alike (`MetadataHeader.tsx` and `PageBlockPopover`, both gated on `isTimedIso`
alone). An all-day event takes the day-before lead instead, on every origin. See §3. The CLI
writes reminders through `reminders add / rm`, which take a raw minutes value and apply none of
the timed-only gate the UI does: a lead written onto an all-day page is a row no query will
ever serve. Lead selection is origin-blind: explicit reminder if the page has one, global
default otherwise, silent on the `-1` "never" sentinel, the same on every origin. Provider
alarms are never ingested.

Three firing behaviors are worth knowing about, because none of them is visible from the
page that produced them. **No explicit lead** is the common case, not an edge one. A
page with zero `page_reminders` rows still reminds, at the global default; the query serving
it differs by origin (device-local for native, detached and _zone-less_ synced; absolute for
a zoned mirror), so it needs checking on each. **Several leads** on one page each fire in
their own tick. Dedup is per-(schedule, lead), so a per-schedule key would let the earliest
lead swallow the rest. **Re-timing** clears the fired anchor so the reminder arms again at
the new time. Every gesture that moves an event: drag, popover re-pick, `pikos update --due`,
moving one occurrence of a detached series, and a provider-side time edit (§9). A live mirror
can't be moved from Pikos at all (⁴), so its only re-arm path is upstream.
¹⁴ Only a _timed_ synced event is absolute. An all-day one carries `timezone: None` from both
providers (`caldav/ics.rs`, `google/events.rs`), since a date has no meaningful zone, so it
floats exactly like a native all-day page and every viewer sees the same date. §3.
Absolute binds every surface, not only the calendar: the time on a list row, the day a page is
filed under, the order within that day, and the cell a month view draws it in all resolve the
stored wall-clock against its source zone first. Reading the stored string directly is the
failure this note exists to prevent — it shows the source calendar's clock as if it were the
viewer's, which is wrong by hours and, either side of midnight, by a day. The daily
summary's counts are one more such surface.
¹⁵ Detaching spends the source-zone stamp rather than dropping it: `detach_sync` rewrites every
stored wall-clock (base, override rows, the denorm) into the device zone and clears the stamp,
so the page keeps the instant it was rendered at and floats natively from there. Display and
the naive reminder paths, which a detached page falls back to since they exclude only
_active_-synced rows, are then right by construction. **One refusal:** a recurring series whose
base conversion crosses midnight keeps its raw wall-clock, because the shifted date would
invalidate `completed_set`, `skip_set`, `rrule_exdates` and each override's `original_date`
while the rule's BYDAY named the old weekday. Needs a non-local calendar _and_ a start within
the zone offset of midnight.

## 3. All-day pages

An all-day page is one whose `scheduled_start` is **date-only** (`YYYY-MM-DD`). Shape is the
discriminator everywhere. `isAllDayIso` (`packages/core/src/utils/dates.ts`); there's no
flag column. Ends are stored **inclusive**: the last day the event covers. All-day is
orthogonal to origin _and_ to recurrence, so every row here stacks on top of §1–§2.

| #   | Functionality                  | Native                               | Synced                                                  | Detached                    | CLI                                    | iOS                    | iCloud                       |
| --- | ------------------------------ | ------------------------------------ | ------------------------------------------------------- | --------------------------- | -------------------------------------- | ---------------------- | ---------------------------- |
| F27 | Create as all-day              | ✅ click / drag the all-day strip ¹⁶ | 🚫 ¹                                                    | 🚫 ¹                        | ✅ date-only NL date ¹⁷                | ✅ quick add           | ✅                           |
| F28 | Convert timed ↔ all-day        | ✅ date picker ¹⁸                    | 🚫 locked ⁴                                             | ✅                          | ✅ `--all-day` / a timed `--due` ¹⁰ ¹⁷ | ✅ same sheet          | ✅                           |
| F29 | Multi-day span                 | ✅                                   | ✅                                                      | ✅                          | ✅ `add`, or `update --end` ¹⁷         | ✅                     | ✅                           |
| F30 | Drag across days               | ✅                                   | 🚫 locked ¹⁹                                            | ✅                          | —                                      | ○                      | ✅                           |
| F31 | Edge-resize the span           | ⚠️ not while recurring ²⁰            | 🚫 locked ¹⁹                                            | ⚠️ same ²⁰                  | —                                      | ○                      | ✅                           |
| F32 | Extend past the week edge      | ⚠️ popover only ²⁰                   | 🚫 locked ¹⁹                                            | ⚠️ same ²⁰                  | —                                      | ○                      | ✅                           |
| F33 | Stored end convention          | inclusive                            | inclusive; provider's exclusive end decremented once ²¹ | inclusive, frozen at detach | inclusive                              | inclusive              | inclusive, sent as stored    |
| F34 | Timezone semantics             | floats                               | floats ¹⁴ ²²                                            | floats                      | floats ²²                              | same store, same rules | floats on each device        |
| F35 | Set / change per-page reminder | ✅ day-before lead only ²³           | ✅ same                                                 | ✅ same                     | ⚠️ `add` only ²³                       | ✅ page header         | ✅                           |
| F36 | Counted in the daily summary   | ✅ ²⁴                                | ✅ ²⁴                                                   | ✅ ²⁴                       | —                                      | ○ no summary           | — each device counts its own |
| F37 | Overdue / Today classification | ✅ date compare ²⁵                   | ✅ same                                                 | ✅ same                     | ✅ same                                | ✅ same predicate      | ✅ worked out on each device |
| F38 | Recurring all-day series       | ✅ one bar per day ²⁶                | ✅ same                                                 | ✅ same                     | —                                      | ✅ renders             | ✅                           |

¹⁶ A click in the all-day strip creates a single-day page; a drag across columns creates a span
(`useAllDayCreate`). Quick Add with a date-only date does the same.
¹⁷ `cmd_add` passes the parser's `scheduled_start` / `scheduled_end` through untouched
(`main.rs`), so a date-only NL date ("friday") yields an all-day page and a range ("from Mon to
Fri") yields a multi-day span (`parser.ts`). `pikos add` can therefore produce **either**
shape. `update` reaches both too, but only when asked: `--all-day` drops a time (and with it a
timed end, which an all-day page can't hold), a timed `--due` collapses an all-day span to that
instant, and `--end` builds or edits a span in whichever shape the page already is. The app's
own transition table (¹⁸) keeps the date extent across timed → all-day where the CLI clears it;
the CLI's flag _is_ the request, so it does what it was told and nothing more.
¹⁸ `computeScheduleTransition` (`shared/utils/schedule.ts`) owns all four transitions: all-day
→ timed collapses to a single day; timed → all-day keeps the date extent and drops the time.
¹⁹ Same lock as timed. `useAllDayDrag` short-circuits on `scheduleLocked` for both move and
edge-resize, and `AllDayBar` suppresses the affordances so the cursor never advertises them
(`AllDayBar.tsx`).
²⁰ Edge handles are hidden on a **recurring** bar (native included, not just locked) and on a
continuation boundary, so a span crossing out of the visible week has no handle on that side.
Extending it goes through the popover's date picker (`AllDayBar.tsx`).
²¹ Providers send an **exclusive** end (`DTEND` / `end.date`); the reconciler decrements it
exactly once and is the single owner of that conversion. Stored ends re-enter the reconciler
raw, so the two directions are separate constructors: `InclusiveEnd::from_provider` decrements,
`InclusiveEnd::from_stored` cannot (`reconciler.rs`, `mod allday_end`). A double decrement,
which would silently shorten every multi-day span by a day, has no method to call.
²² All-day floats regardless of the stored `timezone` column: the renderer branches on the
date-only _shape_ (`isAllDayIso` → `parse(iso, "yyyy-MM-dd")`, `dates.ts`) and never reads the
zone. The CLI stamps `local_tz()` on every schedule it writes, all-day included (`main.rs`); it
has no effect on display.
²³ An all-day page carries exactly one reminder shape: the `-2` sentinel, "the day before at
09:00 local", which `due_day_before_reminders` resolves against the event's _date_.
Minutes-before leads stay excluded on every origin. `due_explicit_reminders` skips date-only
starts, since "N minutes before" would land at midnight-minus-N. `ReminderDropdown` therefore
swaps its whole option list in all-day mode rather than filtering the timed one, so the only
offer is the one that can fire. The CLI reaches the sentinel through `pikos add`'s parser but
not through `reminders add`, which refuses anything below `-1` on the grounds that a hand-typed
`-2` is likelier a typo than the sentinel.
²⁴ The daily summary counts all-day pages alongside timed ones (`scheduler.rs`). The only
notification an all-day page can produce.
²⁵ Overdue is a date-string compare against today (`scheduled_start < todayStr`,
`pageFilters.ts`), not an instant compare: an all-day page stays in Today until the date rolls
over, where a timed one goes overdue at its start time.
²⁶ A recurring all-day series renders one bar per occurrence day rather than collapsing into a
span, because virtual occurrences share the head's page id (`allDayLayout.ts`). Dragging one
passes `originalDate`, so it keys an override exactly like a timed virtual (§6). A series whose
base covers several days keeps that width on every occurrence, on the head as it advances and on
the copy a completion leaves behind: an all-day span is carried as whole days, not as the
elapsed minutes a timed span uses.

## 4. Recurrence rule (the series itself)

| #   | Functionality                         | Native                   | Synced                                 | Detached         | CLI            | iOS                    | iCloud                                |
| --- | ------------------------------------- | ------------------------ | -------------------------------------- | ---------------- | -------------- | ---------------------- | ------------------------------------- |
| F39 | Add a recurrence rule                 | ✅                       | 🚫 calendar-owned ²⁷                   | ✅               | ✅ `add` NL ²⁸ | ✅ long press → Repeat | ✅                                    |
| F40 | Edit cadence (freq/interval/weekdays) | ✅                       | 🚫 ²⁷ read-only label                  | ⚠️ ²⁹            | —              | ✅ same lock ²⁹        | ⚠️ the later edit wins the whole rule |
| F41 | Remove the rule                       | ✅                       | 🚫 calendar-owned ²⁷                   | ✅               | —              | ✅ Repeat → off        | ✅                                    |
| F42 | Rule source of truth                  | user                     | provider (wholesale rewrite each sync) | frozen at detach | user           | user                   | user; the later edit wins             |
| F43 | Head derivation                       | `oldest_open_occurrence` | `oldest_open_occurrence` ³⁰            | same             | same           | same                   | same, on each device                  |

²⁷ `ensure_rule_row_unlocked` (`crates/pikos-db/src/schedules.rs`) guards update / delete rule
and both exdate paths. **Create is guarded separately**. It calls
`ensure_page_schedule_unlocked` on the page directly, because the rule row it would look up
doesn't exist yet. Same outcome, different guard. The editor byline and calendar popover render
the cadence as a read-only label.
²⁸ Recurring NL input creates rule + anchor in one go (`cmd_add`, `ParseResult::Recurring`).
The CLI cannot edit or remove a rule afterwards.
²⁹ Editable once unlocked, **except** a rule that wouldn't survive the editor:
`rruleEditWouldDegrade` locks iff `buildRrule(parseRrule(r))` differs from `r` term by term, so
the lock is derived from the loss rather than from a list someone maintains.
`RecurrenceOptions` carries every term the engine enumerates, so what still locks is the tail
outside that envelope (BYWEEKNO, BYYEARDAY, sub-daily BY*), plus rules that don't parse.
**BYDAY ordinals ("3rd Tuesday"), BYMONTH ("15 March, annually"), BYMONTHDAY and BYSETPOS are
all editable**, and survive a freq-preserving edit (interval, end condition) intact; so is the
RFC's optional `+` on any ordinal, which the carrier drops without changing the rule. **End
condition:** compared, against the one form the editor rebuilds. Floating end-of-day. A
date-only UNTIL and a legacy `Z`-suffixed end-of-day one both collapse to it and stay editable,
so finite provider series don't all lock; a UNTIL at any other time-of-day is the provider's
own cut-off and **locks**, because rebuilding it as end-of-day would gain the final occurrence
it excluded. Rejected: excluding the end condition entirely (it made that gain silent), and
locking every timed UNTIL (would lock every rule the editor itself had already saved). The
residual is a non-conformant date-only UNTIL on a *timed* series, which gains that day's
occurrence; RFC 5545 pairs a date-only UNTIL with an all-day DTSTART, where it is lossless.
Locked or not, provider rules still *expand\* correctly. A **freq change** still drops what the
new freq can't carry, by `optionsForFreq`'s whitelist. Including the BYDAY ordinal and BYMONTH,
which no frequency the editor offers can carry meaningfully. The head-drag realign
(`alignWeeklyRuleToAnchor`) consults the same lock and skips a locked rule rather than rebuild
it. iOS locks the same set, through the same guard. Its form has no controls for a day of the
month, a month, BYSETPOS or a week start, so a rule carrying any of them shows its pattern as a
label and keeps those terms through an interval or end change; a new frequency drops the whole
pattern rather than applying the whitelist.
³⁰ Both kinds run the same `recompute_recurring_schedule`. For synced, the reconciler writes
the provider base as a **floor** then recomputes, so the head lands on oldest-open rather than
the raw base. The completed/skip sets survive a wholesale rule rewrite and push it forward.

## 5. The head page (materialized)

| #   | Functionality                     | Native                                   | Synced                                                                                                                             | Detached               | CLI                                | iOS                                   | iCloud                          |
| --- | --------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------- | ------------------------------------- | ------------------------------- |
| F44 | Move the head (drag / date edit)  | ⚠️ snaps to rule ³¹                      | 🚫 locked ⁴ ¹¹                                                                                                                     | ⚠️ ³¹                  | 🚫 refused ¹⁰ ³¹                   | ⚠️ snaps to rule, from the menu       | ✅                              |
| F45 | Complete head, on time or future  | ✅ fast path ³²                          | ✅ same command ³²                                                                                                                 | ✅                     | ✅ `done`                          | ✅ checkbox                           | ✅ the done copy keeps its time |
| F46 | Complete head, overdue            | ✅ scope dialog ³³                       | ✅ same dialog ³⁴                                                                                                                  | ✅ same dialog         | ⚠️ one occurrence, no prompt ³⁵    | ⚠️ list: no dialog; calendar: asks ³³ | ✅                              |
| F47 | … scope _This date_               | ✅ head's own day; the rest stay open ³³ | ✅ same                                                                                                                            | ✅                     | ✅ the only CLI behavior ³⁵        | ✅ the list's only behaviour          | ✅                              |
| F48 | … scope _All open days_           | ✅ a done clone per open day ³³          | ✅ same, bounded by the connect day ³⁴                                                                                             | ✅ bounded the same ³⁴ | 🚫 ³⁵                              | ✅ from the calendar block ³³         | ✅                              |
| F49 | Uncomplete (uncheck a done clone) | ✅ ³⁶                                    | ✅ ³⁶                                                                                                                              | ✅                     | ✅ `status <clone> not_started` ³⁶ | ✅ checkbox                           | ✅                              |
| F50 | Delete the head                   | ✅ series stops ³⁷                       | ⚠️ soft + tombstone ⁷ ³⁷                                                                                                           | ✅ ³⁷                  | ✅ soft ⁹ ³⁷                       | ✅                                    | ✅                              |
| F51 | Restore the head                  | ✅ series returns ³⁸                     | ✅ ³⁸                                                                                                                              | ✅                     | —                                  | ✅                                    | ✅                              |
| F52 | Terminal state (series exhausted) | ✅ head marked done, no clone            | ⚠️ done once you ticked or skipped every occurrence since connecting; a series you never touched stays open at its last occurrence | ✅ like native         | ✅                                 | ✅ same derivation                    | ✅ one device's verdict wins    |

³¹ The sets model can't represent a head parked on a date the rule can't yield, and the heal
would silently revert it on relaunch, so an off-pattern move lands on a
rule-valid date. Date edit and drag converge on the **same client-side snap**: the edit snaps
in the popover (`snapAnchorToRule`, also Quick Add); a head drag carries no `originalDate`, so
`handleReschedule` routes it to `PagesContext.scheduleOnce`, which snaps, and realigns a weekly
rule (`alignWeeklyRuleToAnchor`), before the optimistic update. Reading the drag hooks alone
suggests otherwise, since neither `useTimedDrag` nor `useAllDayDrag` calls the snap; the shared
commit path is where it happens. There is therefore no frame in which the block lands on the
wrong day. The backend `recompute_recurring_schedule` stays the backstop for what the client
snap can't resolve. A date the rule yields but the skip-set excludes. A detached series moves
like a native one. The CLI refuses `--due` on a recurring page outright ("move the series in
the Pikos app").
³² One command for both kinds (`complete_recurring_page_impl`): done clone at the occurrence +
`completed_set` entry + recompute. No head-advance, no EXDATE merge. Native derives the
occurrence from the head server-side; **synced passes the client-rendered occurrence**,
validated against the raw rule (`synced_occurrence_is_valid`, `pages.rs`).
³³ Open occurrences before today open `RecurringGapDialog`, which asks scope only: _Just this
one_ resolves the gestured occurrence and leaves the rest open; _This and everything before
today_ completes each open day as its own done clone, repeating the ordinary single completion
until the head reaches today. Nothing goes to the skip-set. Dismissal is the delete gesture's
(§6). **The backlog is what summons it**: no open day before today, or a gesture on today's/a
future occurrence, and the tick commits with no dialog at all. Which occurrence a gesture names
differs by origin, and that's the whole native/synced split. Native funnels every tick to its
head, so only the head can open this; a synced series opens it from the head, a virtual, or a
moved block, each naming its own date (§6).
³⁴ The same dialog as native, on purpose: a synced head floors at the **connect day**
(`synced_head_floor`), so an occurrence that passed while the user was away is a genuine missed
occurrence rather than provider history. A head tick names its own occurrence, a rendered
occurrence names itself; `completeRecurringPage` then supplies the occurrence date and
zone-converted wall-clocks that a locked head needs (the reconciler pins
`pages.scheduled_start` at the base, so the backend can't derive them). Occurrences from before
the connect day sit below the floor. The backfill fetches them, but the render floor
(`syncedSince`) keeps them off the calendar and they never open a freshly connected series as
overdue.
³⁵ `pikos done` completes one occurrence and never asks about a backlog. The scope question is
the app's. On a synced series it ticks the oldest open occurrence, or the one `--date` names,
expanding the rule itself and handing the writer the occurrence's start on the viewer's clock,
as the app does from the block that was ticked. On a native series `--date` may name only the
head, since a native series ticks through its head.
³⁶ Drops the `completed_set` entry, deletes the clone via its back-link, un-marks a `done`
head, recomputes. **A native completion with no back-link can't be uncompleted**, which is
the case for any made before the back-link was recorded.
³⁷ Deleting the head stops the series: no virtuals render. Existing done clones and detached
clones survive as history. Never cascade-deleted.
³⁸ Restore re-derives from the preserved completed/skip sets (they are keyed by `page_id` and
survive soft-delete). Skipped for an active-synced head, whose cache is reconciler-owned.

## 6. A single occurrence

| #    | Functionality                                                   | Native                                          | Synced                                 | Detached                     | CLI                                   | iOS                                             | iCloud                               |
| ---- | --------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------- | ---------------------------- | ------------------------------------- | ----------------------------------------------- | ------------------------------------ |
| F53  | Render a virtual occurrence                                     | ✅ repeat glyph, no checkbox                    | ✅ checkbox                            | ✅ checkbox                  | — draws none; real rows only          | ✅ calendar only                                | — drawn on each device               |
| F54  | Open a virtual occurrence                                       | ✅ opens the head                               | ✅                                     | ✅                           | —                                     | ✅ opens the head                               | —                                    |
| F55  | Delete a single virtual                                         | ✅ skip-set + undo toast ³⁹                     | ✅ skip-set survives sync ³⁹           | ✅                           | — `occurrence unskip` brings one back | ✅ long press → Skip ³⁹                         | ✅ the skip travels                  |
| F126 | Skip one occurrence, and bring it back                          | ✅ any date, a skipped page stays               | ✅ same, survives sync                 | ✅                           | ✅ `occurrence skip` / `unskip`       | ✅ long press → Skip, on a list row or any date | ✅ the skipped page travels          |
| F56  | Delete an occurrence with a backlog behind it                   | ✅ scope dialog ³⁹                              | ✅ same, copy reads local-only ³⁹      | ✅ plain delete copy ³⁹      | —                                     | ✅ action sheet ³⁹                              | ✅                                   |
| F57  | … scope _This date_                                             | ✅ that date to the skip-set                    | ✅ same                                | ✅                           | —                                     | ✅ the only iOS behaviour                       | ✅                                   |
| F58  | … scope _All open days_                                         | ✅ every open day to the skip-set, no clones ³⁹ | ✅ same, bounded by the connect day ³⁴ | ✅ bounded the same ³⁴       | —                                     | ✅ bounded the same ³⁹                          | ✅                                   |
| F59  | Move a single virtual                                           | ✅ detached clone ⁴⁰                            | 🚫 locked ⁴¹                           | ✅ mints an override ⁴²      | ✅ `occurrence move`, same arms ⁴⁰ ⁴² | ✅ long press → Move ⁴⁰                         | ✅                                   |
| F124 | Move a later date "This and following dates"                    | ✅ ends it, a copy repeats on from the new date | 🚫 the calendar's own split            | 🚫 not offered               | —                                     | ✅ long press → Move, the same                  | ✅ pages, rules, ticks, skips travel |
| F60  | Complete a single virtual                                       | 🚫 head-only ⁴³                                 | ✅ that occurrence ⁴³                  | ✅ ⁴³                        | ✅ synced, `done --date` ³⁵           | ✅ long press ⁴³                                | ✅ detached only                     |
| F61  | Tick an occurrence with a backlog behind it                     | — head-only ⁴³                                  | ✅ the same scope dialog ³³ ⁴³         | ✅ ⁴³                        | —                                     | ✅ the same question ³³ ⁴³                      | ✅ detached only                     |
| F62  | Render a materialized override                                  | — synced series only ⁴⁴                         | ✅ locked block at the moved slot ⁴²   | ✅ same block, unlocked ⁴²   | —                                     | ✅ drawn at the moved slot                      | ✅ detached only                     |
| F63  | Move a materialized override                                    | — synced series only ⁴⁴                         | 🚫 provider-owned                      | ✅ moves the row in place ⁴² | —                                     | ✅ Move…, detached only                         | ✅                                   |
| F64  | Delete a materialized override                                  | — synced series only ⁴⁴                         | ✅ skip-set, series intact ³⁹          | ✅ same ³⁹                   | —                                     | ✅ Delete this date                             | ✅ detached only                     |
| F65  | Complete a materialized override                                | — synced series only ⁴⁴                         | ✅ keyed on `original_date` ⁴²         | ✅ same key ⁴²               | —                                     | ✅ Complete this one                            | ✅ detached only                     |
| F66  | Re-link after moving a detached override                        | —                                               | —                                      | ⚠️ provider's time wins ⁴²   | —                                     | —                                               | ⚠️ the page leaves the other devices |
| F67  | Move / complete / delete a done clone                           | ✅ independent                                  | ✅ independent (native page)           | ✅                           | ✅ ⁹                                  | ✅ an ordinary page                             | ✅                                   |
| F68  | Per-occurrence reminder fires (lead, multi-lead, re-arm: §2 ¹³) | ✅ device-local wall-clock                      | ✅ source-zone → absolute              | ⚠️ device-local ¹⁵           | —                                     | ✅ same horizon, phone's zone                   | ⚠️ on every device                   |
| F69  | Per-occurrence body / notes                                     | 🚫 body is series-wide ⁴⁵                       | 🚫 same                                | 🚫 same                      | —                                     | —                                               | —                                    |

**Skip** is the second gesture beside the tick: Option-click on the box, Skip in the row, block,
page and menu bar menus, or Shift+Space in the list. A plain click on a skipped box reopens it. A
date of a series goes through `skip_recurring_page_impl`, the completion path with a `skipped`
clone: it lands in `completed_set`, not `skip_set`, so the date is still drawn, unlike a deleted
one. Any date of a native series can be skipped, not only its head.

³⁹ Dismissals go to `skip_set`, **not** rule EXDATEs. That's what makes a synced dismissal
survive a wholesale provider rule rewrite: the reconciler never writes the skip-set
(`pages.rs`). With open occurrences before today behind it, the gesture opens
`RecurringGapDialog` for scope: _This date_, or _All open days_, which
writes the whole backlog to the skip-set. That arm is where "not doing these" lives now;
completion never dismisses anything (§5 ³³). A moved occurrence deletes on the same path, keyed
to its `original_date`, so the block that reads as one event can't take the whole series with
it. The popover is shaped from the series page, and a page-level delete there trashed every
occurrence. On an active mirror the copy reads local-only ("Remove from Pikos"): read-first,
nothing is written upstream. iOS reaches the same skip-set from a long press on a calendar
block, with an undo bar rather than a toast, and asks the same scope question — as an **action
sheet**, since a phone has no room for the desktop's per-choice helper lines: the counts carry
that instead ("Skip just this one" / "Skip all 4 days"). `Workspace::occurrence_backlog` is what
decides whether to ask, and it applies every exclusion the desktop does — the rule's exdates,
completed and skipped days, a moved occurrence's original date, and the synced connect-day floor.
Empty means no question, so a series that is not behind commits on the first tap.
⁴⁰ Spawns an independent real page at the new time and EXDATEs the original date, in one
transaction. Only a **detached** series materializes an override row instead; native keeps
the clone. iOS reaches the same call from the long-press menu rather than from a drag — a drag on a
phone competes with scrolling the grid — and only on a projected block, since a real one has a
row of its own to move. The entry is withheld on an active mirror, which
`ensure_rule_row_unlocked` refuses anyway; `CalendarEntry.schedule_locked` is what lets the menu
know before offering.
⁴¹ Blocked at the backend (`reschedule_virtual_occurrence_impl` → `ensure_rule_row_unlocked`)
and unreachable from the UI: `VirtualPageBlockPopover` renders the synced schedule as a
read-only label when the series is locked, matching `PageBlockPopover`. Drag and resize on the
same block are suppressed too (§2 ¹¹).
⁴² A moved synced instance renders as a real, completable block (checkbox + sync icon),
deliberately **not** a `VirtualOccurrence`, carrying the page's own lock state. Checking it
records the **original** occurrence date, so it agrees with the reminder derivation
(`useRecurrenceExpansion.ts`). The block is gated on sync _origin_ (`syncState`), not on the
lock, since only a synced series has override rows at all. Gating on the lock would erase a
**detached** series' moved instance from the calendar entirely, because the original slot
stays suppressed either way. A detached override therefore
renders unlocked, completes on the same key, and fires its reminder on the native
device-local path (detach floats the row via `float_wall_clock`).

**Moving any occurrence of a detached series writes an override row**. The provider's own
already exists and moves in place, a plain virtual mints one. `original_date` is preserved
either way, so a later re-link reclaims the occurrence and **overwrites the user's time with
the provider's**. The mirror wins; that is the read-only invariant, not a bug. Cloning instead
would leave the occurrence to be re-mirrored _beside_ the clone: one occurrence, two blocks,
permanently, which is why a plain virtual doesn't clone either (the arm is chosen by sync
_origin_, not by whether a row happens to exist). A native series has no upstream to reclaim
the date, so it keeps clone + EXDATE and the occurrence leaves the series for good.
⁴³ The checkbox follows sync **origin** (`useRecurringActions.showsCheckbox`). A synced-origin
virtual, active or detached, renders one and completes that instance: the event may be a
birthday rather than a meeting, so "done" means resolved, and the record belongs to the day it
names. Its popover carries the matching Status row. A **native** virtual keeps the repeat glyph
and no checkbox: a task series funnels to its head, which is the next thing due. To complete a
specific future native occurrence, materialize it first, then complete the resulting real page.
iOS's backlog arm walks it with `complete_occurrences_to_today`, repeating the ordinary single
completion until the head reaches today — one done page per missed day, nothing to the skip-set,
the same as here. Bounded twice: by today, and by the count the sheet offered. A step that fails
to advance the head stops it too, so a rule the engine cannot move on cannot spin.
iOS applies the identical rule from `CalendarEntry.is_synced_origin`, which carries sync
_origin_ and not the lock: Complete is on for any occurrence of a synced-origin series, for a
native series' own head block — a real block, drawn from the row — and for a native virtual up to
today, which asks about the open days before it. On a later native virtual it is off, and the
menu's header says why. The occurrence it names travels as one `Occurrence` record, because
`complete_recurring_page_impl` needs the date and the start together.
⁴⁴ Override rows exist only on synced series, whichever side authored them. A native move
produces a clone + EXDATE instead. Why, and what a re-link does to them: ⁴² above. A provider's
copy of an instance that keeps its time, which Google sends whenever an attendee, call link or
description differs on one occurrence, writes no override row: an override stores only a
schedule, so the copy would read as a move, push the head past it and draw the meeting twice.
It renders as an ordinary occurrence, and a later move of it does write one.
⁴⁵ Content lives on the head and applies to every occurrence. Per-occurrence notes happen
naturally: write in the head before completing, and the clone captures them.

## 7. External-calendar folders

| #   | Functionality                    | Regular folder | External-calendar folder               | CLI                                                 | iOS                                     | iCloud                                       |
| --- | -------------------------------- | -------------- | -------------------------------------- | --------------------------------------------------- | --------------------------------------- | -------------------------------------------- |
| F70 | Create                           | ✅             | 🚫 sync enable path only               | ✅ `folders create`                                 | ✅ folder manager                       | ✅ regular folders only                      |
| F71 | Rename                           | ✅             | 🚫 sync-owned, follows the calendar ⁴⁶ | ✅ `folders rename`, refused on a calendar folder   | ✅ folder manager                       | ✅ regular folders only                      |
| F72 | Recolor                          | ✅             | ✅ Pikos palette, user pick wins ⁴⁷    | —                                                   | ✅ folder manager ⁴⁷                    | ✅ regular folders only                      |
| F73 | Reparent / nest                  | ✅             | 🚫 both directions ⁴⁸                  | —                                                   | — folders don't nest, as on the desktop | —                                            |
| F74 | Delete                           | ✅             | 🚫 disconnect in settings ⁴⁸           | ✅ `folders delete` to the trash, `folders restore` | ✅ regular folders only                 | ✅ regular folders only                      |
| F75 | Enable / disable (per-calendar)  | —              | ⚠️ sync teardown, not hide ⁴⁹          | —                                                   | ✅ Settings → Calendars                 | ⚠️ detached pages join, re-linked ones leave |
| F76 | Default page-list sort           | ✅ manual      | ⚠️ date ⁵⁰                             | —                                                   | ✅ same defaults, per view ⁵⁰           | — per device                                 |
| F77 | Grouped under an account heading | —              | ✅ with >1 account ⁵¹                  | —                                                   | ✅ same rule ⁵¹                         | — per device                                 |

⁴⁶ The sidebar item offers no rename. Sync owns the name end to end. Every re-discovery
reconciles the folder to `sync_calendar.display_name` (`upsert_sync_calendar_impl` →
`reconcile_folder_to_calendar`, guarded so an unchanged pass doesn't churn `updated_at`), and
the re-enable arm re-asserts it onto the folder it reclaims. `update_folder_impl` still doesn't
guard the name, so a programmatic rename lands. It is simply reverted on the next pass.
⁴⁷ Provider colors are mapped into the Pikos palette on discovery, not inherited raw
(`nearest_palette_color`; per-provider default when the source is achromatic). Sync keeps
following the provider's color until the user picks one from either surface (the sidebar
context menu or the Calendar Sync panel row), after which `color_user_set` latches and
re-discovery leaves it alone. **Both surfaces write `sync_calendar.color`**; the folder's
column is a derived copy, so they cannot show different colors. iOS offers the same picker on
the folder-manager row's colour dot, for a calendar's folder as well as a regular one — it is
the one thing about such a folder that is not the calendar's. The palette itself is served by
the workspace (`Workspace::palette_colors`) rather than written out in Swift: it is already
defined in `@pikos/core` and mirrored in `pikos-core::colors`, graded against it, and a fourth
copy is one more place a colour is added and does not arrive.
⁴⁸ `EXTERNAL_FOLDER_LOCKED_MSG`: "use the Calendar Sync settings to disconnect"
(`crates/pikos-db/src/folders.rs`). Color stays editable. iOS adds a cycle guard the data layer
does not have: `set_folder_parent` refuses a folder moved inside itself or any of its own
descendants, at any depth. Nothing downstream checks for that today, and the result is silent —
both rows survive, neither is reachable from the top level, and the folders vanish from the
sidebar with no error and no way back short of editing SQL.
⁴⁹ The Calendar Sync panel's per-calendar switch **enables/disables the sync itself. It is not
a visibility toggle**. Disable runs a full teardown (`disable_sync_calendar` →
`teardown_calendar`): bare mirrors are hard-deleted, owned pages detach in place, the sync
cursor clears. The folder is deleted only when nothing survives; with owned survivors it's
**de-flagged and stays in the sidebar as a regular folder**. Re-enable backfills fresh.
Owned pages re-link by `ical_uid`, bare mirrors are recreated under new page ids. Both
directions confirm: turning **off** always asks, since it always deletes something; turning
**on** asks only when pages an earlier turn-off kept are waiting to be reclaimed; a page
detached because its event was deleted upstream isn't one. There is no per-calendar _hide_,
and the off-confirm is what stops the switch reading as one.
⁵⁰ An external folder's page list defaults to date order (`useActiveSortMode`). A calendar
mirror is chronology, not a hand-arranged list. A stored per-view sort choice always wins, and
native folders keep manual. iOS keeps the same per-view choice in the App Group's defaults, and its
lists and widgets read the order from the same Rust query the desktop uses (`list_view`).
⁵¹ With calendars from more than one account, the sidebar groups them under per-account
headings (`useCalendarAccountGroups`); a single account renders headingless, and the heading
disappears again when a disconnect leaves one. Same-named calendars on different accounts stay
distinct. Rows are keyed by folder id, headed by account. iOS's folder manager applies the same
rule, with one addition: a calendar folder whose account has gone — a disconnect that left it
behind — is still listed, under a plain "Calendars" heading, rather than dropping off a screen
whose whole job is to show what exists.

## 8. Cross-cutting surfaces

| #    | Functionality                                                | Native                                                  | Synced                        | Detached               | CLI                                       | iOS                               | iCloud                                           |
| ---- | ------------------------------------------------------------ | ------------------------------------------------------- | ----------------------------- | ---------------------- | ----------------------------------------- | --------------------------------- | ------------------------------------------------ |
| F78  | Full-text search                                             | ✅                                                      | ✅ ⁵²                         | ✅                     | ✅ `search`, `--any`, `--after` ⁵²        | ✅ same ranking and rows          | ✅ indexed on arrival                            |
| F79  | Recently opened pages, before a query is typed               | ✅                                                      | ✅                            | ✅                     | —                                         | ✅                                | 🚫 per device                                    |
| F80  | Back / forward through opened pages                          | ✅ ⌘[ ⌘], View menu, mouse; skips trashed and done      | ✅ same                       | ✅ same                | —                                         | ○                                 | — held in memory, never stored                   |
| F81  | Today / Inbox views                                          | ✅                                                      | ✅ ⁵³                         | ✅                     | ✅ `today` / `list` ⁵⁴                    | ✅ both, plus Upcoming            | ✅                                               |
| F82  | Page linking (`[[`) + backlinks                              | ✅ ⁵⁵                                                   | ✅ marks owned ⁵ ⁵⁵           | ✅ ⁵⁵                  | ⚠️ `[[Title]]` in and out; no backlinks   | ○ shown and kept, not followed    | ✅ travels with the body                         |
| F83  | Markdown / CSV / SQLite export                               | ✅ ⁵⁶                                                   | ✅ ⁵⁶                         | ✅ ⁵⁶                  | ✅ `export`, same builders ⁵⁶             | ✅ share sheet ⁵⁶                 | — a file on this device                          |
| F84  | Export one page as Markdown                                  | ✅ ⁵⁶                                                   | ✅ ⁵⁶                         | ✅ ⁵⁶                  | —                                         | ✅ share sheet ⁵⁶                 | — a file on this device                          |
| F85  | Import (Markdown / CSV)                                      | ⚠️ ⁵⁷                                                   | — ¹                           | —                      | —                                         | ○                                 | ✅ imported pages travel                         |
| F86  | Daily summary notification                                   | ✅ ⁵⁸                                                   | ✅ same                       | ✅ same                | —                                         | ○ the Today widget instead        | — each device its own                            |
| F87  | Quiet hours suppress a reminder                              | ✅ dropped, not deferred ⁵⁸                             | ✅ same                       | ✅ same                | —                                         | — a Focus mode is the control     | — a setting per device                           |
| F88  | A fired reminder doesn't fire twice                          | ✅ ¹³                                                   | ✅ ¹³                         | ✅ ¹³                  | —                                         | ✅ the OS delivers each once      | ⚠️ once per device                               |
| F89  | Trash view: list, restore, empty now                         | ✅ ⁵⁹                                                   | ⚠️ restore resumes sync ⁷     | ⚠️ ⁵⁹                  | ⚠️ `trash` lists, `restore`; no empty-now | ⚠️ list + restore, no empty       | ✅ restore and empty travel                      |
| F90  | 30-day trash sweep                                           | ✅ destroyed                                            | ⚠️ kept, by design ⁵⁹         | ⚠️ kept, unintended ⁵⁹ | —                                         | ✅ same sweep, same file          | ✅ dated from the trashing; a later restore wins |
| F91  | List tags by use                                             | ✅                                                      | ✅                            | ✅                     | ✅ `tags`                                 | ○                                 | ✅                                               |
| F92  | Search operators (`tag:` `folder:` `is:` `priority:` `due:`) | ✅ ⁶⁰                                                   | ✅ ⁶⁰                         | ✅ ⁶⁰                  | ⚠️ flags, not operators ⁶⁰                | ✅ same grammar ⁶⁰                | ✅                                               |
| F93  | Command palette (`>` prefix)                                 | ✅ ⁶¹                                                   | — ⁶¹                          | — ⁶¹                   | —                                         | —                                 | —                                                |
| F94  | Upcoming view (next 7 days, grouped)                         | ✅                                                      | ✅                            | ✅                     | —                                         | ✅                                | ✅                                               |
| F95  | Move overdue → today (bulk)                                  | ✅                                                      | 🚫 locked ⁶²                  | ✅                     | —                                         | ✅ Overdue header ⁶²              | ✅                                               |
| F96  | Select several: complete / skip / schedule / move / delete   | ✅ multi-select ¹²                                      | ⚠️ locked members skipped ¹²  | ✅                     | —                                         | ✅ select mode, same skips ⁶²     | ✅                                               |
| F97  | System search finds a page (Spotlight)                       | —                                                       | —                             | —                      | —                                         | ✅ open pages, on-device          | — indexed on each device                         |
| F98  | Month view                                                   | ✅                                                      | ✅                            | ✅                     | —                                         | ✅ bars per day, tap for the day  | ✅                                               |
| F99  | Right-click a calendar block                                 | ✅ opens its popover                                    | ✅ same, schedule read-only ⁴ | ✅                     | —                                         | —                                 | —                                                |
| F100 | Escape in the editor                                         | ✅ unfocuses, then the calendar; selection clears first | ✅ same                       | ✅ same                | —                                         | —                                 | —                                                |
| F101 | `.ics` calendar export                                       | ✅ ⁶³                                                   | ✅ ⁶³                         | ✅ ⁶³                  | ✅ `export ics` ⁶³                        | ✅ same builder ⁶³                | — a file on this device                          |
| F102 | Notification history panel                                   | ✅ ⁶⁴                                                   | ✅ ⁶⁴                         | ✅ ⁶⁴                  | —                                         | ○ the plan is rebuilt, not logged | 🚫 per device                                    |
| F103 | Notification click opens its page                            | ✅ ⁶⁵                                                   | ✅ ⁶⁵                         | ✅ ⁶⁵                  | —                                         | ✅ and "Complete" from the banner | —                                                |
| F104 | Day-before reminder lead (all-day)                           | ✅ ⁶⁶                                                   | ✅ ⁶⁶                         | ✅ ⁶⁶                  | ✅ `add` ⁶⁶                               | ✅ quick add, or the default ⁶⁶   | ✅                                               |
| F105 | Focus timer on a page                                        | ✅ ⁶⁷                                                   | ✅ ⁶⁷                         | ✅ ⁶⁷                  | —                                         | ✅ editor toolbar ⁶⁷              | ✅ once the session ends                         |
| F106 | MCP tool surface (`pikos mcp`)                               | ✅ ⁶⁸                                                   | ✅ same guards ⁶⁸             | ✅ ⁶⁸                  | ✅ `mcp` ⁶⁸                               | —                                 | ✅ same writer as the app                        |

⁵² Synced events are real pages, so they flow through `pages_fts` automatically. No origin
filtering anywhere in `search_pages_impl`; trashed pages never appear. A series' done clones
are `status = 'done'`, so extra same-title copies surface only under "Show completed". A
mirror's calendar-owned metadata is indexed too: the room and the attendee list live on
`page_sync`, so the reconciler projects them into `pages.mirror_search_text`. One column for
all of it, so a third field is a projection change and not a migration. Weighted like tags. The
projection is written only where the `page_sync` mirror columns are, and cleared where the link
is dropped without the page. A hit that lands only there quotes the projection as the row's
excerpt, so it highlights like a body match; the room and the attendees share one field, so a
hit carries its neighbours onto the row with it. Matching is FTS5 tokens, not substrings: the
query splits on runs of non-alphanumerics, the tokens are ANDed, and only the **last** one is a
prefix. So "meet ro" finds "meeting room" and "eeting" finds nothing. The affordance is
finish-the-word, not find-anywhere. The body column is the extracted `content_text`, never the
editor's stored JSON, so a query can't collide with mark-up. Ranking is bm25 over the five
columns at title 10, subtitle 5, tags 3, mirror metadata 3, body 1; 20 rows come back, and
completed matches are counted even when they're excluded, which is what lets "Show completed"
advertise a number before you ask. The CLI's `search --any` matches pages holding any of the
words, and falls back to it when no page holds them all; the app always needs every word.
`--after` takes the cursor a previous page of results printed.
⁵³ The Today predicate (`belongsToView`: `scheduledStart ≤ today`, open only) is origin-blind:
a past _synced one-off_ stays until ticked, agreeing with the daily summary's `overdue_count`.
A synced _series_ is listed at today's occurrence whenever it has one, so a series nobody has
ticked since the calendar was connected reads as today's meeting rather than as weeks overdue,
and the tick lands on the date shown. It stays one row: today's occurrence replaces the head's,
never joins it, and the days behind it are on the calendar rather than in the list. A native
series keeps funnelling to its head, which is the next thing due. Synced pages never appear in
Inbox: the reconciler always assigns their calendar folder.
⁵⁴ `pikos today` (`list_pages_today_impl`) computes the local day in Rust and reads the `pages`
denorm. The same set reaches the app and the CLI, with one difference in what a row is dated:
the denorm holds the head, so a lapsed synced series prints its head's date here while the app
shows it at today's occurrence (⁵³). `pikos list --due` is denorm-based too.
⁵⁵ A link is a `pageLink` node in the body that holds the target's page id, plus the title it
had when linked as a fallback, so a rename never breaks it. Typing `[[` opens a picker: recent
pages before anything is typed, then the pages whose titles match, never the open page itself
and never inside a code block. It links only a page that exists; there is no create-on-link.
The writer derives `pages.links`, the ids a body links to, from the body on every write, so the
app, the CLI and the phone can't disagree about it, and backlinks read that column. The page's
byline, after its tags, shows how many pages outside the trash link here, hidden at none, and
opens a list of them. A link can show text of its own, set and cleared from its right-click menu;
a rename of the target leaves that text alone. Search and the word count read a link as the text
it shows.
The CLI and MCP speak Markdown, so a link comes out of `read` as `[[Title]]` under the target's
current title, or `[[Title|text]]` when it shows text of its own, and either going in through `add`, `update --content` or MCP's `edit_page` and `write_page` links the page of
that title, matched without regard to case among pages outside the trash. A title no page has
stays text, and so does one several pages share, unless one of them is the page the body
already linked to, which is what keeps a link through a read and a write back. MCP's edit and
write tools name each title left as text in `unresolvedLinks`. The CLI has no
backlinks command. The Markdown export writes links the same way, and Markdown import reads them
back: a `[[title]]` links the one imported page of that title, else the one page already in the
workspace, and is otherwise kept as text and counted in the import's summary. The phone's editor shares the document schema, so it shows a
link under the title stored in it and keeps it through an edit, but a tap doesn't open it, and
it offers no `[[` and no backlink count.
⁵⁶ The UI's three exports are Markdown, **CSV** and a SQLite backup. There is no JSON
export, in the interface or behind it. Markdown/CSV read `pages` minus
trash (done included) and drop a live mirror the user never actioned, on the same ownership
predicate teardown uses (`sync::PAGE_OWNED_SQL`); an off-by-default "include synced calendar
events" toggle, shown only once a calendar folder exists, brings them back. Owned and detached
pages export either way, with no origin marker; a recurring series is one row, so it exports as
its head with its repeat rule. Its skipped, moved and completed dates stay behind, though each
completed one exports as the done page it became. Both carry the subtitle, status, priority, tags,
start and end, repeat rule, reminders and done time, and import reads each back; the CSV holds a
page's text without its formatting. A page set to no reminders, or to the day before, exports none
and imports with the default reminder, as neither has a form both importers read. Markdown copies
each image into `assets/` and points the page's link there, writes an Inbox page at the top level,
and keeps every line of a quote and two lists that touch
apart. The SQLite backup is `VACUUM INTO`: a full file copy including trash and the sync
bookkeeping tables (`page_sync`, cursors; credentials stay in the OS keychain — on Linux the
desktop's Secret Service, which a session without GNOME Keyring, KWallet or KeePassXC does not
have, and connecting says so rather than failing silently — never in the
DB).

One page exports on its own from its row menu, ⌘⇧E or the palette, to `~/Downloads`, and is
revealed in Finder. A page with no images is a lone `<title>.md`; one with images becomes a
`<title>/` directory holding the file and its `assets/`. Neither replaces an earlier export of
the same page: the name takes the first free numeral. It carries no folder, and it exports
whatever its origin, a live mirror included, because naming one page is the explicit action
the workspace export's toggle stands in for. The phone shares the same file from a page's menu,
zipped when it has images.

A stored part of a page's body that can't be read shows on the page as a code block of what was
saved, under a line saying so, and stays there through edits, exports and sync.

A Markdown export that can't include an image (not on this device, or it won't copy) or can't read
some of a page's text still finishes, and says how many images and which pages beside the result: in the
Settings row, the one-page notice, an alert after the phone's share sheet, and stderr or
`incomplete` in `--json` for the CLI.

Every builder lives in `pikos_db::export` (the `.ics` in `pikos_db::export_ics`), shared with
iOS, which writes each one into a temporary directory and hands it to the system share sheet,
the Markdown tree zipped. Where a file goes is platform-side: `~/Downloads` on the desktop, a
directory iOS empties itself on the phone, and the path `pikos export --out` names, which it
refuses if it already exists. The CLI shares the desktop's Markdown writer, images and all.
sqlx decodes a NULL SQLite column into `Ok("")` rather than an error, so an absent value must
not be read with `try_get::<String, _>(col).ok()`.
⁵⁷ Import matches folders **by name** but skips external-calendar folders when reusing
(`ImportProvider`): a vault folder named like a synced calendar gets a sibling _regular_ folder
with the same name (names carry no UNIQUE constraint) and the batch survives. A page from a Markdown
file keeps that file's path, vault folder included, in `pages.import_path`, which syncs; importing the
folder again skips a file whose page is here and not trashed, unless the preview's switch is off.
⁵⁸ Both summary counts enumerate a recurring page's rule over their window rather than reading
`pages.scheduled_start`, so a series whose head lapsed days ago still counts on each day it
yields. Skipped, completed, EXDATE'd and moved-away occurrences are excluded; a moved instance
counts at its new date off its override row; a synced series floors at its connect day; the
stale pre-rule anchor row counts for neither. `overdue_count` counts any open timed page from
the last 24 h regardless of origin. Both read a zoned synced event at the viewer's clock, as
Today does (¹⁴), so an evening meeting in another zone counts on the day it happens for you.

The two notifications treat a quiet window differently, which is why they are separate rows.
The **summary defers**. `should_fire_daily_summary` returns false while quiet and fires on
the first non-quiet tick after `summaryTime`, so a daytime focus block delays it rather than
losing it. A **per-reminder notification is dropped**: the tick returns before any `due_*`
query runs, and nothing catches up afterwards, because a fire instant is only ever matched
inside its own 60-second window. So an event whose lead lands inside quiet hours produces no
notification at all. It is not traceless: `notification_log.type` admits `'suppressed'`, and
the tick writes one of those rows so the history panel can render "silenced by quiet hours".
The vocabulary sits in `type` rather than `action` because
`action` records what the _user_ did with a notification and nothing was delivered to act on;
keeping them apart also leaves every dedup predicate (all of which read `type = 'reminder'`)
blind to these rows, so suppression stays bookkeeping and not a re-timing. Both halves still precede every query, so origin can't enter into it; no dedup row
is written either, leaving the reminder armed if the event is later moved to a non-quiet time.

Settings offers quiet hours on Linux, and on the Mac only to someone who already has them on, since
a Focus does the same there. A stored window goes on working either way.
A reminder due while macOS has notifications turned off for Pikos is handled the same way, as
`type = 'refused'`, rendered "Not shown: notifications are off for Pikos" with a link to the
system setting. Only an explicit denial counts; Linux and Windows have no authorization to read.

⁵⁹ The trash is a view in the page-list column, not a dialog: restoring several pages one at a
time is the normal case, and a modal makes that a sequence of reopenings. It is a smart view
id, so nothing can file a page into it. **Restore re-homes a page whose folder is still
deleted.** Deleting a folder soft-deletes its pages, so restoring one alone would return it
to a folder that is itself in the trash: not in the Inbox (`folder_id` is set), not in any
listed folder, invisible. Restore clears `folder_id`, matching what the trash row displays,
since that list resolves the folder name through a subquery that skips deleted folders.
Active mirrors keep their folder: the reconciler owns their placement.

The 30-day sweep (`purge_trashed_pages_older_than`) routes every eligible row through
`delete_page_impl` rather than issuing its own `DELETE`, so the trash inherits that path's
sync divert and the sweep reports how many rows it declined. An **active mirror is kept on
purpose**: destroying it would take its `page_sync` row by FK cascade, and with it the
tombstone suppressing the upstream event, so the next poll would re-create the page the user
deleted. A **detached page is kept by accident**. `delete_page_impl` diverts on
`EXISTS(page_sync …)`, any link row, while `sync::hard_delete_would_resurrect` reads
`sync_state <> 'detached'` and would let it go. The two predicates disagree and the broader
one is the one the sweep reaches, so detached pages never leave the trash.
⁶⁰ Operators parse in `@pikos/core` and narrow the same `PageFilter` the adapter already takes,
so they compose with the free-text term rather than replacing it, and every origin is matched
identically. `is:` reads status, never sync state. The CLI reaches the same filter through
**flags** (`--tag`, `--priority`, `--folder`, `--status`, `--query`, `--created` and
`--completed` with a day or a range, `--repeating`, `--has-reminders`), not the operator grammar: the operators are a
palette-input affordance, and `list` had typed flags before they existed. iOS runs the grammar
itself rather than a second one: `parseSearchQuery` is ported to `pikos-core::search` and graded
against the TypeScript over every query the TS suite exercises, at seven reference times because
`due:` reads a clock. `Workspace::search` then takes the same two paths the palette does — the
filter first, full-text search over the leftover words second, the two intersected — and holds
finished pages behind the same "Show completed" count unless `is:done` asks for them.
⁶¹ A leading `>` switches the palette from searching pages to running commands; the command
list is derived from the keyboard registry, so a shortcut and its palette entry cannot drift.
Commands act on the app, not on a page, so the origin columns don't apply.
⁶² `planMoveOverdueToToday` skips a locked (active-synced) page and a recurring one before
building the plan, counting each as `syncedKept` / `recurringKept` so the notice afterwards
names what it did not touch. There is no confirmation on either app — the move is reversible,
cheap and visible, and the undo is offered in that same notice. The skip is deliberate, not a
failed write. A synced page's schedule is calendar-owned, and a recurring head advances by its
own rule. iOS runs the identical planner (`pikos-core::overdue`, graded against the TypeScript
at seven reference times) from the Overdue section's own heading, and decides _which_ pages are
overdue in the workspace rather than from the list on screen: a list is as old as its last
refresh, and a bulk write keyed on a stale one moves pages the reader can no longer see.
⁶³ The `.ics` export shares `fetch_export_pages` with the CSV and Markdown exports, so it takes
the same `include_synced` toggle and the same ownership predicate (⁵⁶). A live mirror the user
never actioned is omitted unless the toggle is on. `VTIMEZONE` blocks are emitted for the zones
actually used, probed from the device zone rather than assumed.
⁶⁴ The history panel reads `notification_log` newest-first across every type, which the dedup
index cannot serve (it leads with `schedule_id`), so `idx_notif_log_fired_at` exists.
Origin never enters: the log keys on `page_id` / `schedule_id`.
A page deleted for good takes its rows with it, by a trigger on `pages`, so the
trash sweep, Delete Forever and the reconciler's own deletes all clear it; a page in the trash
keeps its rows.
⁶⁵ **macOS only.** `tauri-plugin-notification` exposes no desktop click callback at all, so
Linux and Windows reminders stay one-way; macOS works because Pikos already bypasses the plugin
there and its `UNUserNotificationCenter` delegate gets a real click callback. Routing is
durable rather than in-memory. The OS notification identifier _is_ the `notification_log` row
id, so a banner left overnight still opens the right page after a restart.
⁶⁶ `page_reminders.minutes_before` admits `-2` beside `-1`. Both
are anchor sentinels, not lead times: `-1` is "never remind for this page", `-2` is "the day
before, at 09:00 local". An all-day page has no start time for a minutes-before number to lead
off, so the scheduler resolves `-2` against the event's _date_. One row shape serves the UI,
the adapters, the CSV round-trip and the mock twin; a second column would have made every one
of them branch. The calendar popover offers the lead on all-day pages, synced included.
⁶⁷ A focus session is keyed by page id only, so origin is irrelevant. Timing a mirror is a Pikos-side annotation and
never touches the calendar-owned schedule. The 30-second floor and both duration formats moved to
`@pikos/core` and were ported to `pikos-core::focus`, graded against it — a phone saying "24 min"
where the desktop says "24 minutes" is drift nobody notices until both are on screen. The FFI
derives the duration from the two timestamps rather than taking it as an argument, so a caller
cannot report a length its own clock disagrees with; a backwards clock is short, not long. The
timing stays per-app and is never persisted mid-session, and on a phone the elapsed count is
recomputed from the start instant rather than incremented, because the tick stops the moment the
app is backgrounded.

## 9. Upstream events & sync accounts

§1–§8 are user gestures; this section is the other direction. What the
reconciler does when the _provider_ changes something, and the account-level operations in
the Calendar Sync panel. Origin columns don't fit account ops, so that table is per
provider.

| #    | Upstream event arrives                                          | Native | Synced                                                                          | Detached    | CLI | iOS                              | iCloud                                  |
| ---- | --------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------- | ----------- | --- | -------------------------------- | --------------------------------------- |
| F107 | Edit (title / time / location)                                  | —      | ✅ mirror updates in place ⁶⁹                                                   | — frozen ⁷⁰ | —   | ✅ on the next manual sync       | — each device polls its own             |
| F108 | Rewrite of a series' rule                                       | —      | ✅ completed/skip sets survive ⁷¹                                               | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F109 | Cancel of one instance                                          | —      | ✅ EXDATE — the slot empties ⁷²                                                 | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F110 | Delete of the event / series                                    | —      | ⚠️ detach if owned, else hard-delete ⁷²                                         | — ⁷⁰        | —   | ⚠️ same, on the next manual sync | ⚠️ an owned page detaches, then travels |
| F111 | A series that ended before the sync window, a week back         | —      | ✅ not mirrored; one already stored goes on the next pass as a delete would ⁷²  | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F122 | A one-off over before the sync window, sent by a resumed cursor | —      | ✅ no new page; one already stored still updates ⁷²                             | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F123 | A series edited "this and following"                            | —      | ✅ ticks and skips from that day on follow the rest, when it keeps the title ⁷¹ | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F112 | A copy of one instance at its own time                          | —      | ✅ no override row, so one block ⁴⁴                                             | — ⁷⁰        | —   | ✅ same                          | — each device polls its own             |
| F113 | Description change                                              | —      | ⚠️ silent refresh vs notice ⁷³                                                  | — ⁷⁰        | —   | ⚠️ same                          | — each device polls its own             |

⁶⁸ `pikos mcp` speaks Model Context Protocol on stdio so an agent can drive the workspace:
search / read / list / create pages, edit a page's text in place (find-and-replace or a whole
section) or replace it over the version read, update a page's details, set status, complete (one occurrence of a
calendar series), skip, unskip or move an occurrence, delete, restore, list the trash and the
tags, plus reminders and folders (create, rename, trash, restore). A page body goes in and
comes out as Markdown. Every tool routes through the same `pikos-db` writer the CLI and the
desktop share, so the origin guards hold unchanged. An agent can no more retitle a live mirror
than the editor can. It is the CLI's surface rather than a second one: it draws no virtual
occurrences and has no notification runtime.
⁶⁹ Reconciler-only, mirror fields only. Body, tags and reminders are user-layer and never
touched. A poll with an unchanged etag writes nothing at all (no `updated_at` churn).
⁷⁰ A detached page is no longer tracked: nothing updates it until a calendar re-enable re-links
it by `ical_uid`, and then the provider's values win, which the re-enable toggle confirms first
when the calendar has detached pages waiting.
⁷¹ The rule is calendar-owned and rewritten wholesale; completions and skips live in Pikos-side
sets keyed by page, so they survive. On a Google master-only delta, stored exdates and override
rows carry across only while the pattern is unchanged. A pattern change drops them deliberately
(they key to dates the old rule yielded). An edit "this and following" ends the series and starts
a new event for the rest, and neither provider links the two. So the rest is recognised as the
series in the same calendar under the same title that starts first after the old one ends, and
each tick or skip past that end, on a day the rest repeats on, moves to it. One the edit moved to
another day stays where it was made. A rest renamed in the same edit isn't recognised, and its
ticks stay on the ended page.
⁷² The wire shape is identical for "one instance cancelled" and "event deleted"; the recurrence
ref discriminates (`RECURRENCE-ID` / `recurringEventId` present → EXDATE on the series; absent
→ lifecycle removal). Ownership = completed, `user_modified`, or user content: owned detaches
in place, a bare mirror hard-deletes. Neither provider's incremental cursor is windowed, so
after a long gap a resumed one can send events of any age that changed upstream. A one-off
over before the window gets no page from an incremental pass. A full enumerate's own query is
windowed already.
⁷³ A Google description saved as HTML reads as the text Google shows for it; plain text is
kept as written. Each web address in a seeded body is a link. A seeded body the user never
edited refreshes silently (hash match on `content_text`); an
edited one gets a "calendar description changed" notice, the new text parked in
`pending_description`. Never overwritten. The notice resolves two ways, both clearing the
column via `clear_pending_description`: **Append** adds the parked text to the end of the body
through the editor's own insert path, **Dismiss** drops it. There is deliberately no replace
action, and dismiss is final. The next upstream change raises a fresh notice.
Neither re-seeds `seeded_description_hash`: resolving
a notice is not a re-seed, and re-stamping it would make the _following_ change overwrite the
body silently.

| #    | Account operation                      | CalDAV                                                      | Google                                    | iOS                                   | iCloud                                                 |
| ---- | -------------------------------------- | ----------------------------------------------------------- | ----------------------------------------- | ------------------------------------- | ------------------------------------------------------ |
| F114 | Connect                                | ✅ app password; discovery validates first                  | ✅ OAuth PKCE loopback ⁷⁴                 | ⚠️ CalDAV only                        | 🚫 accounts stay on the device                         |
| F115 | Reconnect the same account             | ✅ reuses the row, re-links dormant pages ⁷⁵                | ✅ same ⁷⁵                                | ⚠️ CalDAV only                        | 🚫 same                                                |
| F116 | Disconnect                             | ⚠️ teardown per calendar, then dormant ⁷⁶                   | ⚠️ same + token revoke ⁷⁶                 | ✅ either provider                    | ⚠️ detached pages join                                 |
| F117 | Manual resync ("Sync now")             | ✅ incremental poll from the stored cursor ⁷⁷               | ✅ same; `410 Gone` → full re-enumerate   | ✅ only when asked                    | — per device                                           |
| F118 | Full refresh ("Refresh from calendar") | ✅ re-enumerates + re-arms the deletion sweep ⁷⁷            | ⚠️ re-enumerates, sweep stays disarmed ⁷⁷ | ✅ same                               | — per device                                           |
| F119 | Credentials expire / rotate            | ⚠️ banner + badge, polling stops ⁷⁸                         | ⚠️ same ⁷⁸                                | ⚠️ badge shown; repair is CalDAV only | — per device                                           |
| F120 | Offline / unreachable                  | ✅ stale dot, cursor kept, retries; banner after an hour ⁷⁸ | ✅ same; rate limits map here too         | ✅ reported, nothing changed          | — per device                                           |
| F121 | Delete all data                        | ✅ keychain cleared, dormant swept                          | ✅ same + grant revoked ⁷⁹                | ✅ Settings, same wipe ⁷⁹             | ⚠️ this device leaves sync; the others keep everything |

⁷⁴ Needs build-time client credentials (`option_env!`). Without them the Google option is
disabled with "Not available in this build". Google's granular consent can withhold a scope;
connect then fails with "scopes withheld" rather than syncing empty calendars.
⁷⁵ Identity is `provider` + `display_name` (CalDAV's derived from username + host; Google's is
the primary calendar id, i.e. the signed-in email). Matching prefers a live row, so
reconnecting an active account reuses it instead of duplicating (Google's constant fallback
name can collide).
⁷⁶ Disconnect runs the per-calendar teardown (⁴⁹: mirrors delete, owned pages detach, folder
de-flags or deletes), marks the account dormant, and deletes its keychain entry. Revoke and
keychain delete are best-effort. An unreachable provider never blocks disconnecting.
⁷⁷ Two different polls, split into the two rows above. "Sync now" runs exactly what a
background pass runs, so with a cursor stored it cannot repair a drifted mirror. "Refresh from
calendar" clears `sync_token` + `ctag` first, which is what forces the re-enumerate, and for
CalDAV that arms the `authoritative_from` sweep. The only path that removes a mirror whose
event was deleted upstream while nothing was polling. A Google backfill still sets no
`authoritative_from`, so its refresh catches only deletions Google itself reports as `status:
cancelled`. Neither action tears anything down (unchanged etag → no write), and `fullResync`
stays false on a refresh: the engine reserves that flag for a cursor the
_provider_ rejected.
⁷⁸ A dead credential is a state, not an error: the badge shows and the sync cursor survives.
The account **stops being polled**. `load_accounts` selects `WHERE reconnect_needed = 0`, so
the background pass skips it outright rather than spending a 401 per pass. "Sync now" runs
regardless of the flag and clears it on the first clean sync, so a manual retry is what takes
the badge down. On the desktop a banner over the editor and the calendar names the account,
with Reconnect, from the moment the flag is set; it also shows for a calendar a sync pass has
failed to update for over an hour, with Try again. Hiding it lasts until the app next opens. A
reminder from either kind of calendar still fires, with "Calendar not syncing, so this may have
changed" under its time. The log records the flag being set and cleared.
⁷⁹ `release_all_credentials` runs before the wipe, dormant accounts included. Their ids are the
keychain keys and the rows are about to go. The dev-only `reset_db` goes through the same path,
so it sweeps dormant rows too. iOS runs the same two steps from Settings, and the disconnect half is best-effort on purpose: a
server that will not answer must not be able to stop somebody wiping their own device, so a
failure there is logged past and the local rows go either way. The deletes themselves are shared
(`pikos_db::export::reset_workspace`).

---

## Maintenance

- A row's number in the first column is permanent. A new row takes the next free number
  wherever it sits, and a deleted row's number is never reused, because the desktop screen
  tour cites rows by it. `python3 scripts/matrix_rows.py` fails on a row with no number, a
  number used twice, or a tour citing one that is gone.
- Add a row when a new user-facing operation lands; add the origin columns' behavior in the
  same session, not later. A blank cell reads as "works everywhere", which is how most of
  the defects this table has caught got in.
- Cite the guard by name, never a line number. Line anchors drift silently; a named
  function either exists or doesn't.
- Run `python3 scripts/check-doc-footnotes.py` after touching a footnote. Markers are
  sequential by first appearance, so inserting a section renumbers everything after it,
  the one edit here that's too error-prone to verify by eye. Two ways to trip it without
  adding a footnote at all: citing an existing marker from a **new row above** its current
  first reference, and citing a **higher-numbered** footnote from inside a lower-numbered
  one. Reference the section instead, or renumber the pair.
- This file is the _what_, per origin and surface. The _why_ lives elsewhere:
  [`time-handling.md`](./time-handling.md) for float vs absolute, and
  [`glossary.md`](./glossary.md) for the vocabulary every row assumes.
- The iCloud column's cells cover native and detached pages; a live mirror never syncs, so no
  cell repeats that.
- `○` means the affordance does not exist on that surface, which is different from 🚫. The
  difference is the whole value of the column: a gap invites work, a refusal does not.
