//! Human-readable rendering. `--json` bypasses all of this and prints the
//! pikos-db types verbatim, so these are the plain-text surface only.

use pikos_db::reads::TagCount;
use pikos_db::{viewer_wall_clock, Page, PageReminder, PageSummary, SearchPage, TrashedPage};

use crate::ops::{FolderEntry, ListEntry, PageRead};

pub fn priority_label(p: i64) -> &'static str {
    match p {
        1 => "Urgent",
        2 => "High",
        3 => "Medium",
        4 => "Low",
        _ => "None",
    }
}

pub fn status_box(status: &str) -> &'static str {
    match status {
        "done" => "[x]",
        "skipped" => "[-]",
        _ => "[ ]",
    }
}

pub fn render_summary(p: &PageSummary) -> String {
    let title = if p.title.is_empty() {
        "(untitled)"
    } else {
        &p.title
    };
    let mut meta: Vec<String> = Vec::new();
    if let Some(d) = &p.scheduled_start {
        meta.push(format!("due:{d}"));
    }
    if p.priority != 0 {
        meta.push(format!("p:{}", priority_label(p.priority)));
    }
    if !p.tags.is_empty() {
        meta.push(
            p.tags
                .iter()
                .map(|t| format!("#{t}"))
                .collect::<Vec<_>>()
                .join(" "),
        );
    }
    let tail = if meta.is_empty() {
        String::new()
    } else {
        format!("   {}", meta.join("  "))
    };
    format!("{} {title}{tail}   id:{}", status_box(&p.status), p.id)
}

pub fn render_summary_list(pages: &[PageSummary], empty: &str) -> String {
    if pages.is_empty() {
        return empty.to_string();
    }
    pages
        .iter()
        .map(render_summary)
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_entry_list(entries: &[ListEntry], empty: &str) -> String {
    if entries.is_empty() {
        return empty.to_string();
    }
    entries
        .iter()
        .map(|e| {
            let mut line = render_summary(&e.page);
            if let Some(rule) = &e.repeats {
                line.push_str(&format!("\n    repeats {rule}"));
            }
            if let Some(minutes) = &e.reminders {
                let leads: Vec<String> = minutes.iter().map(|m| format!("{m}m")).collect();
                line.push_str(&format!("\n    reminders {}", leads.join(", ")));
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_page(page: &Page) -> String {
    with_body(page, page.content_text.as_deref().unwrap_or(""))
}

/// A write that may have changed a page's status. Ticking off one occurrence of a repeating page
/// hands back the series, which has already moved on to its next date, so printing it would read
/// as not started straight after a done; that case says which date was closed, `closed_as` done or
/// skipped, and what comes next.
pub fn render_status_change(before: &Page, after: &Page, closed_as: &str) -> String {
    let done_before = before.completed_occurrences.as_ref();
    let ticked = after.completed_occurrences.as_ref().and_then(|done| {
        done.keys()
            .find(|day| !done_before.is_some_and(|was| was.contains_key(*day)))
    });
    let Some(day) = ticked else {
        return render_page(after);
    };

    let title = if after.title.is_empty() {
        "(untitled)"
    } else {
        &after.title
    };
    let next = match after.scheduled_start.as_deref() {
        Some(start) if after.status != "done" => {
            // A calendar's series keeps its head on the calendar's clock.
            let start = if after.schedule_locked {
                viewer_wall_clock(start, after.timezone.as_deref())
            } else {
                start.to_string()
            };
            format!(" The next one is {}.", spoken_when(&start))
        }
        _ => String::new(),
    };
    format!("\"{title}\" is {closed_as} for {day}.{next}")
}

/// `2026-06-08T09:00:00` as "2026-06-08 at 09:00"; a bare date as it is.
fn spoken_when(start: &str) -> String {
    match start.split_once('T') {
        Some((date, time)) => format!("{date} at {}", &time[..time.len().min(5)]),
        None => start.to_string(),
    }
}

pub fn render_read(read: &PageRead) -> String {
    with_body(&read.page, &read.markdown)
}

fn with_body(page: &Page, body: &str) -> String {
    let title = if page.title.is_empty() {
        "(untitled)"
    } else {
        &page.title
    };
    let mut lines = vec![title.to_string()];
    let mut meta = vec![
        format!("status:{}", page.status),
        format!("priority:{}", priority_label(page.priority)),
    ];
    if let Some(d) = &page.scheduled_start {
        meta.push(format!("due:{d}"));
    }
    if !page.tags.is_empty() {
        meta.push(
            page.tags
                .iter()
                .map(|t| format!("#{t}"))
                .collect::<Vec<_>>()
                .join(" "),
        );
    }
    lines.push(meta.join("  "));
    lines.push(format!("id:{}", page.id));
    lines.push(format!(
        "created:{}  updated:{}",
        page.created_at, page.updated_at
    ));
    let body = body.trim();
    if !body.is_empty() {
        lines.push(String::new());
        lines.push(body.to_string());
    }
    lines.join("\n")
}

fn completed_label(resp: &SearchPage) -> String {
    let plus = if resp.completed_count_capped { "+" } else { "" };
    format!("{}{plus}", resp.completed_count)
}

pub fn render_search(resp: &SearchPage) -> String {
    if resp.results.is_empty() {
        let note = if resp.completed_count > 0 {
            format!(
                " ({} completed hidden — use --include-completed)",
                completed_label(resp)
            )
        } else {
            String::new()
        };
        return format!("No matches.{note}");
    }
    let mut lines: Vec<String> = resp
        .results
        .iter()
        .map(|r| {
            let title = if r.title.is_empty() {
                "(untitled)"
            } else {
                &r.title
            };
            let snippet = if r.excerpt.is_empty() {
                &r.content_preview
            } else {
                &r.excerpt
            };
            let head = format!(
                "{} {title}  ({})   id:{}",
                status_box(&r.status),
                r.match_source,
                r.id
            );
            if snippet.is_empty() {
                head
            } else {
                format!("{head}\n    {snippet}")
            }
        })
        .collect();
    if resp.completed_count > 0 {
        lines.push(format!(
            "\n{} completed hidden — use --include-completed to show.",
            completed_label(resp)
        ));
    }
    if let Some(next) = &resp.next {
        lines.push(format!("\nMore: add --after {next} for the next page."));
    }
    lines.join("\n")
}

pub fn render_folders(folders: &[FolderEntry]) -> String {
    if folders.is_empty() {
        return "No folders yet.".to_string();
    }
    folders
        .iter()
        .map(|e| {
            // Calendar folders are Pikos-managed and can't be filed into, so say so
            // rather than leave a reader wondering why `add ~name` skips them.
            let origin = if e.folder.is_external_calendar {
                "  (calendar)"
            } else {
                ""
            };
            format!(
                "{}  {} page(s){origin}   id:{}",
                e.folder.name, e.page_count, e.folder.id
            )
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_reminders(reminders: &[PageReminder]) -> String {
    if reminders.is_empty() {
        return "No reminders on this page.".to_string();
    }
    reminders
        .iter()
        .map(|r| match r.minutes_before {
            // -1 is pikos-db's "this page opts out" sentinel, not a time.
            -1 => format!("none (opted out)   id:{}", r.id),
            0 => format!("at the start   id:{}", r.id),
            m => format!("{m} min before   id:{}", r.id),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_trash(pages: &[TrashedPage]) -> String {
    if pages.is_empty() {
        return "The trash is empty.".to_string();
    }
    pages
        .iter()
        .map(|p| {
            let title = if p.title.is_empty() {
                "(untitled)"
            } else {
                &p.title
            };
            let from = p
                .folder_name
                .as_deref()
                .map(|f| format!("  from {f}"))
                .unwrap_or_default();
            format!("{title}{from}  trashed {}   id:{}", p.deleted_at, p.id)
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn render_tags(tags: &[TagCount]) -> String {
    if tags.is_empty() {
        return "No open page has a tag.".to_string();
    }
    tags.iter()
        .map(|t| format!("#{}  {} page(s)", t.name, t.page_count))
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn print_json<T: serde::Serialize>(value: &T) {
    println!(
        "{}",
        serde_json::to_string_pretty(value).expect("serialize output")
    );
}
