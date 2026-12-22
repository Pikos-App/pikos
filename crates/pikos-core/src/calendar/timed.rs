//! Timed-event overlap clustering and cascade depth: how far each timed event on a day indents.
//! Pixel placement is the renderer's job.

use chrono::{Duration, NaiveDateTime, Timelike};

use super::LayoutPage;
use crate::dates::{is_all_day_iso, parse_local_iso};

/// Minimum visual duration of a timed event, in minutes. Overlap is computed against the
/// floored slot, so two 5-minute events 10 minutes apart do overlap.
const MIN_TIMED_MINUTES: i64 = 15;

/// One timed event's structural placement within a day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimedBlock {
    pub page_id: String,
    /// One past the deepest event still running when this one starts; 0 for none. Deeper values
    /// indent and paint over shallower ones.
    pub cascade_depth: usize,
    /// The event began before this day.
    pub is_continuation_before: bool,
    /// The event continues past the end of this day.
    pub is_continuation_after: bool,
}

const MINUTES_PER_DAY: f64 = 1440.0;

/// Internal per-event view, in minutes of the grid rather than pixels.
struct Raw {
    page_id: String,
    start: NaiveDateTime,
    /// Start clamped into the day.
    visual_start: NaiveDateTime,
    /// Where the block's top edge is drawn, in minutes from midnight. Usually
    /// the start, but a floored block late in the day rises to stay on the grid.
    top: f64,
    /// Visual end used for overlap: what the drawn block covers.
    overlap_end: NaiveDateTime,
    is_continuation_before: bool,
    is_continuation_after: bool,
}

fn minute_of_day(at: NaiveDateTime) -> f64 {
    f64::from(at.hour() * 60 + at.minute())
}

fn build_raw(
    page: &LayoutPage,
    day_start: NaiveDateTime,
    day_end: NaiveDateTime,
    shortest_block_minutes: f64,
) -> Option<Raw> {
    let start_str = page.scheduled_start.as_deref()?;
    if is_all_day_iso(start_str) {
        return None;
    }
    let real_start = parse_local_iso(start_str)?;
    let has_end = page.scheduled_end.is_some();
    let real_end = match page.scheduled_end.as_deref() {
        Some(e) => parse_local_iso(e)?,
        None => real_start,
    };

    // Half-open on both sides: an event ending exactly at midnight belongs to the previous day
    // only, and a zero-length one belongs where its start falls.
    let touches_day = if real_end > real_start {
        real_start < day_end && real_end > day_start
    } else {
        real_start >= day_start && real_start < day_end
    };
    if !touches_day {
        return None;
    }

    let duration_minutes = if has_end {
        (real_end - real_start).num_milliseconds() as f64 / 60_000.0
    } else {
        0.0
    };

    let is_continuation_before = real_start < day_start;
    let is_continuation_after = has_end && duration_minutes > 0.0 && real_end >= day_end;

    let visual_start = if is_continuation_before {
        day_start
    } else {
        real_start
    };
    let visual_end = if is_continuation_after {
        day_end
    } else {
        real_end
    };

    let slot = MIN_TIMED_MINUTES as f64;
    let visual_duration = slot.max((duration_minutes.max(0.0) / slot).ceil() * slot);

    let start_minute = minute_of_day(visual_start);
    let end_minute = if is_continuation_after {
        MINUTES_PER_DAY
    } else if is_continuation_before {
        minute_of_day(visual_end)
    } else {
        MINUTES_PER_DAY.min(start_minute + visual_duration)
    };
    let height = (end_minute - start_minute).max(shortest_block_minutes);
    let top = start_minute.min(MINUTES_PER_DAY - height);

    let overlap_end = if is_continuation_after {
        visual_end
    } else {
        // A page carried over from the day before claims only what's left of it.
        let remaining = if is_continuation_before {
            (real_end - visual_start).num_milliseconds() as f64 / 60_000.0
        } else {
            visual_duration
        };
        // Truncated to the millisecond, as a JavaScript Date is.
        let overlap_ms = (remaining.max(height) * 60_000.0) as i64;
        visual_start + Duration::milliseconds(overlap_ms)
    };

    Some(Raw {
        page_id: page.id.clone(),
        start: real_start,
        visual_start,
        top,
        overlap_end,
        is_continuation_before,
        is_continuation_after,
    })
}

/// Group into transitively-connected overlap clusters (A-B and B-C overlap puts A, B, C in
/// one cluster). Requires input sorted by top.
fn group_into_clusters(raws: Vec<Raw>) -> Vec<Vec<Raw>> {
    let mut clusters: Vec<Vec<Raw>> = Vec::new();
    let mut current: Vec<Raw> = Vec::new();
    let mut current_end: Option<NaiveDateTime> = None;

    for raw in raws {
        if let Some(end) = current_end {
            if raw.visual_start >= end && !current.is_empty() {
                clusters.push(std::mem::take(&mut current));
                current_end = None;
            }
        }
        let end = raw.overlap_end;
        current.push(raw);
        current_end = Some(match current_end {
            Some(e) if e >= end => e,
            _ => end,
        });
    }
    if !current.is_empty() {
        clusters.push(current);
    }
    clusters
}

/// Each event's depth in one cluster: one past the deepest earlier event still running when it
/// starts, 0 for none. It paints over everything running, so its title can't be covered.
fn assign_depths(cluster: &[Raw]) -> Vec<usize> {
    let mut depths: Vec<usize> = Vec::with_capacity(cluster.len());
    for (i, raw) in cluster.iter().enumerate() {
        let depth = cluster[..i]
            .iter()
            .zip(&depths)
            .filter(|(earlier, _)| earlier.overlap_end > raw.visual_start)
            .map(|(_, d)| d + 1)
            .max()
            .unwrap_or(0);
        depths.push(depth);
    }
    depths
}

/// Structural layout for every timed event touching `day` (a `YYYY-MM-DD`).
///
/// `shortest_block_minutes` is the shortest a block is drawn, in minutes of the grid (the
/// renderer's minimum block height over its hour height, times 60). Overlap is decided by what
/// is drawn, so a floored block claims the minutes its height covers; otherwise a 9:00 reminder
/// drawn 24 minutes tall would sit on a 9:15 event. The renderer's metrics enter as minutes so
/// this crate carries no pixels.
///
/// Returns blocks in cluster order; the TypeScript original's final sort is DOM paint order
/// and is not reproduced.
pub fn assign_timed_columns(
    pages: &[LayoutPage],
    day: &str,
    shortest_block_minutes: f64,
) -> Vec<TimedBlock> {
    let Some(day_start) = parse_local_iso(day) else {
        return Vec::new();
    };
    let day_end = day_start + Duration::days(1);

    let mut raws: Vec<Raw> = pages
        .iter()
        .filter_map(|p| build_raw(p, day_start, day_end, shortest_block_minutes))
        .collect();

    if raws.is_empty() {
        return Vec::new();
    }

    // The TypeScript order less its title and occurrence tiebreaks, which this port can't see.
    raws.sort_by(|a, b| {
        a.top
            .total_cmp(&b.top)
            .then_with(|| a.start.cmp(&b.start))
            .then_with(|| b.overlap_end.cmp(&a.overlap_end))
            .then_with(|| a.page_id.cmp(&b.page_id))
    });

    let mut blocks = Vec::new();
    for cluster in group_into_clusters(raws) {
        let assignments = assign_depths(&cluster);
        for (raw, depth) in cluster.iter().zip(assignments) {
            blocks.push(TimedBlock {
                page_id: raw.page_id.clone(),
                cascade_depth: depth,
                is_continuation_before: raw.is_continuation_before,
                is_continuation_after: raw.is_continuation_after,
            });
        }
    }
    blocks
}
