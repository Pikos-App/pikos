//! Dividing a rule in two at a date, for a "this and following" change.

use chrono::{NaiveDate, NaiveTime};

use crate::WallClock;

/// The two rules a series becomes when it splits at a date.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuleSplit {
    /// The original rule, ending the day before the split: its `COUNT` or `UNTIL` gives way to
    /// a floating end-of-day `UNTIL`, the form every writer here uses.
    pub ended: String,
    /// The rule the rest of the series repeats by. A `COUNT` carries only what the ended half
    /// didn't use, so the two halves together still hold as many dates as the original.
    pub rest: String,
}

/// Splits `rrule`, anchored at `dtstart`, so the first half ends the day before `split_day`.
/// Every other term of the rule is kept as written.
pub fn split_rule(rrule: &str, dtstart: &str, split_day: NaiveDate) -> RuleSplit {
    let last_day = split_day.pred_opt().unwrap_or(split_day);
    let mut ended: Vec<String> = rrule
        .split(';')
        .filter(|part| !is_term(part, "COUNT") && !is_term(part, "UNTIL"))
        .map(str::to_string)
        .collect();
    ended.push(format!("UNTIL={}T235959", last_day.format("%Y%m%d")));

    RuleSplit {
        ended: ended.join(";"),
        rest: rest_of(rrule, dtstart, split_day),
    }
}

fn rest_of(rrule: &str, dtstart: &str, split_day: NaiveDate) -> String {
    let Some(count) = rrule.split(';').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        key.eq_ignore_ascii_case("COUNT")
            .then(|| value.parse::<usize>().ok())
            .flatten()
    }) else {
        return rrule.to_string();
    };

    let split_at = WallClock::timed(split_day.and_time(NaiveTime::MIN)).format();
    // Exclusions don't matter here: COUNT counts the dates the rule yields, excluded or not.
    let used = crate::expand_range(rrule, dtstart, None, dtstart, &split_at, &[])
        .map_or(0, |dates| dates.len());
    let left = count.saturating_sub(used).max(1);

    rrule
        .split(';')
        .map(|part| {
            if is_term(part, "COUNT") {
                format!("COUNT={left}")
            } else {
                part.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(";")
}

fn is_term(part: &str, key: &str) -> bool {
    part.split_once('=')
        .is_some_and(|(k, _)| k.trim().eq_ignore_ascii_case(key))
}

#[cfg(test)]
#[path = "split_tests.rs"]
mod tests;
