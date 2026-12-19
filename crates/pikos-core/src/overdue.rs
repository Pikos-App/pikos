//! Clearing the backlog: what moving the Overdue section onto today means.
//!
//! Deciding what moves and where it lands is date arithmetic with no I/O, so it lives here.
//! The caller runs the resulting list through the ordinary one-page schedule write, so a bulk
//! move gets the same validation and refusals as single reschedules.
//!
//! A synced mirror stays where it is, and is reported rather than skipped: the calendar owns its
//! schedule, and the write is refused.
//!
//! Everything else shifts by a whole number of days, keeping its wall-clock shape. A repeating
//! page moves only its overdue date, which leaves the series as a page of its own. The
//! TypeScript needs `addDays` because a JavaScript `Date` is an instant, so adding
//! 7 × 86,400 seconds across a DST change moves the wall clock. `NaiveDateTime` has no zone,
//! so `Duration::days` is for legibility here, not DST safety.

use chrono::Duration;

use crate::dates::{format_date_only, format_local_iso, is_all_day_iso, parse_local_iso};
use crate::views::day_key;

/// What the planner needs to know about one page, borrowed. See
/// [`crate::views::group_today`] for why it is not a page type.
#[derive(Debug, Clone, Copy)]
pub struct OverdueRow<'a> {
    pub id: &'a str,
    pub scheduled_start: Option<&'a str>,
    pub scheduled_end: Option<&'a str>,
    pub is_recurring: bool,
    pub schedule_locked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OverdueMove {
    pub page_id: String,
    pub start: String,
    pub end: Option<String>,
    /// What it was, so one undo puts the batch back.
    pub previous_start: String,
    pub previous_end: Option<String>,
    /// Only `previous_start`'s date moves, through the one-date write. Undo leaves it: the date
    /// became a page of its own, which putting back would delete.
    pub is_recurring: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OverdueMovePlan {
    pub moves: Vec<OverdueMove>,
    pub synced_kept: u32,
}

/// Shift an ISO schedule string by whole days, keeping its all-day/timed shape.
///
/// An all-day page formatted through `format_local_iso` would come back as a timed page at 00:00.
fn shift_by_days(iso: &str, days: i64) -> Option<String> {
    let shifted = parse_local_iso(iso)? + Duration::days(days);
    Some(if is_all_day_iso(iso) {
        format_date_only(&shifted)
    } else {
        format_local_iso(&shifted)
    })
}

/// Plan the move for the pages currently in the Overdue section.
///
/// A page already dated today (a timed 9:00 read at 14:00) is neither moved nor counted as
/// kept: reporting it as left behind would read as a refusal.
pub fn plan_move_overdue_to_today(pages: &[OverdueRow<'_>], today: &str) -> OverdueMovePlan {
    let mut plan = OverdueMovePlan::default();
    let Some(today_date) = parse_local_iso(today) else {
        return plan;
    };

    for page in pages {
        let Some(start) = page.scheduled_start else {
            continue;
        };
        if page.schedule_locked {
            plan.synced_kept += 1;
            continue;
        }
        let Some(from) = parse_local_iso(day_key(start)) else {
            continue;
        };
        let shift = (today_date.date() - from.date()).num_days();
        if shift <= 0 {
            continue;
        }
        let (Some(moved_start), moved_end) = (
            shift_by_days(start, shift),
            page.scheduled_end.and_then(|end| shift_by_days(end, shift)),
        ) else {
            continue;
        };
        plan.moves.push(OverdueMove {
            page_id: page.id.to_string(),
            start: moved_start,
            end: moved_end,
            previous_start: start.to_string(),
            previous_end: page.scheduled_end.map(str::to_string),
            is_recurring: page.is_recurring,
        });
    }

    plan
}

/// The sentence shown after the move, shared so both apps say the same way that a repeating
/// page came along and that something stayed behind ("Moved 4 pages to today, including 1
/// repeating page. Left 2 pages set by a synced calendar").
pub fn move_overdue_to_today_label(plan: &OverdueMovePlan) -> String {
    let moved = moved_sentence(&plan.moves);

    if plan.synced_kept == 0 {
        return moved;
    }

    format!(
        "{moved}. Left {} set by a synced calendar",
        count_pages(plan.synced_kept as usize, "")
    )
}

fn moved_sentence(moves: &[OverdueMove]) -> String {
    if moves.is_empty() {
        return "Nothing to move".to_string();
    }

    let repeating = moves.iter().filter(|m| m.is_recurring).count();
    if repeating == 0 {
        return format!("Moved {} to today", count_pages(moves.len(), ""));
    }
    if repeating == moves.len() {
        return format!("Moved {} to today", count_pages(repeating, "repeating "));
    }

    format!(
        "Moved {} to today, including {}",
        count_pages(moves.len(), ""),
        count_pages(repeating, "repeating ")
    )
}

fn count_pages(count: usize, kind: &str) -> String {
    format!(
        "{count} {kind}{}",
        if count == 1 { "page" } else { "pages" }
    )
}
