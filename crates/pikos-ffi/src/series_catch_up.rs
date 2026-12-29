//! The writes behind taking an overdue repeating page along to today, and putting it back.
//! `pikos_core::plan_series_catch_up` decides which dates go.

use pikos_core::views::day_key;
use pikos_core::{OpenSeries, OverdueMove};
use pikos_db::{PageRecurrenceRule, PageUpdate};

use crate::workspace::{CaughtUpSeries, MovedPage, Page, Workspace, WorkspaceError};

pub(crate) fn unreadable_repeat(error: pikos_recurrence::RecurrenceError) -> WorkspaceError {
    WorkspaceError::InvalidInput {
        message: format!("this page's repeat could not be read: {error}"),
    }
}

impl Workspace {
    /// Every date the series no longer has open: the rule's own exclusions, dates completed or
    /// deleted, and dates a series that came from a calendar moved.
    pub(crate) async fn dates_out_of_series(
        &self,
        page: &pikos_db::Page,
        rule: &PageRecurrenceRule,
    ) -> Result<Vec<String>, WorkspaceError> {
        let moved = pikos_db::list_page_schedules_for_rules_impl(
            &self.pool,
            std::slice::from_ref(&rule.id),
        )
        .await?
        .into_iter()
        .filter_map(|row| row.original_date);

        Ok(rule
            .rrule_exdates
            .iter()
            .chain(page.completed_occurrences.iter().flat_map(|c| c.keys()))
            .chain(page.skipped_occurrences.iter().flatten())
            .cloned()
            .chain(moved)
            .collect())
    }

    /// All or nothing: a step that fails puts back the ones before it.
    pub(crate) async fn catch_up_series(
        &self,
        planned: &OverdueMove,
        today: &str,
        timezone: &str,
    ) -> Result<Option<MovedPage>, WorkspaceError> {
        let page_id = &planned.page_id;
        let page = self.stored_page(page_id).await?;
        let rule = self.repeat_rule(page_id).await?;
        let excluded = self.dates_out_of_series(&page, &rule).await?;
        let plan = pikos_core::plan_series_catch_up(
            &OpenSeries {
                head_start: &planned.previous_start,
                rrule: &rule.rrule,
                rule_start: &rule.scheduled_start,
                excluded: &excluded,
                synced_since: page.synced_since.as_deref(),
            },
            today,
        )
        .map_err(unreadable_repeat)?;

        let copy = if plan.lands_on_series_date {
            None
        } else {
            self.copy_date_to_today(planned, rule.id, timezone).await?
        };
        let is_moved_inside_series = !plan.lands_on_series_date && copy.is_none();
        let series = CaughtUpSeries {
            skipped_dates: plan.skip_dates.clone(),
            copy,
        };

        if let Err(error) = self
            .delete_occurrences(page_id.clone(), plan.skip_dates)
            .await
        {
            if let Err(undo_error) = self
                .put_series_back(page_id, &planned.previous_start, series)
                .await
            {
                log::warn!(
                    "catch_up_series: putting page {page_id} back after a failure failed: {undo_error}"
                );
            }
            return Err(error);
        }

        if is_moved_inside_series {
            return Ok(None);
        }

        Ok(Some(MovedPage {
            page_id: page_id.clone(),
            previous_start: planned.previous_start.clone(),
            previous_end: planned.previous_end.clone(),
            series: Some(series),
        }))
    }

    /// Nothing comes back for a series that came from a calendar, which keeps the moved date as
    /// its own.
    async fn copy_date_to_today(
        &self,
        planned: &OverdueMove,
        rule_id: String,
        timezone: &str,
    ) -> Result<Option<Page>, WorkspaceError> {
        let moved = pikos_db::reschedule_virtual_occurrence_impl(
            &self.pool,
            pikos_db::RescheduleVirtualInput {
                rule_id,
                original_date: day_key(&planned.previous_start).to_string(),
                scheduled_start: planned.start.clone(),
                scheduled_end: planned.end.clone(),
                timezone: timezone.to_string(),
            },
        )
        .await?;

        match moved.clone {
            Some(copy) => Ok(Some(self.stored_page(&copy.id).await?.into())),
            None => Ok(None),
        }
    }

    pub(crate) async fn put_series_back(
        &self,
        page_id: &str,
        previous_start: &str,
        series: CaughtUpSeries,
    ) -> Result<(), WorkspaceError> {
        self.restore_occurrences(page_id.to_string(), series.skipped_dates)
            .await?;

        match series.copy {
            Some(copy) => {
                self.rejoin_copied_date(page_id, day_key(previous_start), copy)
                    .await
            }
            None => Ok(()),
        }
    }

    /// What was changed on the copy since it was made goes back onto the series' page, and a copy
    /// ticked or skipped since does the same to the date it returns to. The copy goes last, so a
    /// step that fails leaves one page too many rather than one too few.
    async fn rejoin_copied_date(
        &self,
        page_id: &str,
        date: &str,
        as_made: Page,
    ) -> Result<(), WorkspaceError> {
        let rule = self.repeat_rule(page_id).await?;
        let copy = pikos_db::get_page(&self.pool, &as_made.id).await?;

        if let Some(copy) = &copy {
            let edits = edits_since_copied(copy, &as_made);
            pikos_db::update_page_impl(&self.pool, page_id.to_string(), edits).await?;

            for reminder in pikos_db::list_page_reminders(&self.pool, &copy.id).await? {
                pikos_db::create_page_reminder(&self.pool, page_id, reminder.minutes_before)
                    .await?;
            }
        }

        pikos_db::remove_rule_exdate_impl(&self.pool, rule.id, date.to_string()).await?;

        if let Some(copy) = copy {
            self.close_returned_date(page_id, date, &copy.status)
                .await?;
            self.trash_page(copy.id).await?;
        }

        Ok(())
    }

    async fn close_returned_date(
        &self,
        page_id: &str,
        date: &str,
        status: &str,
    ) -> Result<(), WorkspaceError> {
        let input = pikos_db::CompleteRecurringInput {
            page_id: page_id.to_string(),
            occurrence_date: None,
            scheduled_start: None,
            scheduled_end: None,
            expected_occurrence_date: Some(date.to_string()),
        };

        match status {
            "done" => {
                pikos_db::complete_recurring_page_impl(&self.pool, input).await?;
            }
            "skipped" => {
                pikos_db::skip_recurring_page_impl(&self.pool, input).await?;
            }
            _ => {}
        }

        Ok(())
    }

    pub(crate) async fn stored_page(&self, id: &str) -> Result<pikos_db::Page, WorkspaceError> {
        pikos_db::get_page(&self.pool, id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "page".into(),
                id: id.to_string(),
            })
    }

    async fn repeat_rule(&self, page_id: &str) -> Result<PageRecurrenceRule, WorkspaceError> {
        pikos_db::get_recurrence_rule_impl(&self.pool, page_id)
            .await?
            .ok_or_else(|| WorkspaceError::NotFound {
                entity: "repeat rule of page".to_string(),
                id: page_id.to_string(),
            })
    }
}

/// Status isn't in it: on a repeating page a status means its series is finished.
fn edits_since_copied(copy: &pikos_db::Page, as_made: &Page) -> PageUpdate {
    let nullable = |value: &Option<String>| {
        value
            .clone()
            .map_or(serde_json::Value::Null, serde_json::Value::String)
    };
    let is_content_edited = copy.content != as_made.content;

    PageUpdate {
        title: (copy.title != as_made.title).then(|| copy.title.clone()),
        subtitle: (copy.subtitle != as_made.subtitle).then(|| nullable(&copy.subtitle)),
        content: is_content_edited.then(|| copy.content.clone()),
        base_content: is_content_edited.then(|| as_made.content.clone()),
        folder_id: (copy.folder_id != as_made.folder_id).then(|| nullable(&copy.folder_id)),
        priority: (copy.priority != as_made.priority).then_some(copy.priority),
        tags: (copy.tags != as_made.tags).then(|| copy.tags.clone()),
        ..Default::default()
    }
}
