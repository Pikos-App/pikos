//! How this device writes times and weeks: its 24-hour clock, for the window and for reminder text,
//! and the day its week starts on.

/// macOS's answer covers both the region's usual clock and the 24-hour switch in System Settings.
/// Elsewhere Pikos keeps its 12-hour clock.
#[cfg(target_os = "macos")]
pub fn uses_24_hour() -> bool {
    use objc2_foundation::{ns_string, NSDateFormatter, NSLocale};

    // "j" stands for the hour in whichever form the locale prefers.
    let hour_pattern = NSDateFormatter::dateFormatFromTemplate_options_locale(
        ns_string!("j"),
        0,
        Some(&NSLocale::currentLocale()),
    );

    hour_pattern.is_some_and(|pattern| is_24_hour_pattern(&pattern.to_string()))
}

#[cfg(not(target_os = "macos"))]
pub fn uses_24_hour() -> bool {
    false
}

#[tauri::command]
pub async fn uses_24_hour_clock() -> bool {
    uses_24_hour()
}

/// The day the week starts on in System Settings, as `NSCalendar` numbers it: 1 is Sunday, 2 is
/// Monday. `None` where there's no such setting to read.
#[tauri::command]
pub async fn system_first_weekday() -> Option<usize> {
    #[cfg(target_os = "macos")]
    return Some(objc2_foundation::NSCalendar::currentCalendar().firstWeekday());

    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(any(target_os = "macos", test))]
fn is_24_hour_pattern(pattern: &str) -> bool {
    pattern.contains(['H', 'k'])
}

#[cfg(test)]
mod tests {
    use super::is_24_hour_pattern;

    #[test]
    fn an_hour_pattern_says_which_clock_it_is() {
        assert!(is_24_hour_pattern("HH"));
        assert!(is_24_hour_pattern("HH 'Uhr'"));
        assert!(!is_24_hour_pattern("h a"));
        assert!(!is_24_hour_pattern("Bh时"));
    }
}
