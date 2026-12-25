#!/usr/bin/env bash
# Have one agent read what a release changes, for what no gate checks.
#
#   pnpm qa:diff                                       what the next release still has unread
#   scripts/review-release-diff.sh <base> [-- path ...]   any other range, up to HEAD
#
# The first form is what a release waits for. It adds what it finds to .agent/qa/diff-review.md,
# where each finding needs an answer before release.sh goes on (scripts/check-diff-review.mjs).
# The second reads something smaller, like a sync change before it merges, and keeps nothing:
# `scripts/review-release-diff.sh main -- crates/pikos-db/src/replica`.
#
# The gates already check types, lint, formatting, bindings, migrations and copy, so the agent
# looks only for what they can't see. Its answer lands in build/release-review/findings.md.
#
#   RELEASE_REVIEW_MODEL=sonnet   cheaper pass; default is opus, since judgment is the job
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
RELEASE="$(git describe --tags --abbrev=0 --match 'v*')"
IS_RELEASE_READ=""
[ $# -eq 0 ] && IS_RELEASE_READ=1
if [ -n "$IS_RELEASE_READ" ]; then
  BASE="$(node "$ROOT/scripts/check-diff-review.mjs" --since "$RELEASE" --next-base)"
elif [ "$1" = "--" ]; then
  BASE="$RELEASE"
else
  BASE="$1"
fi
HEAD_COMMIT="$(git rev-parse HEAD)"
PATHS=()
while [ $# -gt 0 ]; do
  if [ "$1" = "--" ]; then
    shift
    PATHS=("$@")
    break
  fi
  shift
done
OUT="$ROOT/build/release-review"
MODEL="${RELEASE_REVIEW_MODEL:-opus}"

if ! command -v claude &>/dev/null; then
  echo "claude is not on PATH." >&2
  exit 1
fi
if ! git rev-parse --verify --quiet "$BASE^{commit}" >/dev/null; then
  echo "No commit named $BASE to review from." >&2
  exit 1
fi

mkdir -p "$OUT"
RANGE="$BASE..$HEAD_COMMIT"
SCOPE="${PATHS[*]:-the whole repo}"
git diff --stat "$RANGE" -- ${PATHS[@]+"${PATHS[@]}"} > "$OUT/stat.txt"
if [ ! -s "$OUT/stat.txt" ]; then
  echo "Nothing changed in $RANGE for $SCOPE."
  exit 0
fi

echo "Reviewing $RANGE ($SCOPE) with $MODEL."
claude -p \
  --model "$MODEL" \
  --allowedTools "Read" "Grep" "Glob" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" \
  --permission-mode dontAsk \
  "You are reviewing what a Pikos release changes, before it ships to people's devices. Pikos is a
local-first notes, tasks and calendar app: a Tauri desktop app and a SwiftUI iPhone app over one
Rust core, with iCloud sync between a person's devices. Read AGENTS.md first.

The range is $RANGE, limited to $SCOPE. $OUT/stat.txt lists the files. Read the diffs with
git diff and git show, and the surrounding code with Read and Grep.

Look only for what no automated gate catches. Types, lint, formatting, generated bindings,
frozen migrations and copy rules are already enforced, so say nothing about them. Look for:

1. Sync and data loss. A change that could lose, duplicate or resurrect a person's data, or make
   two devices disagree: replica capture and apply, tombstones, the holding pen, conflict rules,
   migrations that rewrite rows, anything under crates/pikos-db/src/replica.
2. Behaviour changed without a test. A user-visible change whose diff adds or changes no test
   that would fail without it.
3. The Mac and the phone diverging. The same action now behaving differently on the two apps
   when nothing says that's intended.
4. Security and privacy. Data leaving the device, a new network call, a secret or path in a log,
   an input reaching SQL, HTML or a shell.
5. What a change breaks beyond its diff. For each changed function, type, column, command or
   stored format, grep for what calls, reads or stores it outside the diff, including the other
   app and rows older devices already wrote, and say which of those now gets a different answer.

Skip style and anything speculative you can't point at. Answer in markdown and only with findings,
most serious first. Start each on a line of its own with an empty box and its title in bold, then
indent the rest under it: the file and line, what goes wrong for a person, and how sure you are.

- [ ] **What goes wrong, in a few plain words.**
  \`path/to/file.ts:12\` What a person does and what they then see. Sure: high.

With nothing to report, answer with the one line: No findings." \
  > "$OUT/findings.md" 2>"$OUT/review.err" || {
    echo "The review failed; see $OUT/review.err" >&2
    exit 1
  }

if [ -n "$IS_RELEASE_READ" ]; then
  if ! grep -qE '^- \[ \] |^No findings\.' "$OUT/findings.md"; then
    echo "The review answered in no form the release can read; see $OUT/findings.md" >&2
    exit 1
  fi
  KEPT="$ROOT/.agent/qa/diff-review.md"
  # A new release's first read starts the file again.
  [ "$BASE" = "$RELEASE" ] && printf '# What the next release changes, read by an agent\n' > "$KEPT"
  { printf '\n## `%s..%s` · %s\n\n' "$BASE" "$HEAD_COMMIT" "$(date +%Y-%m-%d)"; cat "$OUT/findings.md"; } >> "$KEPT"
  echo "$KEPT"
else
  echo "$OUT/findings.md"
fi
