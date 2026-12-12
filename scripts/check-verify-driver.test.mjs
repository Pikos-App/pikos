import assert from "node:assert/strict";
import { test } from "node:test";

import { IDENTIFIER, problems } from "./check-verify-driver.mjs";

const cargo = `[package]
name = "pikos"

[features]
bench = []
verify-driver = [
  "dep:base64",
]

[dependencies]
serde = "1"
`;

const overlay = { identifier: IDENTIFIER, plugins: { updater: { endpoints: [] } } };

const tree = () =>
  new Map([
    ["apps/desktop/src-tauri/Cargo.toml", cargo],
    [
      "apps/desktop/src-tauri/src/verify_driver.rs",
      `//! The driver.\n\n#[cfg(not(debug_assertions))]\ncompile_error!("debug only");\n`,
    ],
    ["apps/desktop/src-tauri/tauri.conf.verify.json", JSON.stringify(overlay)],
    [
      "scripts/verify-desktop.mjs",
      `run("tauri", ["build", "--debug", "--features", "verify-driver"]);`,
    ],
    ["scripts/verify.sh", `run_check "driver-release" node scripts/check-verify-driver.mjs &`],
    [".github/workflows/release.yml", "run: pnpm tauri build --target x"],
    ["docs/notes.md", "The verify-driver feature is debug only."],
  ]);

test("the tree as built passes", () => {
  assert.deepEqual(problems(tree()), []);
});

test("a release workflow that turns the feature on fails", () => {
  const files = tree();
  files.set(
    ".github/workflows/release.yml",
    "run: pnpm tauri build --target x --features verify-driver"
  );
  const found = problems(files);
  assert.equal(found.length, 1);
  assert.match(found[0], /release\.yml names the verify-driver feature/);
});

test("a Tauri config that lists the feature fails", () => {
  const files = tree();
  files.set(
    "apps/desktop/src-tauri/tauri.conf.staging.json",
    JSON.stringify({ build: { features: ["verify-driver"] } })
  );
  assert.match(problems(files).join("\n"), /tauri\.conf\.staging\.json names/);
});

test("the default feature set turning it on fails", () => {
  const files = tree();
  files.set(
    "apps/desktop/src-tauri/Cargo.toml",
    cargo.replace("bench = []", `default = ["verify-driver"]\nbench = []`)
  );
  assert.match(problems(files).join("\n"), /the "default" feature turns on verify-driver/);
});

test("a release profile with debug assertions on fails", () => {
  const files = tree();
  files.set(
    "apps/desktop/src-tauri/Cargo.toml",
    `${cargo}\n[profile.release]\ndebug-assertions = true\n`
  );
  assert.match(problems(files).join("\n"), /turns debug-assertions on/);
});

test("removing the module's compile-time refusal fails", () => {
  const files = tree();
  files.set("apps/desktop/src-tauri/src/verify_driver.rs", "//! The driver.\n");
  assert.match(problems(files).join("\n"), /no longer refuses to compile/);
});

test("an overlay under another identifier fails", () => {
  const files = tree();
  files.set(
    "apps/desktop/src-tauri/tauri.conf.verify.json",
    JSON.stringify({ ...overlay, identifier: "app.pikos.desktop" })
  );
  assert.match(problems(files).join("\n"), /names app\.pikos\.desktop, not/);
});

test("a feature removed from Cargo.toml is reported, not passed", () => {
  const files = tree();
  files.set("apps/desktop/src-tauri/Cargo.toml", cargo.replace(/verify-driver = \[[^\]]*\]\n/, ""));
  assert.match(problems(files).join("\n"), /has no verify-driver feature/);
});

test("a file name that contains the feature's name doesn't count as naming it", () => {
  const files = tree();
  files.set("scripts/full-gate.sh", "node scripts/check-verify-driver.mjs");
  assert.deepEqual(problems(files), []);
});

test("an overlay that leaves the updater an endpoint fails", () => {
  const files = tree();
  files.set(
    "apps/desktop/src-tauri/tauri.conf.verify.json",
    JSON.stringify({ identifier: IDENTIFIER })
  );
  assert.match(problems(files).join("\n"), /plugins\.updater\.endpoints to \[\]/);
});
