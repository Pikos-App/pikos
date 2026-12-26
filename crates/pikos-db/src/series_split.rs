//! "This and following": a repeating page's series split in two at a date moved with that answer.

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};

use super::{insert_head_clone_tx, page_row_select, CloneSpec, Page, PageRow, PageSummary};
use super::{PageSummaryRow, SUMMARY_COLUMNS, SYNC_DERIVED_SELECT};
use crate::error::{AppError, AppResult};
use crate::now_iso;
use crate::schedules::PageRecurrenceRule;

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct SplitSeriesInput {
    pub rule_id: String,
    /// The day the moved date fell on before the move (YYYY-MM-DD).
    pub original_date: String,
    /// Where the moved date goes, which is where the rest of the series starts.
    pub scheduled_start: String,
    #[serde(default)]
    pub scheduled_end: Option<String>,
    pub timezone: String,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, optional_fields = nullable)]
pub struct SplitSeriesResult {
    /// The head of the new series, which repeats from the moved date.
    pub page: PageSummary,
    pub rest_rule: PageRecurrenceRule,
    /// The original series' rule, now ending the day before the split.
    pub ended_rule: PageRecurrenceRule,
}

/// Splits a series made in Pikos at one of its later dates, in one transaction:
///
/// 1. The original rule ends the day before the split, keeping its page and everything before.
/// 2. A new page, a copy of the head with its body, tags and reminders, repeats from the moved
///    date by the same rule, realigned to a new weekday the way a moved series is.
/// 3. Dates from the split on that were ticked, skipped or moved out carry over to the new
///    series where it has the same date, so no date comes back open.
///
/// The split falls on the earlier of the original date and the moved one, so a date moved
/// back a day doesn't leave both series on that day. A split on or before the series' first
/// date is refused, since All dates does that. A calendar's series is refused too: its dates
/// belong to the calendar, which has its own "this and following".
pub async fn split_series_impl(
    pool: &sqlx::SqlitePool,
    data: SplitSeriesInput,
) -> AppResult<SplitSeriesResult> {
    let new_page_id = crate::tx::retry_on_busy(|| split_series_once(pool, &data)).await?;

    let page_row = sqlx::query_as::<_, PageSummaryRow>(sqlx::AssertSqlSafe(format!(
        // sql-ok: SUMMARY_COLUMNS is a compile-time constant
        "SELECT {SUMMARY_COLUMNS}{SYNC_DERIVED_SELECT} FROM pages WHERE id = ?"
    )))
    .bind(&new_page_id)
    .fetch_one(pool)
    .await?;
    let page = PageSummary::from(page_row);

    let rest_rule = crate::schedules::get_recurrence_rule_impl(pool, &page.id)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Recurrence rule of page {}", page.id)))?;
    let ended_rule = crate::schedules::fetch_rule(pool, &data.rule_id).await?;

    Ok(SplitSeriesResult {
        page,
        rest_rule,
        ended_rule,
    })
}

struct StoredRule {
    page_id: String,
    rrule: String,
    scheduled_start: String,
    exdates: Vec<String>,
}

async fn split_series_once(pool: &sqlx::SqlitePool, data: &SplitSeriesInput) -> AppResult<String> {
    let now = now_iso();
    let new_page_id = crate::fresh::id();

    let mut tx = pool.begin().await?;

    let rule = stored_rule(&mut tx, &data.rule_id).await?;
    let head = live_head(&mut tx, &rule.page_id).await?;

    if head.sync_state.is_some() {
        return Err(AppError::Invalid(
            "This series came from a calendar, so change it there.".to_string(),
        ));
    }

    let split_day = split_day(&data.original_date, &data.scheduled_start)?;
    let series_starts = day_of(&rule.scheduled_start)?;

    if split_day <= series_starts {
        return Err(AppError::Invalid(
            "That’s the series’ first date, so All dates moves it.".to_string(),
        ));
    }

    let halves = pikos_recurrence::split_rule(&rule.rrule, &rule.scheduled_start, split_day);
    let moved = pikos_recurrence::resolve_anchor_move(
        &halves.rest,
        &data.scheduled_start,
        data.scheduled_end.as_deref(),
    );
    let rest_rrule = moved.rrule.unwrap_or(halves.rest);

    sqlx::query("UPDATE page_recurrence_rules SET rrule = ? WHERE id = ?")
        .bind(&halves.ended)
        .bind(&data.rule_id)
        .execute(&mut *tx)
        .await?;

    insert_head_clone_tx(
        &mut tx,
        &head,
        CloneSpec {
            clone_id: &new_page_id,
            status: "not_started",
            completed_at: None,
            scheduled_start: None,
            scheduled_end: None,
            timezone: None,
        },
        &now,
    )
    .await?;
    copy_reminders(&mut tx, &head.id, &new_page_id, &now).await?;

    let from_split: Vec<String> = rule
        .exdates
        .iter()
        .filter(|date| date.get(..10).unwrap_or(date) >= split_day.to_string().as_str())
        .cloned()
        .collect();
    sqlx::query(
        "INSERT INTO page_recurrence_rules
         (id, page_id, rrule, rrule_exdates, scheduled_start, scheduled_end, timezone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(crate::fresh::id())
    .bind(&new_page_id)
    .bind(&rest_rrule)
    .bind(serde_json::to_string(&from_split)?)
    .bind(&moved.start)
    .bind(&moved.end)
    .bind(&data.timezone)
    .bind(&now)
    .execute(&mut *tx)
    .await?;

    let rest = RestSeries {
        page_id: &new_page_id,
        rrule: &rest_rrule,
        start: &moved.start,
    };
    carry_resolved_dates(&mut tx, &head.id, split_day, &rest).await?;

    crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &head.id).await?;
    crate::recurrence_derive::recompute_recurring_schedule(&mut tx, &new_page_id).await?;

    tx.commit().await?;
    Ok(new_page_id)
}

async fn stored_rule(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    rule_id: &str,
) -> AppResult<StoredRule> {
    let (page_id, rrule, scheduled_start, exdates): (String, String, String, String) =
        sqlx::query_as(
            "SELECT page_id, rrule, scheduled_start, rrule_exdates
             FROM page_recurrence_rules WHERE id = ?",
        )
        .bind(rule_id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Recurrence rule not found: {rule_id}")))?;

    Ok(StoredRule {
        exdates: crate::schedules::stored_exdates(rule_id, &exdates)?,
        page_id,
        rrule,
        scheduled_start,
    })
}

/// The series' page, refused once trashed so a split can't bring its content back as a page.
async fn live_head(tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>, page_id: &str) -> AppResult<Page> {
    // sql-ok: page_row_select is built from compile-time constants
    sqlx::query_as::<_, PageRow>(sqlx::AssertSqlSafe(format!(
        "{} WHERE id = ? AND deleted_at IS NULL",
        page_row_select()
    )))
    .bind(page_id)
    .fetch_optional(&mut **tx)
    .await?
    .map(Page::from)
    .ok_or_else(|| AppError::NotFound(format!("Page not found: {page_id}")))
}

fn split_day(original_date: &str, moved_start: &str) -> AppResult<NaiveDate> {
    Ok(day_of(original_date)?.min(day_of(moved_start)?))
}

fn day_of(wall_clock: &str) -> AppResult<NaiveDate> {
    pikos_recurrence::WallClock::parse(wall_clock)
        .map(|w| w.date)
        .ok_or_else(|| AppError::Invalid(format!("Not a date: {wall_clock}")))
}

async fn copy_reminders(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    from_page: &str,
    to_page: &str,
    now: &str,
) -> AppResult<()> {
    let offsets: Vec<i64> =
        sqlx::query_scalar("SELECT minutes_before FROM page_reminders WHERE page_id = ?")
            .bind(from_page)
            .fetch_all(&mut **tx)
            .await?;

    for minutes_before in offsets {
        sqlx::query(
            "INSERT INTO page_reminders (id, page_id, minutes_before, created_at)
             VALUES (?, ?, ?, ?)",
        )
        .bind(crate::fresh::id())
        .bind(to_page)
        .bind(minutes_before)
        .bind(now)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

struct RestSeries<'a> {
    page_id: &'a str,
    rrule: &'a str,
    start: &'a str,
}

impl RestSeries<'_> {
    fn falls_on(&self, day: &str) -> bool {
        let Some(date) = pikos_recurrence::WallClock::parse(day).map(|w| w.date) else {
            return false;
        };
        let Some(next) = date.checked_add_days(Days::new(1)) else {
            return false;
        };

        pikos_recurrence::expand_range(
            self.rrule,
            self.start,
            None,
            &date.to_string(),
            &next.to_string(),
            &[],
        )
        .is_ok_and(|dates| !dates.is_empty())
    }
}

/// Moves the ticks and skips the original page holds from `split_day` on to the new series, each
/// one it has a date on. The rest stay where they were, past the original's end, where nothing
/// reads them.
///
/// Each date is written as a new row and the old one deleted: a record's name in iCloud holds the
/// page's id, and the capture triggers don't see an update that changes only the page.
async fn carry_resolved_dates(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    from_page: &str,
    split_day: NaiveDate,
    rest: &RestSeries<'_>,
) -> AppResult<()> {
    let from_day = split_day.to_string();

    for (table, carried_columns) in [
        ("completed_set", "occurrence_date, clone_id"),
        ("skip_set", "occurrence_date"),
    ] {
        // sql-ok: the table name is one of two compile-time constants
        let dates: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT occurrence_date FROM {table}
             WHERE page_id = ? AND substr(occurrence_date, 1, 10) >= ?"
        )))
        .bind(from_page)
        .bind(&from_day)
        .fetch_all(&mut **tx)
        .await?;

        for date in dates.iter().filter(|date| rest.falls_on(date)) {
            // sql-ok: the table and column names are compile-time constants
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "INSERT INTO {table} (page_id, {carried_columns})
                 SELECT ?, {carried_columns} FROM {table}
                 WHERE page_id = ? AND occurrence_date = ?"
            )))
            .bind(rest.page_id)
            .bind(from_page)
            .bind(date)
            .execute(&mut **tx)
            .await?;

            // sql-ok: the table name is one of two compile-time constants
            sqlx::query(sqlx::AssertSqlSafe(format!(
                "DELETE FROM {table} WHERE page_id = ? AND occurrence_date = ?"
            )))
            .bind(from_page)
            .bind(date)
            .execute(&mut **tx)
            .await?;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "series_split_tests.rs"]
mod tests;
