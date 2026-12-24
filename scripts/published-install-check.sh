#!/usr/bin/env bash
# qa: INST-02, INST-07:3, UPD-03, CLI-01
# Installs a published release the three ways a person does, on a Mac that has never had Pikos,
# and fails when one of them doesn't work:
#
#   UPD-03   brew install --cask pikos-app/tap/pikos installs this release
#   CLI-01   brew install pikos-app/tap/pikos-cli installs this release, and pikos --help runs
#   INST-02  the .dmg, quarantined as a browser download is and copied out as a drag does, is
#            accepted by Gatekeeper as notarized, and the app in it starts
#   INST-07  that app goes by Pikos and wears the released icon
#
#   scripts/published-install-check.sh [tag]     the latest stable release when no tag is given
#
# It installs into /Applications and the Homebrew prefix, so it runs on a CI runner only. The .dmg
# the cask downloaded is the one opened by hand, so a run counts one download of the .dmg and
# one of the CLI on GitHub.
set -uo pipefail

REPO=${PIKOS_REPO:-Pikos-App/pikos}
TAP=${PIKOS_TAP:-pikos-app/tap}
WORK=$(mktemp -d)

fail=0
pass() { printf '✓ %s\n' "$1"; }
failed() { printf '✗ %s\n' "$1"; fail=1; }

if [ "${CI:-}" != "true" ]; then
  echo "published-install-check.sh installs Pikos into /Applications and the Homebrew prefix, so" >&2
  echo "it runs on a CI runner only. The Homebrew tap workflow runs it when a release publishes." >&2
  exit 2
fi
if [ -e /Applications/Pikos.app ] || command -v pikos >/dev/null; then
  echo "Pikos is already installed here, so an install would prove nothing. Run it on a clean runner." >&2
  exit 2
fi

TAG=${1:-$(gh release view --repo "$REPO" --json tagName --jq '.tagName')}
if [ -z "$TAG" ]; then
  echo "No tag given, and gh couldn't read the latest release of $REPO." >&2
  exit 2
fi
VERSION=${TAG#v}
echo "── installing $TAG"

brew tap "$TAP" >/dev/null

# UPD-03
if brew install --cask "$TAP/pikos"; then
  installed=$(defaults read /Applications/Pikos.app/Contents/Info.plist CFBundleShortVersionString 2>/dev/null)
  if [ "$installed" = "$VERSION" ]; then
    pass "UPD-03 the cask installs Pikos $VERSION"
  else
    failed "UPD-03 the cask installed Pikos ${installed:-<unreadable>}, and $VERSION is published"
  fi
else
  failed "UPD-03 brew install --cask $TAP/pikos failed; its output is above"
fi

# CLI-01
if brew install "$TAP/pikos-cli"; then
  cli_version=$(pikos --version 2>&1)
  if [ "$cli_version" = "pikos $VERSION" ]; then
    pass "CLI-01 the formula installs pikos $VERSION"
  else
    failed "CLI-01 pikos --version says '$cli_version', and $VERSION is published"
  fi
  if pikos --help >/dev/null; then
    pass "CLI-01 pikos --help runs"
  else
    failed "CLI-01 pikos --help failed"
  fi
else
  failed "CLI-01 brew install $TAP/pikos-cli failed; its output is above"
fi

# INST-02. Gatekeeper judges a download by its quarantine flag, which a browser sets and the copy
# Homebrew keeps doesn't carry, so the flag is set here as Safari would.
cached=$(brew --cache --cask "$TAP/pikos")
quarantine="0081;$(printf '%x' "$(date +%s)");Safari;"
if [ ! -f "$cached" ]; then
  failed "INST-02 there's no .dmg in Homebrew's cache to open"
else
  dmg="$WORK/Pikos-macos-universal.dmg"
  cp "$cached" "$dmg"
  xattr -w com.apple.quarantine "$quarantine" "$dmg"

  verdict=$(spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg" 2>&1)
  if [[ "$verdict" == *"accepted"*"Notarized Developer ID"* ]]; then
    pass "INST-02 Gatekeeper accepts the .dmg as notarized"
  else
    failed "INST-02 Gatekeeper's verdict on the .dmg: $verdict"
  fi

  mount="$WORK/mount"
  if hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null; then
    app="$WORK/Applications/Pikos.app"
    mkdir -p "$WORK/Applications"
    ditto "$mount/Pikos.app" "$app"
    hdiutil detach "$mount" >/dev/null
    xattr -w com.apple.quarantine "$quarantine" "$app"

    verdict=$(spctl --assess --type exec --verbose=2 "$app" 2>&1)
    if [[ "$verdict" == *"accepted"*"Notarized Developer ID"* ]]; then
      pass "INST-02 Gatekeeper accepts the dragged app as notarized"
    else
      failed "INST-02 Gatekeeper's verdict on the dragged app: $verdict"
    fi

    # INST-07
    node "$(dirname "$0")/check-app-identity.mjs" stable "$app" || fail=1

    # A quarantined app waits on the first-open prompt, which a person answers with Open.
    xattr -dr com.apple.quarantine "$app"
    binary="$app/Contents/MacOS/$(defaults read "$app/Contents/Info.plist" CFBundleExecutable)"
    open "$app"
    sleep 10
    if pgrep -f "$binary" >/dev/null; then
      pass "INST-02 the dragged app starts and keeps running"
      pkill -f "$binary"
    else
      failed "INST-02 the dragged app didn't stay running 10 s after opening"
    fi
  else
    failed "INST-02 hdiutil couldn't mount the .dmg"
  fi
fi

rm -rf "$WORK"
exit $fail
