//! Single-page predicates, routed through names so a future `PageStatus` variant (an
//! "in progress", say) has one place to update rather than every list and filter site on two
//! platforms.

/// A page's completion state, as stored in `pages.status`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageStatus {
    NotStarted,
    Done,
    Skipped,
}

impl PageStatus {
    /// Read the stored string form. Unknown values read as `NotStarted`, so one this
    /// build doesn't know can't make a page vanish from lists.
    ///
    /// Deliberately not `FromStr`: that trait implies parsing can fail, and
    /// this cannot — an unrecognised status is a valid open page, not an error.
    pub fn from_stored(s: &str) -> Self {
        match s {
            "done" => PageStatus::Done,
            "skipped" => PageStatus::Skipped,
            _ => PageStatus::NotStarted,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            PageStatus::Done => "done",
            PageStatus::Skipped => "skipped",
            PageStatus::NotStarted => "not_started",
        }
    }
}

pub fn is_done(status: PageStatus) -> bool {
    status == PageStatus::Done
}

pub fn is_open(status: PageStatus) -> bool {
    status == PageStatus::NotStarted
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_status_reads_as_open() {
        assert!(is_open(PageStatus::from_stored("in_progress")));
        assert!(is_open(PageStatus::from_stored("")));
        assert!(is_done(PageStatus::from_stored("done")));
    }

    #[test]
    fn a_skipped_page_is_neither_open_nor_done() {
        let skipped = PageStatus::from_stored("skipped");

        assert!(!is_open(skipped));
        assert!(!is_done(skipped));
    }

    #[test]
    fn round_trips_known_values() {
        for s in ["done", "not_started", "skipped"] {
            assert_eq!(PageStatus::from_stored(s).as_str(), s);
        }
    }
}
