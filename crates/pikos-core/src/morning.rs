//! The daily summary notification's words: the day by name, the first timed page still ahead with
//! how many follow it, and what is overdue. Graded against `format/morningSummary.ts`, which names
//! a page the same way the finished day's "Tomorrow starts with" does, so the day opens and closes
//! in one voice.

use chrono::NaiveDate;

/// The first open timed page still ahead on the summary's day.
#[derive(Debug, Clone, Copy)]
pub struct MorningFirst<'a> {
    pub title: &'a str,
    /// Local wall clock, `YYYY-MM-DDTHH:MM:SS`.
    pub start: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MorningSummary {
    pub title: String,
    pub body: String,
}

/// None when the day holds nothing and nothing is overdue, which is no notification.
pub fn morning_summary(
    day: NaiveDate,
    first: Option<MorningFirst<'_>>,
    total: i64,
    overdue: i64,
    is_24_hour: bool,
) -> Option<MorningSummary> {
    let is_empty = total == 0 && overdue == 0;
    if is_empty {
        return None;
    }

    let today = match first {
        Some(first) => {
            let lead = if total > 1 { " first" } else { "" };
            format!(
                "{}{lead}{}.",
                name_page_and_time(first, is_24_hour),
                and_more(total)
            )
        }
        None if total == 1 => "1 page today.".to_string(),
        None if total > 1 => format!("{total} pages today."),
        None => String::new(),
    };
    let late = if overdue > 0 {
        format!("{overdue} overdue.")
    } else {
        String::new()
    };
    let body = [today, late]
        .into_iter()
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");

    Some(MorningSummary {
        title: day.format("%A, %B %-d").to_string(),
        body,
    })
}

fn name_page_and_time(first: MorningFirst<'_>, is_24_hour: bool) -> String {
    let name = if first.title.is_empty() {
        "Untitled"
    } else {
        first.title
    };
    let time = chrono::NaiveDateTime::parse_from_str(first.start, "%Y-%m-%dT%H:%M:%S")
        .map(|start| {
            let pattern = if is_24_hour { "%H:%M" } else { "%-I:%M%P" };
            format!(" at {}", start.format(pattern))
        })
        .unwrap_or_default();

    format!("{name}{time}")
}

fn and_more(total: i64) -> String {
    if total > 1 {
        format!(", and {} more", total - 1)
    } else {
        String::new()
    }
}
