# The build artifacts the iPhone app's Xcode project needs and git doesn't carry. Sourced by
# ios-device.sh and ios-ui-test.sh, each of which sets ROOT first.

XCFRAMEWORK="$ROOT/apps/ios/PikosCore/Frameworks/PikosFFI.xcframework"
EDITOR_HTML="$ROOT/apps/ios/PikosEditorBridge/Sources/PikosEditorBridge/Resources/editor.html"

stale() {  # <artifact> <sources...>
  local artifact="$1"
  shift
  [ -e "$artifact" ] || return 0
  [ -n "$(find "$@" -newer "$artifact" -type f -not -path '*/node_modules/*' -print -quit 2>/dev/null)" ]
}

# The framework is replaced whole, so the last build may have left out the version this one links.
framework_stale() {  # <version folder, a glob>
  [ -n "$(find "$XCFRAMEWORK" -maxdepth 1 -name "$1" -print -quit 2>/dev/null)" ] || return 0
  stale "$XCFRAMEWORK/Info.plist" "$ROOT/crates" "$ROOT/Cargo.lock"
}

editor_stale() {
  stale "$EDITOR_HTML" "$ROOT/packages/editor-mobile/src" "$ROOT/packages/editor-schema/src"
}

# The cache covers the source files as well as project.yml, so a new file is picked up and an
# unchanged project isn't rewritten, which would cost a rebuild.
generate_project() {
  (cd "$ROOT/apps/ios/Pikos" && xcodegen generate --use-cache --quiet)
}
