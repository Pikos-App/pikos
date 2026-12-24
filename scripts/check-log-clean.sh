#!/usr/bin/env bash
# Fail when the app's own log carries warnings or errors nobody has accounted for.
#
#   scripts/check-log-clean.sh [--since YYYY-MM-DD] [--build path-to-app] path-to-log
#
# --build skips lines older than that app's binary, which a replaced build wrote, and fails unless
# the app has been opened since, so a fresh build can't pass on an empty log.
#
# Not part of `pnpm verify`: the log only exists where the app has run, and CI never runs it.
# It is a release-time gate, run against a machine that has been using the build.
#
# The path is required: the installed app's log is a real workspace's, personal data no session
# may read, and it records the previous version, not the build under test.
#
# A WARN the app emits about itself is either a defect or a line that should not be there.
# Left ungated, warnings nobody acts on train everyone to scroll past the next one.
#
# EXPECTED holds patterns that are known and accounted for. An entry claims the line is
# understood, not that it is harmless.

set -uo pipefail

LOG=""
SINCE=""
BUILD=""

while [ $# -gt 0 ]; do
  case "$1" in
    --since) SINCE="$2"; shift 2 ;;
    --build) BUILD="$2"; shift 2 ;;
    *) LOG="$1"; shift ;;
  esac
done

if [ -z "$LOG" ]; then
  echo "usage: scripts/check-log-clean.sh [--since YYYY-MM-DD] [--build path-to-app] path-to-log" >&2
  exit 2
fi

if [ ! -f "$LOG" ]; then
  echo "[log-check] no log at $LOG — run the app first" >&2
  exit 1
fi

# Each pattern is an extended regex matched against the whole line.
EXPECTED=(
  # Only ever emitted by an unbundled dev build; the packaged app takes the
  # real UNUserNotificationCenter path and never logs this.
  'un_setup_unavailable \(unbundled build\)'
  # macOS answers a request this way when notifications are switched off for Pikos in System
  # Settings. An unsigned build gets the same answer, and qa-build.sh refuses to make one.
  'un_authorization granted=false error=Notifications are not allowed for this application'
  # An imported note names an image its folder doesn't have, which the import reports on screen.
  '\[IPC\] save_asset failed \(NotFound\)'
  "images in the import couldn't be copied \| StorageError\(NotFound\) from save_asset"
)

filtered=$(mktemp)
trap 'rm -f "$filtered"' EXIT

if [ -n "$SINCE" ]; then
  awk -v since="[$SINCE]" '$0 >= since' "$LOG" > "$filtered"
else
  cp "$LOG" "$filtered"
fi

if [ -n "$BUILD" ]; then
  binary=$(find "$BUILD/Contents/MacOS" -type f 2>/dev/null | head -1)
  if [ -z "$binary" ]; then
    echo "[log-check] no app at $BUILD — build it first" >&2
    exit 1
  fi

  # The log's own clock is UTC.
  built=$(node -p 'fs.statSync(process.argv[1]).mtime.toISOString().slice(0, 19).replace("T", "][")' "$binary")
  awk -v built="[$built]" '$0 >= built' "$filtered" > "$filtered.build"
  mv "$filtered.build" "$filtered"

  if ! grep -qE 'Pikos .* starting on' "$filtered"; then
    echo "[log-check] $BUILD hasn't been opened since it was built, so its log says nothing" >&2
    exit 1
  fi
fi

hits=$(grep -E '\[(WARN|ERROR)\]' "$filtered" || true)

for pattern in "${EXPECTED[@]}"; do
  hits=$(printf '%s\n' "$hits" | grep -vE "$pattern" || true)
done

hits=$(printf '%s\n' "$hits" | sed '/^$/d')

# A second Pikos against one profile means two schedulers and two sync loops over one SQLite
# file, and it shows up only as a doubled reminder. The single-instance guard should make this
# unreachable, so a mismatch means the guard did not hold.
starts=$(grep -cE 'Pikos .* starting on' "$filtered" || true)
schedulers=$(grep -cF 'Notification scheduler started' "$filtered" || true)
versions=$(grep -oE 'Pikos [^ ]+ starting on' "$filtered" | sort -u | wc -l | tr -d ' ')

instance_fault=""
if [ "$starts" -ne "$schedulers" ]; then
  instance_fault="${starts} launch(es) but ${schedulers} scheduler(s)"
elif [ "$versions" -gt 1 ]; then
  instance_fault="$(grep -oE 'Pikos [^ ]+ starting on' "$filtered" | sort -u | tr '\n' ' ')"
fi

if [ -z "$hits" ] && [ -z "$instance_fault" ]; then
  echo "[log-check] clean${SINCE:+ since $SINCE}"
  exit 0
fi

if [ -n "$instance_fault" ]; then
  echo
  echo "[log-check] more than one Pikos ran against this profile: ${instance_fault}"
  echo "  Every launch starts exactly one scheduler, and every launch in a session"
  echo "  reports the same version. Check for a second copy of the app."
fi

if [ -z "$hits" ]; then
  echo
  exit 1
fi

# Collapse ids and timestamps so a recurring line reports once with a count.
echo
echo "[log-check] unaccounted warnings and errors${SINCE:+ since $SINCE}:"
echo
printf '%s\n' "$hits" \
  | sed -E 's/^\[[0-9-]+\]\[[0-9:]+\]//' \
  | sed -E 's/[0-9a-f]{8}-[0-9a-f-]{27}/<id>/g' \
  | sed -E 's/[0-9]+×/<n>×/g' \
  | sort | uniq -c | sort -rn \
  | sed 's/^/  /'
echo
echo "  Fix each one, or add it to EXPECTED with the reason it is not a defect."
echo "  First and last occurrence of each tells you whether it is still live."
echo
exit 1
