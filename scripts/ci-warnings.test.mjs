import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { newWarnings } from "./ci-warnings.mjs";

const allowed = JSON.parse(
  readFileSync(new URL("../.github/ci-warnings-allowed.json", import.meta.url), "utf8")
);

test("names each kind of warning once, without its timestamp or colour", () => {
  const log = [
    "2026-11-29T06:28:04.4912110Z \x1b[33mwarning\x1b[0m: unused import: `Foo`",
    "2026-11-29T06:28:05.0000000Z warning: unused import: `Foo`",
    "2026-11-29T06:28:06.0000000Z ##[warning]No files were found with the provided path: x/. No artifacts will be uploaded.",
    "2026-11-29T06:28:07.0000000Z (node:12) [DEP0205] DeprecationWarning: something old",
    "2026-11-29T06:28:08.0000000Z hint: to use in all of your new repositories, which will suppress this warning,",
  ].join("\n");

  assert.deepEqual(newWarnings(log, allowed), [
    "warning: unused import: `Foo`",
    "##[warning]No files were found with the provided path: x/. No artifacts will be uploaded.",
    "(node:12) [DEP0205] DeprecationWarning: something old",
  ]);
});

test("passes the warnings the allowed list names", () => {
  const log = [
    "2026-11-29T06:28:05.0265343Z (node:2448) [DEP0169] DeprecationWarning: `url.parse()` behavior is not standardized",
    "2026-11-29T06:28:05.0265343Z Warning:   unmaintained",
    "2026-11-29T06:28:05.0265343Z warning: 17 allowed warnings found",
    "2026-11-29T06:28:05.0265343Z --- xcodebuild: WARNING: Using the first of multiple matching destinations:",
  ].join("\n");

  assert.deepEqual(newWarnings(log, allowed), []);
});

test("every allowed pattern compiles and says why", () => {
  for (const a of allowed) {
    assert.doesNotThrow(() => new RegExp(a.pattern), a.pattern);
    assert.ok(a.why?.length > 10, `${a.pattern} needs a reason`);
  }
});
