#!/usr/bin/env bash
set -euo pipefail

# Run the iPhone app's UI tests on a simulator: builds what changed, runs the tests named, prints
# each failure with its file and line and each test that never ran, then one line with the result
# and how long it took.
#
#   scripts/ios-ui-test.sh SettingsTests                       one class
#   scripts/ios-ui-test.sh SettingsTests SpokenRowTests/testX  any mix of classes and tests
#   scripts/ios-ui-test.sh --all                               every class but ScreenTour and SpeedTests,
#                                                              which check nothing a change breaks
#   scripts/ios-ui-test.sh --retry …                           a failed test runs once more, and one
#                                                              that then passes is listed as flaky
#
# A run takes about 35 seconds to start before its first test, so name everything in one go: all of a
# task's new tests once on the old code to see them fail, then once to see them pass. After that,
# rerun only a test that failed or whose code changed. --all is for scripts/full-gate.sh, before a
# release, never for the end of a task.
#
# One class runs on one simulator, left open for the next run. More run on two copies of it that
# Xcode starts and closes, since it shares work out by class. A simulator left open for days can stop
# turning apps sideways while saying it did: when every landscape test fails, shut it down. Any other
# open simulator is shut down first unless something is using it, and the run says which.
#
# PIKOS_UI_TEST_DEVICE names another simulator, such as an iPad. TEST_RUNNER_TZ=Asia/Tokyo runs the
# tests at another hour.
#
# The build, the log and the result bundle are in target/ios-ui-test.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="$ROOT/apps/ios/Pikos/Pikos.xcodeproj"
TESTS="$ROOT/apps/ios/PikosUITests/Sources"
OUT="$ROOT/target/ios-ui-test"
LOG="$OUT/run.log"
BUNDLE="$OUT/run.xcresult"
OWN_DEVICE="Pikos UI Tests"
DEVICE="${PIKOS_UI_TEST_DEVICE:-$OWN_DEVICE}"
# The slowest single test takes about a minute, and a cold simulator about two to start.
STALL_SECONDS=480

. "$ROOT/scripts/lib/ios-build-inputs.sh"

step() { printf '\033[1m▶ %s\033[0m\n' "$1"; }
fail() { printf '\033[31merror:\033[0m %s\n' "$1" >&2; exit 1; }

class_file() {  # <class>
  grep -rlE "class $1\b" "$TESTS" | head -n 1 || true
}

tests_in() {  # <class file>
  local class
  class="$(basename "$1" .swift)"
  sed -nE "s|^ *func (test[A-Za-z0-9_]*)\(.*|$class/\1|p" "$1"
}

all=0
selection=()
asked=()
options=()
for arg in "$@"; do
  case "$arg" in
    --all) all=1 ;;
    # A failed assertion ends the test process here, and a retry in the same process is lost with it.
    --retry) options+=(-retry-tests-on-failure -test-iterations 2 -test-repetition-relaunch-enabled YES) ;;
    -*) fail "no option $arg; see the top of scripts/ios-ui-test.sh" ;;
    *)
      class="${arg%%/*}"
      file="$(class_file "$class")"
      [ -n "$file" ] || fail "no UI test class $class in apps/ios/PikosUITests/Sources"
      if [ "$arg" != "$class" ]; then
        test="${arg#*/}"
        # xcodebuild runs nothing for a test it can't find, and says nothing about it.
        grep -qE "func $test\(" "$file" || fail "$class has no test $test"
        asked+=("$arg")
      else
        asked+=($(tests_in "$file"))
      fi
      selection+=("-only-testing:PikosUITests/$arg")
      ;;
  esac
done
if [ "$all" = 1 ]; then
  [ ${#selection[@]} -eq 0 ] || fail "--all runs every class, so pass it or names, not both"
  selection=(-only-testing:PikosUITests -skip-testing:PikosUITests/ScreenTour -skip-testing:PikosUITests/SpeedTests)
  for file in "$TESTS"/*.swift; do
    case "$(basename "$file")" in
      ScreenTour.swift | SpeedTests.swift) ;;
      *) asked+=($(tests_in "$file")) ;;
    esac
  done
fi
[ ${#selection[@]} -gt 0 ] || fail "name the test classes or tests to run, like SettingsTests or SettingsTests/testX, or pass --all"

# Timed over 24 tests in six classes on an M2 with 16 GB: one simulator took 381s, two 294s, and three
# 358s with two tests failing.
SIMULATORS=1
if [ "$all" = 1 ] || [ "$(printf '%s\n' "${selection[@]}" | cut -d/ -f2 | sort -u | wc -l)" -gt 1 ]; then
  SIMULATORS=2
fi

simulator() {
  xcrun simctl list devices available -j |
    jq -r --arg name "$DEVICE" '[.devices[][] | select(.name == $name)][0].udid // empty'
}

kill_tree() {  # <signal> <pid>
  local child
  for child in $(pgrep -P "$2"); do kill_tree "$1" "$child"; done
  kill "-$1" "$2" 2>/dev/null || true
}

run_tests() {
  local parallel=YES
  if [ "$SIMULATORS" = 1 ]; then
    parallel=NO
    # Booted here, not by xcodebuild, so it stays open for the next run.
    xcrun simctl bootstatus "$SIM" -b >/dev/null
  fi

  xcodebuild test-without-building \
    -project "$PROJECT" -scheme Pikos -derivedDataPath "$OUT/build" \
    -destination "platform=iOS Simulator,id=$SIM" \
    -parallel-testing-enabled "$parallel" -parallel-testing-worker-count "$SIMULATORS" \
    -collect-test-diagnostics never \
    -resultBundlePath "$BUNDLE" \
    "${selection[@]}" ${options[@]+"${options[@]}"}
}

# Returns the run's own exit code, or 124 when no test has finished for STALL_SECONDS.
watch_run() {  # <pid>
  local finished=0 now last=$SECONDS
  while kill -0 "$1" 2>/dev/null; do
    sleep 2
    now=$(grep -ciE "^Test Case .* (passed|failed|skipped)" "$LOG" || true)
    if [ "$now" != "$finished" ]; then
      finished=$now
      last=$SECONDS
    elif [ $((SECONDS - last)) -ge "$STALL_SECONDS" ]; then
      kill_tree TERM "$1"
      sleep 5
      kill_tree KILL "$1"
      return 124
    fi
  done
  wait "$1"
}

started=$SECONDS
mkdir -p "$OUT"
: >"$OUT/flaky.txt"
printf '%s\n' "${asked[@]}" | sort -u >"$OUT/asked.txt"

python3 "$ROOT/scripts/lib/close_idle_simulators.py" --keep "$DEVICE"

if framework_stale 'ios-arm64*-simulator'; then
  step "the Rust changed: rebuilding the framework"
  PIKOS_IOS_TARGETS="aarch64-apple-ios-sim aarch64-apple-darwin" bash "$ROOT/scripts/build-ios-framework.sh"
fi
if editor_stale; then
  step "the editor changed: rebuilding its bundle"
  bash "$ROOT/scripts/build-editor-bundle.sh"
fi
generate_project

SIM="$(simulator)"
if [ -z "$SIM" ] && [ "$DEVICE" = "$OWN_DEVICE" ]; then
  SIM="$(xcrun simctl create "$OWN_DEVICE" "iPhone 17 Pro")" ||
    fail "couldn't create an iPhone 17 Pro simulator; add an iOS simulator in Xcode's Settings › Components"
fi
[ -n "$SIM" ] || fail "no simulator named $DEVICE; xcrun simctl list devices lists them"

step "building"
if ! xcodebuild build-for-testing -project "$PROJECT" -scheme Pikos -derivedDataPath "$OUT/build" \
  -destination "platform=iOS Simulator,id=$SIM" CODE_SIGNING_ALLOWED=NO >"$OUT/build.log" 2>&1; then
  grep -E "error:" "$OUT/build.log" | sort -u || tail -n 20 "$OUT/build.log"
  fail "the build failed; its log is $OUT/build.log"
fi
built=$SECONDS

step "running on $DEVICE"
rm -rf "$BUNDLE"
: >"$LOG"
run_tests >"$LOG" 2>&1 &
rc=0
watch_run $! || rc=$?
if [ "$rc" = 124 ]; then
  grep -E "^Test Case .*started" "$LOG" | tail -n 1 || true
  fail "no test finished in $((STALL_SECONDS / 60)) minutes, so the run was stopped; its log is $LOG"
fi

xcrun xcresulttool get test-results tests --path "$BUNDLE" >"$OUT/results.json" 2>/dev/null || {
  tail -n 20 "$LOG"
  fail "the run left no results; its log is $LOG"
}
python3 "$ROOT/scripts/lib/ios_ui_results.py" "$OUT/results.json" --root "$ROOT" --simulators "$SIMULATORS" \
  --seconds $((SECONDS - built)) --total $((SECONDS - started)) --asked "$OUT/asked.txt" --flaky "$OUT/flaky.txt" || rc=1
[ "$rc" = 0 ] || fail "the run failed; its log is $LOG and its screenshots are in $BUNDLE"
