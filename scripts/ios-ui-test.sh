#!/usr/bin/env bash
set -euo pipefail

# Run the iPhone app's UI tests on a simulator: builds what changed, runs the tests named, prints
# each failure with its file and line and each test that never ran, then one line with the result
# and how long it took.
#
#   scripts/ios-ui-test.sh SettingsTests                       one class
#   scripts/ios-ui-test.sh SettingsTests SpokenRowTests/testX  a class, and single tests from others
#   scripts/ios-ui-test.sh --failed                            what failed or never ran in the last run
#   scripts/ios-ui-test.sh --all                               every class but ScreenTour and SpeedTests,
#                                                              which check nothing a change breaks
#   scripts/ios-ui-test.sh --wide "<why>" ATests BTests        more than one whole class, which is
#                                                              refused without a reason
#   scripts/ios-ui-test.sh --retry …                           the tests that failed run once more after the
#                                                              rest, and one that then passes is listed
#                                                              as flaky
#
# A run takes about 35 seconds to start before its first test, so name everything in one go: all of a
# task's new tests once on the old code to see them fail, then once to see them pass. A change
# to several screens names one test on each, not their classes. After a run that failed, fix it and
# use --failed; beyond that, rerun only a test whose code changed. --all is for scripts/full-gate.sh,
# before a release, never for the end of a task.
#
# A failure that an open backlog item's title already reports is marked "already filed", and --failed
# leaves it out. It still fails the run, and a change to what it covers still runs it by name.
#
# One class runs on one simulator, left open for the next run. More run on two copies of it that
# Xcode starts and closes, since it shares work out by class. A simulator left open for days can stop
# turning apps sideways while saying it did: when every landscape test fails, shut it down. Any other
# open simulator is shut down first unless something is using it, and the run says which.
#
# PIKOS_UI_TEST_DEVICE names another simulator, such as an iPad. TEST_RUNNER_TZ=Asia/Tokyo runs the
# tests at another hour.
#
# RandomMovesTests makes random moves from a seed. A failure names its seed, and this makes the same
# moves again:
#   TEST_RUNNER_PIKOS_MOVES_SEED=7 TEST_RUNNER_PIKOS_MOVES=90 scripts/ios-ui-test.sh RandomMovesTests
#
# The build, the log and the result bundle are in target/ios-ui-test, and a retry's own log and bundle
# are beside them.

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="$ROOT/apps/ios/Pikos/Pikos.xcodeproj"
TESTS="$ROOT/apps/ios/PikosUITests/Sources"
OUT="$ROOT/target/ios-ui-test"
LOG="$OUT/run.log"
BUNDLE="$OUT/run.xcresult"
RETRY_LOG="$OUT/retry.log"
RETRY_BUNDLE="$OUT/retry.xcresult"
RESULTS="$ROOT/scripts/lib/ios_ui_results.py"
LAST_RUN=("$OUT/results.json" --asked "$OUT/asked.txt" --backlog "$ROOT/.agent/backlog")
OWN_DEVICE="Pikos UI Tests"
DEVICE="${PIKOS_UI_TEST_DEVICE:-$OWN_DEVICE}"
# A run stops when no test, no move of a random run and no launch of the app has shown in the log for
# this long. Outside the screen tour the slowest test takes a minute or two and a cold simulator about
# two to start; each tour section is one test that can take nearly seven minutes at the largest text
# size.
STALL_SECONDS=240
TOUR_STALL_SECONDS=480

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
failed=0
wide=""
names=()
retry=0
while [ $# -gt 0 ]; do
  case "$1" in
    --all) all=1 ;;
    --failed) failed=1 ;;
    --wide)
      wide="${2:-}"
      case "$wide" in
        *" "*) shift ;;
        *) fail "--wide takes the reason in quotes, like --wide \"the shared row changed\"" ;;
      esac
      ;;
    --retry) retry=1 ;;
    -*) fail "no option $1; see the top of scripts/ios-ui-test.sh" ;;
    *) names+=("$1") ;;
  esac
  shift
done

if [ "$failed" = 1 ]; then
  [ "$all" = 0 ] && [ ${#names[@]} -eq 0 ] || fail "--failed picks the tests itself, so pass it without --all or names"
  again="$(python3 "$RESULTS" rerun "${LAST_RUN[@]}")" || exit 1
  if [ -z "$again" ]; then
    echo "Nothing to rerun from the last run."
    exit 0
  fi
  names=($again)
fi

selection=()
asked=()
whole=()
for arg in ${names[@]+"${names[@]}"}; do
  class="${arg%%/*}"
  file="$(class_file "$class")"
  [ -n "$file" ] || fail "no UI test class $class in apps/ios/PikosUITests/Sources"
  if [ "$arg" != "$class" ]; then
    test="${arg#*/}"
    # xcodebuild runs nothing for a test it can't find, and says nothing about it.
    grep -qE "func $test\(" "$file" || fail "$class has no test $test"
    asked+=("$arg")
  else
    whole+=("$class")
    asked+=($(tests_in "$file"))
  fi
  selection+=("-only-testing:PikosUITests/$arg")
done

whole_classes=$(printf '%s\n' ${whole[@]+"${whole[@]}"} | sort -u | grep -c . || true)
if [ "$whole_classes" -gt 1 ] && [ -z "$wide" ]; then
  fail "that's $whole_classes whole classes, and a run takes one. Keep the class you changed and name one test on each other screen, like SettingsTests ListTests/testX. If it really needs them all, say why: --wide \"<why>\""
fi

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

for arg in ${names[@]+"${names[@]}"}; do
  if [ "${arg%%/*}" = ScreenTour ]; then
    STALL_SECONDS=$TOUR_STALL_SECONDS
  fi
done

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

run_tests() {  # <simulators> <bundle> <only-testing or skip-testing option>...
  local simulators="$1" bundle="$2" parallel=YES
  shift 2
  if [ "$simulators" = 1 ]; then
    parallel=NO
    # Booted here, not by xcodebuild, so it stays open for the next run.
    xcrun simctl bootstatus "$SIM" -b >/dev/null
  fi

  xcodebuild test-without-building \
    -project "$PROJECT" -scheme Pikos -derivedDataPath "$OUT/build" \
    -destination "platform=iOS Simulator,id=$SIM" \
    -parallel-testing-enabled "$parallel" -parallel-testing-worker-count "$simulators" \
    -collect-test-diagnostics never \
    -resultBundlePath "$bundle" \
    "$@"
}

# Returns the run's own exit code, or 124 when the log has shown no progress for STALL_SECONDS.
watch_run() {  # <pid> <log>
  local finished=0 now last=$SECONDS
  while kill -0 "$1" 2>/dev/null; do
    sleep 2
    now=$(grep -ciE "^Test Case .* (passed|failed|skipped)|Move [0-9]+ of [0-9]+:|IDELaunchParametersSnapshot: no debugger version" "$2" || true)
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

read_results() {  # <bundle> <json>
  xcrun xcresulttool get test-results tests --path "$1" >"$2" 2>/dev/null || {
    rm -f "$2"
    return 1
  }
}

# Runs what failed once more and folds how it went into the run's results. Xcode's own
# -retry-tests-on-failure repeats tests that passed too, which nearly doubles a full run.
retry_failures() {
  local again=() selection=() test
  again=($(python3 "$RESULTS" failed "$OUT/results.json"))
  [ ${#again[@]} -gt 0 ] || return 0
  for test in "${again[@]}"; do selection+=("-only-testing:PikosUITests/$test"); done

  step "running the ${#again[@]} that failed once more"
  : >"$RETRY_LOG"
  run_tests 1 "$RETRY_BUNDLE" "${selection[@]}" >"$RETRY_LOG" 2>&1 &
  rc=0
  watch_run $! "$RETRY_LOG" || rc=$?

  if [ "$rc" = 124 ] || ! read_results "$RETRY_BUNDLE" "$OUT/retry.json"; then
    rc=1
    echo "The retry stalled or left no results, so these are the first run's; its log is $RETRY_LOG"
    return 0
  fi
  python3 "$RESULTS" merge "$OUT/results.json" "$OUT/retry.json"
}

started=$SECONDS
mkdir -p "$OUT"
: >"$OUT/flaky.txt"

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
# Signed ad hoc, since an unsigned build has no App Group, where the widgets read the workspace.
if ! xcodebuild build-for-testing -project "$PROJECT" -scheme Pikos -derivedDataPath "$OUT/build" \
  -destination "platform=iOS Simulator,id=$SIM" CODE_SIGN_IDENTITY=- >"$OUT/build.log" 2>&1; then
  grep -E "error:" "$OUT/build.log" | sort -u || tail -n 20 "$OUT/build.log"
  fail "the build failed; its log is $OUT/build.log"
fi
built=$SECONDS

step "running on $DEVICE"
# After the build, so a build that fails leaves --failed the run before it, and before the tests, so a
# stopped run leaves none.
rm -rf "$BUNDLE" "$RETRY_BUNDLE" "$RETRY_LOG" "$OUT/results.json" "$OUT/retry.json"
printf '%s\n' "${asked[@]}" | sort -u >"$OUT/asked.txt"
: >"$LOG"
run_tests "$SIMULATORS" "$BUNDLE" "${selection[@]}" >"$LOG" 2>&1 &
rc=0
watch_run $! "$LOG" || rc=$?
if [ "$rc" = 124 ]; then
  grep -E "^Test Case .*started" "$LOG" | tail -n 1 || true
  fail "no test finished in $((STALL_SECONDS / 60)) minutes, so the run was stopped; its log is $LOG"
fi

read_results "$BUNDLE" "$OUT/results.json" || {
  tail -n 20 "$LOG"
  fail "the run left no results; its log is $LOG"
}
[ "$retry" = 0 ] || retry_failures
python3 "$RESULTS" report "${LAST_RUN[@]}" --root "$ROOT" --simulators "$SIMULATORS" \
  --seconds $((SECONDS - built)) --total $((SECONDS - started)) --flaky "$OUT/flaky.txt" || rc=1
[ -z "$wide" ] || echo "Run wide: $wide"
if [ "$rc" != 0 ]; then
  retried=""
  [ ! -e "$RETRY_BUNDLE" ] || retried=", the retry's in $RETRY_BUNDLE"
  next=""
  again="$(python3 "$RESULTS" rerun "${LAST_RUN[@]}" 2>/dev/null)"
  [ -z "$again" ] || next="
Once it's fixed, rerun only what failed: scripts/ios-ui-test.sh --failed"
  fail "the run failed; its log is $LOG and its screenshots are in $BUNDLE$retried$next"
fi
