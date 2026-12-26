#!/usr/bin/env bash
# Picture the last release's desktop screens, for the screen review to compare this one's with.
#
#   scripts/previous-release-tour.sh [output-dir]
#
# Unpacks the last release's tag into a temporary folder, installs it from the local package store
# and runs that release's own tour, so the checkout you're in isn't touched. Output defaults to
# build/previous-release-tour.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/build/previous-release-tour}"
TAG="$(git -C "$ROOT" describe --tags --abbrev=0 --match 'v*' --exclude '*-*')"

SOURCE="$(mktemp -d "${TMPDIR:-/tmp}/pikos-tour.XXXXXX")"
trap 'rm -rf "$SOURCE"' EXIT
git -C "$ROOT" archive "$TAG" | tar -x -C "$SOURCE"
(cd "$SOURCE" && pnpm install --offline --frozen-lockfile --ignore-scripts >/dev/null)

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
(cd "$SOURCE/apps/desktop" && PIKOS_TOUR_OUT="$OUT" pnpm exec playwright test \
  --config playwright.tour.config.ts --reporter=line)
echo "$TAG: $OUT"
