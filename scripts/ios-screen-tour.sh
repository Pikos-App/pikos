#!/usr/bin/env bash
# Screenshot every screen, sheet, dialog, menu and popover of the iOS app into one review PDF.
#
#   scripts/ios-screen-tour.sh [output-dir]
#
# Runs the ScreenTour UI tests on a simulator against the debug demo workspace, then lays the
# screenshots out with scripts/screen-tour-pdf.py. Output defaults to build/ios-screen-tour.
#
# PIKOS_TOUR_APPEARANCE is light or dark. PIKOS_TOUR_TEXT_SIZE takes a simctl content size, such as
# accessibility-extra-large, and PIKOS_TOUR_CONTRAST=enabled turns on Increase Contrast; all three are put
# back when the run ends. Reduce Transparency has no simctl switch, so it is not covered.
#
# TEST_RUNNER_PIKOS_TOUR_REGION is islamic, buddhist or hebrew, each a phone with another calendar, digits,
# clock, week start and time zone.
#
# A release is read at three text sizes: the default, accessibility-extra-extra-extra-large and extra-small.
# Give each its own output-dir, since a run clears the one it writes to.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEVICE="${PIKOS_TOUR_DEVICE:-iPhone 17 Pro}"
APPEARANCE="${PIKOS_TOUR_APPEARANCE:-light}"
TEXT_SIZE="${PIKOS_TOUR_TEXT_SIZE:-large}"
CONTRAST="${PIKOS_TOUR_CONTRAST:-disabled}"
OUT="${1:-$ROOT/build/ios-screen-tour}"

rm -rf "$OUT"
mkdir -p "$OUT"

python3 "$ROOT/scripts/lib/close_idle_simulators.py" --keep "$DEVICE"
xcodegen generate --spec "$ROOT/apps/ios/Pikos/project.yml" --project "$ROOT/apps/ios/Pikos" >/dev/null
xcrun simctl boot "$DEVICE" 2>/dev/null || true
xcrun simctl bootstatus "$DEVICE" -b >/dev/null
xcrun simctl ui "$DEVICE" appearance "$APPEARANCE"
xcrun simctl ui "$DEVICE" content_size "$TEXT_SIZE"
xcrun simctl ui "$DEVICE" increase_contrast "$CONTRAST"
xcrun simctl status_bar "$DEVICE" override --time 9:41 --dataNetwork wifi --wifiBars 3 \
  --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100
restore() {
  xcrun simctl status_bar "$DEVICE" clear || true
  xcrun simctl ui "$DEVICE" appearance light || true
  xcrun simctl ui "$DEVICE" content_size large || true
  xcrun simctl ui "$DEVICE" increase_contrast disabled || true
}
trap restore EXIT

# A surface the tour could not reach, or an accessibility issue it doesn't know, fails the run once the
# PDF is made: the PDF is how either one is looked at.
tour=0
xcodebuild test \
  -project "$ROOT/apps/ios/Pikos/Pikos.xcodeproj" \
  -scheme Pikos \
  -destination "platform=iOS Simulator,name=$DEVICE" \
  -only-testing:PikosUITests/ScreenTour \
  -resultBundlePath "$OUT/tour.xcresult" \
  CODE_SIGNING_ALLOWED=NO \
  >"$OUT/tour.log" 2>&1 || tour=$?
grep -E "Test Case .*(passed|failed)|error:|\*\* TEST" "$OUT/tour.log" || true

xcrun xcresulttool export attachments --path "$OUT/tour.xcresult" --output-path "$OUT/attachments" >/dev/null

BRANCH="$(git -C "$ROOT" rev-parse --abbrev-ref HEAD)"
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"
DIRTY=""
if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then DIRTY=" plus uncommitted changes"; fi
python3 "$ROOT/scripts/screen-tour-pdf.py" "$OUT/attachments" "$OUT/Pikos iOS screens.pdf" \
  --subtitle "$DEVICE · $APPEARANCE · text $TEXT_SIZE · contrast $CONTRAST · $BRANCH @ $COMMIT$DIRTY"
echo "$OUT/Pikos iOS screens.pdf"

if [ "$tour" != 0 ]; then
  echo "The tour failed: each failure is above, and in full in $OUT/tour.log" >&2
fi
exit "$tour"
