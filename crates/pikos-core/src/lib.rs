//! Portable Pikos domain logic, shared by the desktop app, the CLI, and (via UniFFI) the iOS app.
//!
//! Everything here is graded against a golden corpus generated from the TypeScript reference
//! in `packages/core`, which stays the reference until a module reaches parity and only then
//! may be deleted. No `pikos-db` dependency: pure logic with no I/O is what makes this
//! testable against a fixture corpus and cheap to bind from Swift.

pub mod body_edit;
pub mod body_merge;
pub mod body_section;
pub mod calendar;
pub mod chunks;
pub mod colors;
pub mod dates;
pub mod deep_link;
pub mod focus;
pub mod hash;
pub mod markdown;
pub mod markdown_import;
pub mod morning;
pub mod nlp;
pub mod now;
pub mod overdue;
pub mod page;
pub mod page_actions;
pub mod page_links;
pub mod schedule;
pub mod search;
pub mod text;
pub mod views;

pub use calendar::LayoutPage;
pub use colors::{default_color_for_provider, PaletteColor, PALETTE_COLORS};
pub use dates::{
    format_date_only, format_local_iso, is_all_day_iso, is_timed_iso, parse_local_iso,
};
pub use deep_link::{parse_deep_link, DeepLink, SmartView};
pub use focus::{elapsed_label, finish_session, session_length, FocusOutcome, MIN_SESSION_S};
pub use markdown::prosemirror_to_markdown;
pub use markdown_import::{markdown_to_prosemirror, Refused};
pub use nlp::{
    parse as parse_dates, parse_first as parse_first_date, DateMatch, Granularity, MatchedDate,
};
pub use overdue::{
    move_overdue_to_today_label, open_series_dates, plan_move_overdue_to_today,
    plan_series_catch_up, OpenSeries, OverdueMove, OverdueMovePlan, OverdueRow, SeriesCatchUp,
};
pub use page::{is_done, is_open, PageStatus};
pub use schedule::{compute_schedule_transition, normalize_end_input, ScheduleTransition};
pub use search::{parse_search_query, ParsedSearchQuery, SearchStatus};
pub use text::{extract_text, extract_text_value};
