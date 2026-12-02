#!/usr/bin/env bash
# Compiles the Mac app's Icon Composer icon the way `tauri build` does, and prints everything
# actool says. tauri reports a failure here only as "failed to run actool", with none of actool's
# own output, so CI runs this first: a broken icon fails with actool's reason in the log.
#
#   scripts/compile-mac-icon.sh [path/to/App.icon]
#
# The arguments mirror tauri-bundler's create_assets_car_file (src/bundle/macos/icon.rs).

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ICON="${1:-$ROOT/apps/desktop/src-tauri/icons/Pikos.icon}"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/mac-icon.XXXXXX")
trap 'rm -rf "$WORK"' EXIT

echo "Xcode: $(xcode-select -p)"
actool --version --output-format=human-readable-text | grep short-bundle-version

cp -R "$ICON" "$WORK/Icon.icon"
mkdir -p "$WORK/out"
actool "$WORK/Icon.icon" --compile "$WORK/out" \
  --output-format human-readable-text --notices --warnings \
  --output-partial-info-plist "$WORK/out/assetcatalog_generated_info.plist" \
  --app-icon Icon --include-all-app-icons --accent-color AccentColor \
  --enable-on-demand-resources NO --development-region en --target-device mac \
  --minimum-deployment-target 26.0 --platform macosx </dev/null
status=$?

if [ $status -ne 0 ] || [ ! -f "$WORK/out/Assets.car" ]; then
  echo "actool couldn't compile $ICON (exit $status), so tauri build would fail at the same step."
  exit 1
fi
echo "✓ $(basename "$ICON") compiles to Assets.car"
