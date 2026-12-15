#!/usr/bin/env bash
# Every suite, the slow ones too: the unit suite, the whole Rust workspace, both e2e lanes, and
# the iPhone's package tests and UI flows (not its screen tour, ios-screen-tour.sh, or its speed
# tests, ios-speed.sh). Run it by hand whenever you want the whole picture of work held on a
# branch, which reaches no CI until it is pushed. kit's runner no longer runs it before a run's
# first task: a start waited most of an hour on it.
#
#   scripts/full-gate.sh
#   scripts/full-gate.sh --release
#
# A release runs it with --release, which adds the desktop's perf and scale benchmarks against a
# production build, held to their thresholds rather than CI's warn-only perf run. A --release run
# that passes on a clean tree writes the commit to .agent/qa/full-gate-passed, and release.sh
# refuses a tag from any other commit.
#
# A test that fails and then passes on a retry doesn't fail the run. Each is written to
# $KIT_FLAKY_OUT, one per line, where kit files it as a backlog item; without kit, the names are
# printed at the end. A test that fails twice fails the run.

set -uo pipefail

RELEASE=""
case "${1:-}" in
  "") ;;
  --release) RELEASE=1 ;;
  *) echo "Usage: scripts/full-gate.sh [--release]" >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

FULL_GATE_RECORD="$ROOT/.agent/qa/full-gate-passed"
START_COMMIT=$(git rev-parse HEAD)
START_CLEAN=""
[ -z "$(git status --porcelain --untracked-files=no)" ] && START_CLEAN=1

OUT="$ROOT/build/full-gate"
mkdir -p "$OUT"
FLAKY="${KIT_FLAKY_OUT:-$OUT/flaky.txt}"
: >"$FLAKY"
failed=()

. scripts/lib/gate-timer.sh
gate_begin full-gate

step() {  # <name> <command...>
  local name=$1
  shift
  printf '\n── %s\n' "$name"
  gate_step "$name" "$@" || failed+=("$name")
}

# turbo replays every package that passed, so the rerun re-runs only what failed. Passing then
# means the failure didn't hold, which is flaky at the package's grain: vitest's reporters don't
# say which test needed the second go.
unit_suite() {
  pnpm verify && return 0
  echo "The unit suite failed; running it again to tell a flaky test from a broken one."
  pnpm verify || return 1
  echo "unit suite: a package failed once and passed on the rerun (pnpm verify)" >>"$FLAKY"
}

# Both lanes, as CI splits them: the mock lane runs only what is tagged @mock-only, the real
# writer runs everything else. One retry each, and flaky-tests.mjs names whatever needed it.
e2e_lane() {  # <report name> <command...>
  local report="$OUT/$1.json"
  shift
  PLAYWRIGHT_JSON_OUTPUT_NAME="$report" "$@" --retries=1 --reporter=list,json
  local rc=$?
  [ -s "$report" ] && node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { flakyTests } from "./scripts/flaky-tests.mjs";
    for (const name of flakyTests(JSON.parse(readFileSync(process.argv[1], "utf8")))) console.log("e2e › " + name);
  ' "$report" >>"$FLAKY"
  return $rc
}

# The package suites need no simulator. The UI flows retry a failure once, and a test that
# failed and then passed is flaky.
iphone() {
  PIKOS_IOS_TARGETS="aarch64-apple-ios-sim aarch64-apple-darwin" bash scripts/build-ios-framework.sh \
    && bash scripts/build-editor-bundle.sh \
    && swift test --package-path apps/ios/PikosCore \
    && swift test --package-path apps/ios/PikosEditorBridge \
    && swift test --package-path apps/apple/PikosSync \
    || return 1

  bash scripts/ios-ui-test.sh --all --retry
  local rc=$?
  sed 's/^/iPhone › /' target/ios-ui-test/flaky.txt >>"$FLAKY"
  return $rc
}

python3 scripts/lib/close_idle_simulators.py --keep "${PIKOS_UI_TEST_DEVICE:-Pikos UI Tests}"

step "unit suite and checks" unit_suite
step "Rust workspace" bash scripts/rust-gate.sh
step "e2e, mock lane" e2e_lane e2e-mock pnpm --filter @pikos/desktop exec playwright test --project=e2e --grep @mock-only
step "e2e, real writer" e2e_lane e2e-bridge pnpm --filter @pikos/desktop exec playwright test --config playwright.bridge.config.ts
step "iPhone" iphone
if [ -n "$RELEASE" ]; then
  step "desktop production build" env VITE_TEST_MODE=true pnpm --filter @pikos/desktop build
  step "perf benchmarks" pnpm --filter @pikos/desktop exec playwright test --config playwright.perf.config.ts
  step "scale benchmarks" pnpm --filter @pikos/desktop exec playwright test --config playwright.scale.config.ts
fi

printf '\n'
if [ -s "$FLAKY" ]; then
  echo "Passed only on a retry:"
  sed 's/^/  /' "$FLAKY"
fi
if [ ${#failed[@]} -gt 0 ]; then
  gate_end 1
  printf 'Failed: %s\n' "${failed[*]}"
  exit 1
fi
gate_end 0
echo "Every suite passed."

if [ -n "$RELEASE" ]; then
  if [ -z "$START_CLEAN" ] || [ "$(git rev-parse HEAD)" != "$START_COMMIT" ]; then
    echo "Not recorded for release: the tree had uncommitted changes or HEAD moved during the run,"
    echo "so the result isn't this commit's. Commit, then run scripts/full-gate.sh --release again."
    exit 1
  fi
  mkdir -p "$(dirname "$FULL_GATE_RECORD")"
  echo "$START_COMMIT $(date +%Y-%m-%d)" >"$FULL_GATE_RECORD"
  echo "Recorded for release: $START_COMMIT."
fi
