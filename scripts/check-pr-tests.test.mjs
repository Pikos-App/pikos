import assert from "node:assert/strict";
import { test } from "node:test";

import { LABEL, missingTest, readDiff } from "./check-pr-tests.mjs";

const diff = (path, ...lines) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    ...lines,
  ].join("\n");

const fix = (d, labels = []) =>
  missingTest({ title: "fix(sync): a page keeps its title", labels, ...readDiff(d) });

test("a fix that changes only source fails", () => {
  assert.match(fix(diff("apps/desktop/src/list.tsx", "+const a = 1;")), /no test changed/);
});

test("a fix that changes a test file passes, whichever suite it is", () => {
  for (const path of [
    "apps/desktop/src/list.test.tsx",
    "apps/desktop/e2e/list.spec.ts",
    "crates/pikos-db/tests/merge.rs",
    "apps/ios/PikosUITests/Sources/TierOneTests.swift",
    "apps/apple/PikosSync/Tests/PikosSyncTests/MergeTests.swift",
    "apps/desktop/src-tauri/src/notifications/scheduler/tests.rs",
    "crates/pikos-db/src/replica/convergence_tests.rs",
  ]) {
    assert.equal(fix(diff(path, "+x")), null, path);
  }
});

test("a Rust unit test added beside the code counts", () => {
  assert.equal(
    fix(diff("crates/pikos-db/src/merge.rs", "+    #[test]", "+    fn keeps_title() {}")),
    null
  );
});

test("deleting a test file is not changing a test", () => {
  const deleted = [
    "diff --git a/x.test.ts b/x.test.ts",
    "--- a/x.test.ts",
    "+++ /dev/null",
    "-gone",
  ].join("\n");
  assert.match(fix(deleted + "\n" + diff("src/a.ts", "+a")), /no test changed/);
});

test(`the ${LABEL} label lets it through`, () => {
  assert.equal(fix(diff("src/a.ts", "+a"), [LABEL]), null);
});

test("only feat and fix titles need a test", () => {
  for (const title of [
    "chore: bump",
    "docs: say why",
    "ci: cache less",
    "refactor(db): split",
    "release: v0.6.0",
  ]) {
    assert.equal(
      missingTest({ title, labels: [], ...readDiff(diff("src/a.ts", "+a")) }),
      null,
      title
    );
  }
  assert.notEqual(
    missingTest({ title: "feat: a thing", labels: [], ...readDiff(diff("src/a.ts", "+a")) }),
    null
  );
});
