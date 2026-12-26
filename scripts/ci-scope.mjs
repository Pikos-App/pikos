// Whether a pull request touches the app: reads its changed files, one a line, and prints `true`
// or `false`. On `false` CI skips the browser, app unit and Rust tests; Verify, which runs the
// scripts' own tests, still runs.
//
//   gh api --paginate repos/<repo>/pulls/<n>/files --jq '.[].filename' | node scripts/ci-scope.mjs
//
// Only the files listed here are known not to. Anything else counts as the app, a new script
// included, so forgetting to list one costs time and never a missed test.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The speed page's numbers. */
const SPEED_NUMBERS = "apps/marketing/src/data/app.json";

/** Scripts a person runs to review, check and publish a release. No app code, test or build runs
 *  one, which this file's test checks. */
const RELEASE_SCRIPTS = [
  "brew-bump.sh",
  "brew-check.sh",
  "check-diff-review.mjs",
  "check-diff-review.test.mjs",
  "check-pr-body.mjs",
  "check-pr-body.test.mjs",
  "check-release-qa.mjs",
  "check-screen-review.mjs",
  "check-screen-review.test.mjs",
  "check-speed-gate.mjs",
  "check-speed-gate.test.mjs",
  "clean-merged-work.mjs",
  "clean-merged-work.test.mjs",
  "desktop-screen-tour.sh",
  "ios-screen-tour.sh",
  "lib/cli_formula.py",
  "lib/newest-version.py",
  "lib/qa-rows.mjs",
  "lib/test_cli_formula.py",
  "lib/verify-rows.mjs",
  "previous-release-tour.sh",
  "published-install-check.sh",
  "qa-build.sh",
  "qa-marks.mjs",
  "qa-owed-tests.json",
  "qa-release-copy.mjs",
  "qa-staging.sh",
  "record-sync.sh",
  "release-beta.sh",
  "release-retry.sh",
  "release.sh",
  "require-green-ci.sh",
  "rerun-lost-jobs.sh",
  "review-release-diff.sh",
  "run-app-checks.mjs",
  "run-app-checks.test.mjs",
  "screen-tour-pdf.py",
  "source-audit.sh",
  "verify-desktop.mjs",
  "verify-egress-sync.mjs",
  "verify-long-page-keystroke.mjs",
  "verify-menu-rows.mjs",
  "verify-outside-write-rows.mjs",
  "verify-relaunch-rows.mjs",
  "verify-restart-rows.mjs",
  "verify-title-bar-rows.mjs",
  "verify-update-rows.mjs",
  "verify-window-rows.mjs",
];

export const OUTSIDE_THE_APP = new Set([
  SPEED_NUMBERS,
  ...RELEASE_SCRIPTS.map((name) => `scripts/${name}`),
]);

/** Docs don't count, as in ci.yml's own `code` filter. */
const isDoc = (file) => file.endsWith(".md") || file === "LICENSE";

export function touchesApp(files) {
  if (files.length === 0) return true;
  return files.some((file) => !isDoc(file) && !OUTSIDE_THE_APP.has(file));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const files = readFileSync(0, "utf8").split("\n").filter(Boolean);
  console.log(touchesApp(files));
}
