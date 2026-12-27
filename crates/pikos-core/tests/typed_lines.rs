//! Lines as people type and dictate them, with what each one means written by hand. The TypeScript
//! parser is graded on the same file in `packages/core/src/nlp/typedLines.test.ts`.

use chrono::NaiveDateTime;
use pikos_core::nlp::quick_add::{parse_input, ParseResult};
use serde::Deserialize;

#[derive(Deserialize)]
struct TypedLines {
    now: String,
    cases: Vec<TypedLine>,
}

#[derive(Deserialize)]
struct TypedLine {
    line: String,
    now: Option<String>,
    #[serde(flatten)]
    expected: Reading,
}

#[derive(Debug, Default, Deserialize, PartialEq)]
#[serde(default)]
struct Reading {
    title: String,
    start: Option<String>,
    starts: Option<Vec<String>>,
    end: Option<String>,
    minutes: Option<i64>,
    rrule: Option<String>,
    tags: Vec<String>,
    folder: Option<String>,
    priority: Option<String>,
    reminders: Option<Vec<i64>>,
    body: Option<String>,
}

fn read(line: &str, now: NaiveDateTime) -> Reading {
    let (input, rrule, starts) = match parse_input(line, now) {
        ParseResult::Single { input } => (input, None, None),
        ParseResult::Recurring { input, rrule } => (input, Some(rrule), None),
        ParseResult::Finite { inputs } => {
            let starts = inputs
                .iter()
                .filter_map(|page| page.scheduled_start.clone())
                .collect();
            let first = inputs.into_iter().next().expect("a series has a page");
            (first, None, Some(starts))
        }
    };

    Reading {
        title: input.title,
        start: input.scheduled_start.filter(|_| starts.is_none()),
        starts,
        end: input.scheduled_end,
        minutes: input.duration_minutes,
        rrule,
        tags: input.tags,
        folder: input.folder_query,
        priority: input
            .priority
            .flatten()
            .map(|priority| priority.as_str().to_string()),
        reminders: input.reminder_minutes,
        body: input.content,
    }
}

#[test]
fn every_line_reads_as_the_person_meant_it() {
    let lines: TypedLines =
        serde_json::from_str(include_str!("corpus/typed-lines.json")).expect("valid corpus");
    assert!(lines.cases.len() > 1000, "the list looks truncated");

    let misread: Vec<String> = lines
        .cases
        .iter()
        .filter_map(|case| {
            let now = case.now.as_ref().unwrap_or(&lines.now);
            let actual = read(&case.line, now.parse().expect("a local time"));
            (actual != case.expected).then(|| {
                format!(
                    "{:?}\n  expected {:?}\n  read     {actual:?}",
                    case.line, case.expected
                )
            })
        })
        .collect();

    assert!(misread.is_empty(), "{}", misread.join("\n"));
}
