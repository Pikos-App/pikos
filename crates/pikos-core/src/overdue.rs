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
//! page comes along with its series caught up to today, as [`plan_series_catch_up`] says. The
//! TypeScript needs `addDays` because a JavaScript `Date` is an instant, so adding
//! 7 × 86,400 seconds across a DST change moves the wall clock. `NaiveDateTime` has no zone,
//! so `Duration::days` is for legibility here, not DST safety.

use chrono::Duration;
use pikos_recurrence::RecurrenceError;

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
    /// Its series is caught up rather than its date written: see [`plan_series_catch_up`].
    pub is_recurring: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OverdueMovePlan {
    pub moves: Vec<OverdueMove>,
    pub synced_kept: u32,
}

/// A repeating page and its rule, as far as which of its dates are open goes.
#[derive(Debug, Clone, Copy)]
pub struct OpenSeries<'a> {
    pub head_start: &'a str,
    pub rrule: &'a str,
    pub rule_start: &'a str,
    /// Dates out of the series: the rule's exclusions, completed and skipped dates, and the
    /// dates a synced-origin series moved. Matched by day.
    pub excluded: &'a [String],
    /// When a synced series was connected. Its earlier dates are the calendar's history.
    pub synced_since: Option<&'a str>,
}

/// How Move to today takes a repeating page along: the page lands on today and the series skips
/// every other date it missed, so nothing of it is left in Overdue, Today shows it once, and the
/// series goes on from its first date after today.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SeriesCatchUp {
    /// The series has an open date today, so skipping the dates before it lands the page there
    /// with no copy made. Otherwise the overdue date moves to today as a copy of the page.
    pub lands_on_series_date: bool,
    /// Open dates before today, bar a date the copy takes.
    pub skip_dates: Vec<String>,
}

/// The series' open dates from its head's day up to, not including, the day `before`.
pub fn open_series_dates(
    series: &OpenSeries<'_>,
    before: &str,
) -> Result<Vec<String>, RecurrenceError> {
    let (Some(head_day), Some(end)) = (
        parse_local_iso(day_key(series.head_start)),
        parse_local_iso(day_key(before)),
    ) else {
        return Ok(Vec::new());
    };

    let excluded: Vec<String> = series
        .excluded
        .iter()
        .map(|date| day_key(date).to_string())
        .collect();
    // The window is exclusive at both ends, and an all-day head sits on its midnight.
    let from = head_day - Duration::milliseconds(1);
    let dates = pikos_recurrence::missed_occurrences_between(
        series.rrule,
        series.rule_start,
        &format_local_iso(&from),
        &format_local_iso(&end),
        &excluded,
    )?;
    let floor = series.synced_since.map(day_key);

    Ok(dates
        .into_iter()
        .filter(|date| floor.is_none_or(|since| date.as_str() >= since))
        .collect())
}

/// Plan how an overdue series catches up to `today`.
pub fn plan_series_catch_up(
    series: &OpenSeries<'_>,
    today: &str,
) -> Result<SeriesCatchUp, RecurrenceError> {
    let Some(tomorrow) = shift_by_days(day_key(today), 1) else {
        return Ok(SeriesCatchUp::default());
    };

    let open = open_series_dates(series, &tomorrow)?;
    let head_day = day_key(series.head_start);
    let lands_on_series_date = open.iter().any(|date| date == today);
    let skip_dates = open
        .into_iter()
        .filter(|date| date.as_str() < today && (lands_on_series_date || date != head_day))
        .collect();

    Ok(SeriesCatchUp {
        lands_on_series_date,
        skip_dates,
    })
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
