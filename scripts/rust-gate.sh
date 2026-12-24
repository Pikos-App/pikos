#!/usr/bin/env bash
# The Rust gate: formatting, clippy at zero warnings, and the tests, for both Cargo trees. Pre-push,
# validate.sh and full-gate.sh all run this, so the three can't drift apart.
#
#   scripts/rust-gate.sh                         every workspace crate and the desktop crate
#   scripts/rust-gate.sh --crates "pikos-cli"    those workspace crates; "" for none
#   scripts/rust-gate.sh --no-desktop            leave the desktop crate out
#
# The root workspace is `crates/*` and excludes apps/desktop/src-tauri, so `--all` inside
# src-tauri covers that crate alone. Both trees need their own run.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC_TAURI="$ROOT/apps/desktop/src-tauri"

crates=all
desktop=1
while [ $# -gt 0 ]; do
  case "$1" in
    --crates) crates=$2; shift 2 ;;
    --no-desktop) desktop=0; shift ;;
    *) echo "rust-gate.sh: unknown argument $1. Use --crates \"<names>\" or --no-desktop." >&2; exit 2 ;;
  esac
done

ok() { printf '\033[0;32m✓\033[0m %s\n' "$1"; }

echo "Checking Rust formatting..."
(cd "$ROOT" && cargo fmt --all --check)
(cd "$SRC_TAURI" && cargo fmt --check)
ok "Rust formatting"

if [ -n "$crates" ]; then
  if [ "$crates" = all ]; then
    packages=(--workspace)
  else
    packages=()
    for crate in $crates; do packages+=(-p "$crate"); done
  fi

  echo "Running cargo clippy (${crates})..."
  (cd "$ROOT" && bash scripts/clippy.sh "${packages[@]}" --all-targets --quiet)
  ok "Rust clippy — crates"

  echo "Running cargo test (${crates})..."
  (cd "$ROOT" && cargo test "${packages[@]}" --quiet)
  ok "Rust tests — crates"
fi

if [ "$desktop" = 1 ]; then
  echo "Running cargo clippy (desktop)..."
  (cd "$SRC_TAURI" && bash "$ROOT/scripts/clippy.sh" --all-targets --quiet)
  ok "Rust clippy — desktop"

  echo "Running cargo test (desktop)..."
  (cd "$SRC_TAURI" && cargo test --quiet)
  ok "Rust tests — desktop"
fi
