//! One occurrence of a repeating page: tick it off, skip it, bring it back, move it, or
//! reopen it once done.
//!
//! An occurrence is named by its series and the date the rule gives it. Each write checks
//! that date against the rule first, so the refusal names the page and the day.

use pikos_db::{
    complete_recurring_page_impl, get_page, get_recurrence_rule_impl, list_pages_window,
    oldest_open_for_page, reschedule_virtual_occurrence_impl, skip_recurring_page_impl,
    uncomplete_recurring_occurrence_impl, undo_skip_occurrence_impl, viewer_wall_clock,
    CompleteRecurringInput, Page, PageOrder, PageRecurrenceRule, RescheduleVirtualInput,
    RescheduleVirtualResult, SkipOccurrenceInput, UncompleteRecurringInput,
};
use pikos_recurrence::{occurrences_in_window, Occurrence};
use sqlx::SqlitePool;

use crate::error::{classify, CliError};
use crate::ops::require_page;
use crate::schedule::{resolve_schedule_change, shape_of, Shape};
use crate::write::local_tz;

async fn require_series(
    pool: &SqlitePool,
    id: &str,
) -> Result<(Page, PageRecurrenceRule), CliError> {
    let page = require_page(pool, id).await?;
    let rule = get_recurrence_rule_impl(pool, id)
        .await
        .map_err(classify)?
        .ok_or_else(|| CliError::conflict("This page doesn't repeat — update --due moves it."))?;
    Ok((page, rule))
}

/// The occurrence the rule gives `day`. A date the series moved away or removed counts as
/// none, so a second move of the same date is refused rather than cloned twice.
fn occurrence_on(
    page: &Page,
    rule: &PageRecurrenceRule,
    day: &str,
) -> Result<Occurrence, CliError> {
    if shape_of(day) != Some(Shape::AllDay) {
        return Err(CliError::usage(format!(
            "an occurrence is named by its date, YYYY-MM-DD (got \"{day}\")"
        )));
    }
    let found = occurrences_in_window(
        &rule.rrule,
        &rule.scheduled_start,
        rule.scheduled_end.as_deref(),
        &format!("{day}T00:00:00"),
        &format!("{day}T23:59:59"),
        &rule.rrule_exdates,
    )
    .map_err(|e| {
        CliError::conflict(format!(
            "This page's repeat rule can't be read here ({e}). Change it in the Pikos app."
        ))
    })?;
    found
        .into_iter()
        .find(|o| o.original_date == day)
        .ok_or_else(|| {
            CliError::usage(format!(
                "\"{}\" doesn't repeat on {day}, or that occurrence was moved.",
                page.title
            ))
        })
}

fn is_completed(page: &Page, day: &str) -> bool {
    page.completed_occurrences
        .as_ref()
        .is_some_and(|done| done.contains_key(day))
}

fn is_skipped(page: &Page, day: &str) -> bool {
    page.skipped_occurrences
        .as_ref()
        .is_some_and(|skipped| skipped.iter().any(|d| d == day))
}

/// Whether `day` was let go through [`skip`], which leaves a skipped page in its place, rather
/// than ticked off or deleted.
async fn is_skipped_page(pool: &SqlitePool, page: &Page, day: &str) -> Result<bool, CliError> {
    let closed_page = page
        .completed_occurrences
        .as_ref()
        .and_then(|closed| closed.get(day));
    let Some(id) = closed_page else {
        return Ok(false);
    };

    let closed = get_page(pool, id).await.map_err(classify)?;
    Ok(closed.is_some_and(|p| p.status == "skipped"))
}

/// The writer can't find the occurrence itself, because the head of a synced series is
/// kept on the calendar's clock; it takes the occurrence's start on the viewer's, as the
/// app hands it from the ticked block.
pub async fn complete_synced(
    pool: &SqlitePool,
    page: &Page,
    day: Option<&str>,
) -> Result<Page, CliError> {
    let (_, rule) = require_series(pool, &page.id).await?;
    let occurrence = match day {
        Some(day) => {
            let occurrence = occurrence_on(page, &rule, day)?;
            if is_skipped(page, day) || is_skipped_page(pool, page, day).await? {
                return Err(CliError::conflict(format!(
                    "{day} was skipped — `pikos occurrence unskip` brings it back first."
                )));
            }
            if is_completed(page, day) {
                return require_page(pool, &page.id).await;
            }
            ensure_since_connected(page, day)?;
            occurrence
        }
        None => oldest_open(pool, page).await?,
    };
    complete_recurring_page_impl(pool, close_input(page, occurrence))
        .await
        .map_err(classify)?;
    require_page(pool, &page.id).await
}

fn ensure_since_connected(page: &Page, day: &str) -> Result<(), CliError> {
    let is_before_connected = page
        .synced_since
        .as_deref()
        .is_some_and(|since| day < since);
    if is_before_connected {
        return Err(CliError::conflict(format!(
            "{day} is before this calendar was connected, so Pikos never showed it."
        )));
    }

    Ok(())
}

async fn oldest_open(pool: &SqlitePool, page: &Page) -> Result<Occurrence, CliError> {
    oldest_open_for_page(pool, &page.id)
        .await
        .map_err(classify)?
        .ok_or_else(|| CliError::conflict("Every occurrence of this event is already done."))
}

/// A page made in Pikos keeps its times as written; a calendar's are read on the viewer's clock.
fn close_input(page: &Page, occurrence: Occurrence) -> CompleteRecurringInput {
    let zone = page
        .timezone
        .as_deref()
        .filter(|_| page.sync_state.is_some());

    CompleteRecurringInput {
        page_id: page.id.clone(),
        occurrence_date: Some(occurrence.original_date.clone()),
        scheduled_start: Some(viewer_wall_clock(&occurrence.scheduled_start, zone)),
        scheduled_end: occurrence
            .scheduled_end
            .as_deref()
            .map(|end| viewer_wall_clock(end, zone)),
        expected_occurrence_date: Some(occurrence.original_date),
    }
}

/// Skips the oldest open occurrence of a series, the one `done` would tick off.
pub async fn skip_oldest(pool: &SqlitePool, page: &Page) -> Result<Page, CliError> {
    let occurrence = oldest_open(pool, page).await?;
    skip_recurring_page_impl(pool, close_input(page, occurrence))
        .await
        .map_err(classify)?;
    require_page(pool, &page.id).await
}

/// Skip one occurrence, as the calendar's Skip does. Skipping it twice is harmless.
pub async fn skip(pool: &SqlitePool, id: &str, day: &str) -> Result<Page, CliError> {
    let (page, rule) = require_series(pool, id).await?;
    let occurrence = occurrence_on(&page, &rule, day)?;
    if is_skipped_page(pool, &page, day).await? {
        return Ok(page);
    }
    if is_completed(&page, day) {
        return Err(CliError::conflict(format!(
            "{day} is already done — reopen it with `pikos status <its page id> not_started` first."
        )));
    }
    ensure_since_connected(&page, day)?;
    skip_recurring_page_impl(pool, close_input(&page, occurrence))
        .await
        .map_err(classify)?;
    require_page(pool, id).await
}

/// Brings back a date that was skipped, or one deleted from its series.
pub async fn unskip(pool: &SqlitePool, id: &str, day: &str) -> Result<Page, CliError> {
    let (page, _) = require_series(pool, id).await?;
    if is_skipped_page(pool, &page, day).await? {
        uncomplete_recurring_occurrence_impl(
            pool,
            UncompleteRecurringInput {
                page_id: id.to_string(),
                occurrence_date: day.to_string(),
            },
        )
        .await
        .map_err(classify)?;
        return require_page(pool, id).await;
    }
    if !is_skipped(&page, day) {
        return Err(CliError::usage(format!(
            "{day} isn't skipped on \"{}\".",
            page.title
        )));
    }
    undo_skip_occurrence_impl(
        pool,
        SkipOccurrenceInput {
            page_id: id.to_string(),
            occurrence_date: day.to_string(),
        },
    )
    .await
    .map_err(classify)?;
    require_page(pool, id).await
}

pub async fn move_occurrence(
    pool: &SqlitePool,
    id: &str,
    day: &str,
    due: Option<&str>,
    all_day: Option<&str>,
    end: Option<&str>,
) -> Result<RescheduleVirtualResult, CliError> {
    let (page, rule) = require_series(pool, id).await?;
    if page.schedule_locked {
        return Err(CliError::conflict(
            "This event comes from a connected calendar — move it in the calendar.",
        ));
    }
    let occurrence = occurrence_on(&page, &rule, day)?;
    if is_completed(&page, day) || is_skipped(&page, day) {
        return Err(CliError::conflict(format!(
            "{day} is already done or skipped, so there is nothing to move."
        )));
    }
    if due.is_none() && all_day.is_none() {
        return Err(CliError::usage(
            "say where it goes with --due or --all-day.",
        ));
    }
    let change = resolve_schedule_change(
        Some((
            occurrence.scheduled_start.as_str(),
            occurrence.scheduled_end.as_deref(),
        )),
        due,
        all_day,
        end,
    )?
    .expect("a destination was checked above");
    reschedule_virtual_occurrence_impl(
        pool,
        RescheduleVirtualInput {
            rule_id: rule.id,
            original_date: day.to_string(),
            scheduled_start: change.start,
            scheduled_end: change.end,
            timezone: local_tz(),
        },
    )
    .await
    .map_err(classify)
}

/// The series and date `page` is the done or skipped copy of, or `None` when it isn't one.
pub async fn completed_occurrence_of(
    pool: &SqlitePool,
    page: &Page,
) -> Result<Option<(String, String)>, CliError> {
    let series = list_pages_window(
        pool,
        None,
        &pikos_db::ListExtras {
            recurring: true,
            ..Default::default()
        },
        PageOrder::SortOrder,
        None,
    )
    .await
    .map_err(classify)?;
    Ok(series.into_iter().find_map(|s| {
        let day = s
            .completed_occurrences
            .as_ref()?
            .iter()
            .find(|(_, clone)| **clone == page.id)?
            .0
            .clone();
        Some((s.id, day))
    }))
}

/// Unchecks as the app does; flipping the status would leave the series counting that
/// date as closed. `None`: not a series' copy.
pub async fn reopen_occurrence(pool: &SqlitePool, page: &Page) -> Result<Option<Page>, CliError> {
    let Some((series_id, day)) = completed_occurrence_of(pool, page).await? else {
        return Ok(None);
    };
    uncomplete_recurring_occurrence_impl(
        pool,
        UncompleteRecurringInput {
            page_id: series_id.clone(),
            occurrence_date: day,
        },
    )
    .await
    .map_err(classify)?;
    Ok(Some(require_page(pool, &series_id).await?))
}
