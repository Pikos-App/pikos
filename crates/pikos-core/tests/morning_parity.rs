//! The daily summary's words, graded against `packages/core/src/format/morningSummary.ts`, which
//! shares its way of naming a page with the finished day's "Tomorrow starts with".

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test code: a panic is how a test fails"
)]

use std::fs;
use std::path::PathBuf;

use chrono::NaiveDate;
use pikos_core::morning::{morning_summary, MorningFirst};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct First {
    title: String,
    start: String,
}

#[derive(Debug, Deserialize, PartialEq)]
struct Summary {
    title: String,
    body: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
    day: String,
    first: Option<First>,
    total: i64,
    overdue: i64,
    is24_hour: bool,
    summary: Option<Summary>,
}

#[derive(Debug, Deserialize)]
struct Corpus {
    cases: Vec<Case>,
}

fn corpus() -> Corpus {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/corpus/morning.json");
    let raw = fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
    serde_json::from_str(&raw).expect("morning.json parses")
}

#[test]
fn the_summary_reads_as_the_reference_writes_it() {
    let corpus = corpus();
    assert!(!corpus.cases.is_empty());

    for case in &corpus.cases {
        let day = NaiveDate::parse_from_str(&case.day, "%Y-%m-%d").unwrap();
        let first = case.first.as_ref().map(|f| MorningFirst {
            title: &f.title,
            start: &f.start,
        });

        let got = morning_summary(day, first, case.total, case.overdue, case.is24_hour).map(|s| {
            Summary {
                title: s.title,
                body: s.body,
            }
        });

        assert_eq!(got, case.summary, "{case:?}");
    }
}
