#!/usr/bin/env bash
# Every suite, the slow ones too: the unit suite, the whole Rust workspace, both e2e lanes, and
# the iPhone's package tests and UI flows. kit's runner runs this once a day before its first task
# (`adr 243`), since held work reaches no CI until it is pushed. Run it by hand before a release,
# or whenever you want the whole picture.
#
#   scripts/full-gate.sh
#
# A test that fails and then passes on a retry doesn't fail the run: one that does would block
# every task for a fault none of them caused. Each is written to $KIT_FLAKY_OUT, one per line,
# where kit files it as a backlog item; without kit, the names are printed at the end. A test that
# fails twice fails the run.

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

OUT="$ROOT/build/full-gate"
mkdir -p "$OUT"
FLAKY="${KIT_FLAKY_OUT:-$OUT/flaky.txt}"
: >"$FLAKY"
failed=()

step() {  # <name> <command...>
  local name=$1
  shift
  printf '\n── %s\n' "$name"
  "$@" || failed+=("$name")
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

rust_workspace() {
  bash scripts/clippy.sh --workspace --all-targets --quiet \
    && cargo test --workspace --quiet \
    && (cd apps/desktop/src-tauri && bash ../../../scripts/clippy.sh --all-targets --quiet && cargo test --quiet)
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

# The first iPhone the machine lists, preferring the one the screen tour uses.
simulator() {
  local devices id
  devices=$(xcrun simctl list devices available -j)
  id=$(jq -r '[.devices[][] | select(.name == "iPhone 17 Pro")][0].udid // empty' <<<"$devices")
  [ -n "$id" ] || id=$(jq -r '[.devices | to_entries[] | select(.key | test("iOS")) | .value[] | select(.name | startswith("iPhone"))] | last.udid // empty' <<<"$devices")
  printf '%s' "$id"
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

  (cd apps/ios/Pikos && xcodegen generate >/dev/null) || return 1
  local sim
  sim=$(simulator)
  [ -n "$sim" ] || { echo "No iPhone simulator is installed; add one in Xcode's Settings › Components."; return 1; }
  # From a fresh boot, which xcodebuild does itself. A simulator left running stopped turning apps
  # sideways while still reporting each turn as made, and every landscape test failed until a reboot.
  xcrun simctl shutdown "$sim" >/dev/null 2>&1
  xcodebuild test \
    -project apps/ios/Pikos/Pikos.xcodeproj \
    -scheme Pikos \
    -destination "platform=iOS Simulator,id=$sim" \
    -only-testing:PikosUITests \
    -retry-tests-on-failure -test-iterations 2 \
    CODE_SIGNING_ALLOWED=NO >"$OUT/ios-ui.log" 2>&1
  local rc=$?
  tail -n 40 "$OUT/ios-ui.log"
  # A case that has both a failed and a passed line needed its retry.
  grep -oE "Test Case '[^']+' (passed|failed)" "$OUT/ios-ui.log" \
    | sed -E "s/^Test Case '([^']+)' (passed|failed)$/\2 \1/" | sort -u \
    | awk '{ t = $0; sub(/^[a-z]+ /, "", t); seen[t] = seen[t] " " $1 } END { for (t in seen) if (seen[t] ~ /passed/ && seen[t] ~ /failed/) print "iPhone › " t }' \
    >>"$FLAKY"
  return $rc
}

step "unit suite and checks" unit_suite
step "Rust workspace" rust_workspace
step "e2e, mock lane" e2e_lane e2e-mock pnpm --filter @pikos/desktop exec playwright test --project=e2e --grep @mock-only
step "e2e, real writer" e2e_lane e2e-bridge pnpm --filter @pikos/desktop exec playwright test --config playwright.bridge.config.ts
step "iPhone" iphone

printf '\n'
if [ -s "$FLAKY" ]; then
  echo "Passed only on a retry:"
  sed 's/^/  /' "$FLAKY"
fi
if [ ${#failed[@]} -gt 0 ]; then
  printf 'Failed: %s\n' "${failed[*]}"
  exit 1
fi
echo "Every suite passed."
