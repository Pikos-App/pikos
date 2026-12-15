#!/usr/bin/env bash
set -euo pipefail

# record.sh — Record one marketing recording, in every take its spec makes.
#
# 1. Runs the Playwright recording, which leaves each take's frames in recordings/<name>/
# 2. Encodes each to recordings/pikos-<name>.mp4 (H.264, silent, web-ready) + a .jpg poster
#
# Nothing is copied to the marketing site: a take is watched before it's published.
#
# Data is auto-seeded by the take's seed — no setup appears in the video. The server is
# started by playwright.record.config.ts on its own port, with that seed and reuse disabled.
#
# Prerequisites:
#   - ffmpeg installed (brew install ffmpeg)
#   - Google Chrome installed
#
# Usage:
#   ./scripts/record.sh hero            # pnpm record:hero
#   ./scripts/record.sh calendar-sync   # pnpm record:calendar-sync

TAKE="${1:-}"
case "$TAKE" in
  hero | calendar-sync) ;;
  *)
    echo "Usage: $0 <hero|calendar-sync>"
    exit 1
    ;;
esac

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RECORDINGS_DIR="$DESKTOP_DIR/recordings"
LOOP_FADE_SECONDS=0.5

if ! command -v ffmpeg &>/dev/null; then
  echo "Error: ffmpeg is not installed. Run: brew install ffmpeg"
  exit 1
fi

# Clean this recording's previous takes, and only this recording's.
rm -rf "$RECORDINGS_DIR/$TAKE-"*
rm -f "$RECORDINGS_DIR/pikos-$TAKE-"*.{mp4,jpg}

echo "Recording $TAKE videos..."
echo ""

cd "$DESKTOP_DIR"
RECORD_TAKE="$TAKE" pnpm exec playwright test --config playwright.record.config.ts --reporter=list

encode_take() {
  local take_dir="$1"
  local output
  output="$RECORDINGS_DIR/pikos-$(basename "$take_dir").mp4"

  local camera length fade_at
  camera=$(<"$take_dir/camera")
  length=$(awk '$1 == "duration" { total += $2 } END { print total }' "$take_dir/frames.ffconcat")
  fade_at=$(awk -v length_s="$length" -v fade="$LOOP_FADE_SECONDS" 'BEGIN { print length_s - fade }')

  # The last frame fades into the first, so the loop doesn't jump.
  ffmpeg -y -i "$take_dir/frames.ffconcat" \
    -filter_complex "
      fps=30,$camera,split[story][copy];
      [copy]trim=end_frame=1,loop=loop=-1:size=1,setpts=N/30/TB,fps=30,trim=duration=${LOOP_FADE_SECONDS}[opening];
      [story][opening]xfade=duration=$LOOP_FADE_SECONDS:offset=$fade_at,format=yuv420p" \
    -c:v libx264 \
    -preset veryslow \
    -crf 26 \
    -an \
    -movflags +faststart \
    "$output" \
    -loglevel warning

  # Taken from the finished mp4, so the poster can't drift from the video it fronts.
  ffmpeg -y -ss "$(<"$take_dir/poster-at")" -i "$output" \
    -frames:v 1 -update 1 -vf "scale='min(1440,iw)':-2:flags=lanczos" -q:v 7 "${output%.mp4}.jpg" -loglevel warning

  echo "  $output ($(du -h "$output" | cut -f1)) + .jpg"
}

echo ""
echo "Encoding..."
for take_dir in "$RECORDINGS_DIR/$TAKE-"*/; do
  encode_take "${take_dir%/}"
done
