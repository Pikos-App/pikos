#!/usr/bin/env bash
# Compact verify: runs check + unit tests, shows one-line-per-step summary.
# On failure, prints the relevant error output.

set -o pipefail

RED='\033[0;31m'
GREEN='\033[0;32m'
DIM='\033[2m'
RESET='\033[0m'

pass() { printf "${GREEN}✓${RESET} %s${DIM} %s${RESET}\n" "$1" "$2"; }
fail() { printf "${RED}✗${RESET} %s\n" "$1"; }

errors=""
overall=0

# No code gate reads a committed .md, so a markdown-only diff skips them. DIFF_BASE is the range
# pre-push and CI are gating; unset means the working tree, which pre-commit cares about.
changed_paths() {
  if [ -n "$DIFF_BASE" ]; then
    git diff --name-only "$DIFF_BASE" 2>/dev/null
  else
    { git diff --name-only HEAD 2>/dev/null
      git diff --name-only --cached 2>/dev/null
      git ls-files --others --exclude-standard 2>/dev/null
    }
  fi | sort -u
}

files=$(changed_paths)

if printf '%s\n' "$files" | grep -q '^docs/.*\.md$' && [ -f scripts/check-doc-footnotes.py ]; then
  if python3 scripts/check-doc-footnotes.py >/dev/null 2>&1; then
    pass "doc-footnotes"
  else
    fail "doc-footnotes"
    python3 scripts/check-doc-footnotes.py 2>&1 | tail -10
    overall=1
  fi
fi

if [ -n "$files" ] && ! printf '%s\n' "$files" | grep -qvE '(\.md|\.txt|LICENSE)$'; then
  pass "docs-only" "code gates skipped, nothing changed that they read"
  exit $overall
fi

# Without this, each gate fails on "turbo: not found", which the summary below filters out, and
# reports a bare failure with no reason.
if [ ! -d node_modules ]; then
  fail "dependencies"
  echo "no dependencies, run pnpm install --frozen-lockfile --offline"
  exit 1
fi

. scripts/lib/turbo-cache.sh

# Auto-fix, skipped in CI where a clean checkout has no changed files.
changed=()
if [ -z "$CI" ]; then
  while IFS= read -r f; do
    [[ -n "$f" && -f "$f" ]] && changed+=("$f")
  done < <(
    { git diff --name-only HEAD 2>/dev/null
      git diff --name-only --cached 2>/dev/null
      git ls-files --others --exclude-standard 2>/dev/null
    } | sort -u | grep -E '\.(ts|tsx|css)$' | grep -E '^(apps/desktop/src|packages/(core|ui)/src)/'
  )

  if [ ${#changed[@]} -gt 0 ]; then
    pnpm exec eslint --fix "${changed[@]}" >/dev/null 2>&1 || true
    pnpm exec prettier --write "${changed[@]}" >/dev/null 2>&1
  fi
fi

tmpdir=$(mktemp -d)

. scripts/lib/gate-timer.sh
gate_begin verify

# The checks run side by side, so each keeps its own time and its own wait for the build slot.
run_check() {
  local name="$1"; shift
  local start; start=$(gate_now_ms)
  if KIT_HEAVY_WAIT_LOG="$tmpdir/$name.wait" "$@" >"$tmpdir/$name.out" 2>&1; then
    echo "pass" > "$tmpdir/$name.status"
  else
    echo "fail" > "$tmpdir/$name.status"
  fi
  echo $(( $(gate_now_ms) - start )) > "$tmpdir/$name.ms"
}

# Every package that declares a typecheck, not a hand-listed few. Turbo hashes content, so
# unchanged packages cost nothing.
run_check "typecheck"         pnpm exec turbo typecheck &
run_check "lint"              pnpm exec turbo lint &
run_check "depcruise"         pnpm exec depcruise apps/desktop/src packages/core/src --config .dependency-cruiser.cjs &
# Every Playwright project is grep-scoped by tag, so an untagged test runs nowhere, silently.
run_check "e2e-tags"          node scripts/check-e2e-tags.mjs &
# app.css's token tiers are generated from packages/ui/src/tokens.ts; nothing else compares the
# two, so an unregenerated edit would ship the old value with every check green.
run_check "ui-tokens"         bash scripts/check-ui-tokens.sh &
# A shipped migration edited in place locks installs out on upgrade; the script says how.
run_check "migrations"        bash scripts/check-migrations-frozen.sh &
# A reader left on the stored body column returns the right page until saves write chunks alone.
run_check "body-reads"        bash scripts/check-body-reads.sh &
# The keyboard registry registers a duplicate combo anyway, so the winner is whichever mounted
# last. A text scan over call sites catches what a runtime check cannot, since the colliding
# owners rarely mount together.
run_check "shortcut-conflicts" node scripts/check-shortcut-conflicts.mjs &
# Pre-push tests only the crates a push reaches, and this is what keeps that selection honest
# against the real crate graph. Reads Cargo manifests only, so it costs a fraction of a second.
run_check "rust-slice"        node --test scripts/rust-affected.test.mjs &
# Which commits a push sends, and whether they are docs and CI alone, decide what pre-push skips.
run_check "push-range"        node --test scripts/push-range.test.mjs &
# The repo's own lint rules: a rule that stops flagging passes every file it was meant to catch.
# Every rule's test, by glob, so a new rule's test can't be left off this list.
run_check "eslint-rules"      node --test scripts/eslint/*.test.mjs &
# Release cleanup removes worktrees and branches, so what it counts as merged is tested.
run_check "merged-cleanup"    node --test scripts/clean-merged-work.test.mjs &
# The build sweep deletes build output after every pull, so what it picks to remove is tested.
run_check "build-sweep"       node --test scripts/cap-build-size.test.mjs &
run_check "flaky-tests"       node --test scripts/flaky-tests.test.mjs &
# CI's real-writer shards each run the tests this split hands them, so a test it drops runs nowhere.
run_check "e2e-shards"        node --test scripts/e2e-shard.test.mjs &
run_check "ci-scope"          node --test scripts/ci-scope.test.mjs &
run_check "screen-review"     node --test scripts/check-screen-review.test.mjs &
run_check "pr-description"    node --test scripts/check-pr-body.test.mjs &
run_check "perf-summary"      node --test scripts/perf-summary.test.mjs &
run_check "log-timings"       node --test scripts/log-timings.test.mjs &
run_check "speed-gate"        node --test scripts/check-speed-gate.test.mjs &
run_check "log-gate"          node --test scripts/check-log-clean.test.mjs &
run_check "egress-session"    node --test scripts/check-egress.test.mjs &
run_check "frame-bars"        node --test scripts/check-frames.test.mjs &
run_check "diff-review"       node --test scripts/check-diff-review.test.mjs &
run_check "app-checks"        node --test scripts/run-app-checks.test.mjs &
run_check "pr-tests"          node --test scripts/check-pr-tests.test.mjs &
run_check "ci-warnings"       node --test scripts/ci-warnings.test.mjs &
run_check "gate-times"        node --test scripts/gate-times.test.mjs &
run_check "updater-manifests" node --test scripts/updater-manifests.test.mjs &
# The tap bump rewrites the CLI formula at each stable release, and a formula that installs a
# bridge the tarball no longer carries fails every `brew install`.
run_check "cli-formula"       env PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s scripts/lib -p 'test_*.py' &
# A job with no timeout holds its runner, and the run's result, for GitHub's six-hour default.
run_check "workflow-timeouts" node scripts/check-workflow-timeouts.mjs &
run_check "timeouts-check"    node --test scripts/check-workflow-timeouts.test.mjs &
# The verify driver runs script in the window on request, so no shipped build may carry it. The
# module refuses to compile in release; this stops a config or script asking for it in the first
# place, which no build in this gate would otherwise notice.
run_check "driver-release"    node scripts/check-verify-driver.mjs &
run_check "driver-check"      node --test scripts/check-verify-driver.test.mjs &
# A behaviour lands with a test claiming its QA row. The master is gitignored, so CI has none to
# read and this gate is local, which is where rows are added.
#
# Listing every Playwright test takes about 8s, so it runs only when the change touches what the
# check reads: the specs and their configs, the qa scripts and owed list, a `// qa:` claim line in
# any file, the workflows and release.sh that decide whether a claim counts, or the master. The
# master is gitignored, so no diff shows its edits; a stamp from the last pass stands in.
qa_master=.agent/qa/full-qa-checklist.md
qa_stamp=$(git rev-parse --git-path qa-rows-passed)
changed_lines() {
  if [ -n "$DIFF_BASE" ]; then
    git diff -U0 "$DIFF_BASE" 2>/dev/null
  else
    git diff -U0 HEAD 2>/dev/null
    git ls-files -z --others --exclude-standard 2>/dev/null | xargs -0 cat 2>/dev/null
  fi
}
# Not `grep -q`: it exits on the first match, the writer upstream dies of SIGPIPE, and under
# pipefail the pipeline reads as no match.
qa_rows_affected() {
  [ -z "$files" ] || [ "$qa_master" -nt "$qa_stamp" ] \
    || printf '%s\n' "$files" \
      | grep -E '^(apps/desktop/(e2e/|playwright[^/]*\.config\.ts$)|scripts/(qa-|release\.sh$)|\.github/workflows/)' >/dev/null \
    || changed_lines | grep -E '^[-+]?[[:space:]]*// qa: ' >/dev/null
}
if [ -f "$qa_master" ]; then
  if qa_rows_affected; then
    run_check "qa-rows"       node scripts/qa-marks.mjs --owed &
  else
    echo "skip" > "$tmpdir/qa-rows.status"
  fi
fi

# SKIP_UNIT_TESTS=1 omits the unit run; CI sets it so the coverage job is the single test pass.
#
# Always the full suite, never `vitest --changed`: it measured slower and burned six times the
# CPU, since vitest rebuilds the module graph on every invocation, and it can't see a spec
# reached only at runtime. Turbo hashes content, so an untouched re-run is free.
if [ -z "$SKIP_UNIT_TESTS" ]; then
  run_check "tests"           pnpm exec turbo test &
fi

# Locally the changed files were just written above, so the check holds them. CI's clean checkout
# has none, so there it reads every tracked file and catches what was committed unformatted.
if [ -n "$CI" ]; then
  run_check "prettier" bash -c 'git ls-files -z | xargs -0 pnpm exec prettier --check --ignore-unknown --log-level warn' &
elif [ ${#changed[@]} -gt 0 ]; then
  run_check "prettier" pnpm exec prettier --check "${changed[@]}" &
fi

wait

checks="typecheck lint prettier depcruise e2e-tags ui-tokens migrations body-reads shortcut-conflicts rust-slice push-range eslint-rules merged-cleanup build-sweep flaky-tests e2e-shards ci-scope screen-review pr-description perf-summary log-timings speed-gate log-gate egress-session frame-bars diff-review app-checks pr-tests ci-warnings gate-times updater-manifests cli-formula workflow-timeouts timeouts-check driver-release driver-check qa-rows tests"

# A check missing from the list above ran, but its result would never be read: it passes whatever
# it found. So one that isn't listed fails, by name.
for f in "$tmpdir"/*.status; do
  name=$(basename "$f" .status)
  case " $checks " in
    *" $name "*) ;;
    *)
      fail "$name"
      errors+="$(printf "\n── %s ──\n%s\n" "$name" "ran, but verify.sh's list of checks doesn't name it, so its result was never read. Add it to \$checks.")"
      overall=1
      ;;
  esac
done

for name in $checks; do
  [ -f "$tmpdir/$name.status" ] || continue
  status=$(cat "$tmpdir/$name.status")
  if [ -f "$tmpdir/$name.ms" ]; then
    ms=$(cat "$tmpdir/$name.ms")
    waited=$(awk '{ n += $1 } END { print n + 0 }' "$tmpdir/$name.wait" 2>/dev/null || echo 0)
    gate_record "$name" "$ms" "${waited:-0}" "$([ "$status" = "pass" ] && echo 0 || echo 1)"
  fi
  if [ "$status" = "pass" ]; then
    pass "$name" "$(gate_seconds "$ms")"
  elif [ "$status" = "skip" ]; then
    pass "$name" "skipped, nothing it reads changed"
  else
    fail "$name"
    if [ "$name" = "tests" ]; then
      filtered=$(cat "$tmpdir/$name.out" | grep -E '(FAIL|Error|✗|×|expected|received|AssertionError)' | head -20)
    else
      filtered=$(sed 's/^@[^:]*:[^:]*: *//' "$tmpdir/$name.out" \
        | grep -vE '(^[[:space:]]*$|cache (hit|miss)|replaying logs|Packages in scope|Running |Remote caching|Tasks:|Cached:|Time:|Failed:|ERROR.*run failed|ELIFECYCLE|ERR_PNPM|command.*exited|• turbo|^> eslint|^> echo|^No lint configured|^> @|^> pnpm|Exit status|^/Users/.*:$)' \
        | tail -10)
    fi
    if [ -n "$filtered" ]; then
      errors+="$(printf "\n── %s ──\n%s\n" "$name" "$filtered")"
    fi
    overall=1
  fi
done

if [ "$(cat "$tmpdir/qa-rows.status" 2>/dev/null)" = "pass" ]; then
  touch "$qa_stamp"
fi

echo ""
if [ $overall -eq 0 ]; then
  printf "${GREEN}All checks passed.${RESET}\n"
else
  printf "${RED}Some checks failed:${RESET}\n"
  echo "$errors"
fi

rm -rf "$tmpdir"
gate_end "$overall"

# Mentions `pnpm cleanup` when build artifacts haven't been swept in over 14 days. The marker is
# written by scripts/cleanup-builds.sh into .git/, so it is per-checkout and survives `cargo clean`.
sweep_marker=".git/last-cleanup-builds"
nag=""
if [ -f "$sweep_marker" ]; then
  last=$(cat "$sweep_marker" 2>/dev/null || echo 0)
  age_days=$(( ( $(date -u +%s) - last ) / 86400 ))
  if [ "$age_days" -ge 14 ]; then
    nag="last sweep was ${age_days}d ago"
  fi
elif [ -d apps/desktop/src-tauri/target ] || [ -d target ]; then
  nag="never swept"
fi
if [ -n "$nag" ]; then
  # Escapes go in the format string; passed through %s they print literally.
  BOLD='\033[1m'
  printf "${DIM}tip:${RESET} build artifacts can pile up (%s) — run ${BOLD}pnpm cleanup${RESET}\n" "$nag"
fi

exit $overall
