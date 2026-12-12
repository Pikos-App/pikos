# The build artifacts the iPhone app's Xcode project needs and git doesn't carry. Sourced by
# ios-device.sh, ios-speed.sh and ios-ui-test.sh, each of which sets ROOT and `step` first.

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

# The simulator's and the Mac's versions too, or the next `swift test` here has nothing to link.
build_phone_framework() {
  framework_stale ios-arm64 || return 0
  step "the Rust changed, or the last build left the phone out: rebuilding the framework"
  PIKOS_IOS_TARGETS="aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin" \
    bash "$ROOT/scripts/build-ios-framework.sh"
}

editor_stale() {
  stale "$EDITOR_HTML" "$ROOT/packages/editor-mobile/src" "$ROOT/packages/editor-schema/src"
}

# The cache covers the source files as well as project.yml, so a new file is picked up and an
# unchanged project isn't rewritten, which would cost a rebuild.
generate_project() {
  (cd "$ROOT/apps/ios/Pikos" && xcodegen generate --use-cache --quiet)
}
