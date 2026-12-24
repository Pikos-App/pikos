use chrono::NaiveDate;

use super::*;

fn day(s: &str) -> NaiveDate {
    NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
}

#[test]
fn an_open_rule_ends_the_day_before_and_the_rest_repeats_as_it_did() {
    let split = split_rule(
        "FREQ=WEEKLY;BYDAY=MO,WE",
        "2026-03-02T09:00:00",
        day("2026-03-18"),
    );

    assert_eq!(split.ended, "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260317T235959");
    assert_eq!(split.rest, "FREQ=WEEKLY;BYDAY=MO,WE");
}

#[test]
fn an_until_gives_way_on_the_ended_half_and_stays_on_the_rest() {
    let rule = "FREQ=DAILY;UNTIL=20260430T235959;INTERVAL=2";
    let split = split_rule(rule, "2026-04-01", day("2026-04-11"));

    assert_eq!(split.ended, "FREQ=DAILY;INTERVAL=2;UNTIL=20260410T235959");
    assert_eq!(split.rest, rule);
}

#[test]
fn a_count_is_shared_between_the_halves() {
    // Ten days from the 1st: the 1st to the 4th stay with the ended half, six are left.
    let split = split_rule(
        "FREQ=DAILY;COUNT=10",
        "2026-04-01T08:00:00",
        day("2026-04-05"),
    );

    assert_eq!(split.ended, "FREQ=DAILY;UNTIL=20260404T235959");
    assert_eq!(split.rest, "FREQ=DAILY;COUNT=6");
}
