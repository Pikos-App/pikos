#!/usr/bin/env node
// Fails a pull request that changes behaviour, a `feat` or `fix` title, without changing a test,
// unless it carries the `no-test` label. CI can't check the QA rows, which are gitignored, so
// this is the part of "a behaviour lands with its test" that CI can hold.
//
//   git diff <base> <head> | node scripts/check-pr-tests.mjs --title "<title>" --labels "a,b" -
//
// A test change is a changed file a suite runs, or an added line that declares a test inside a
// source file, the way Rust keeps its unit tests beside the code.

import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const LABEL = "no-test";

const TEST_FILES = [
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(^|\/)e2e\//,
  /(^|\/)tests?\//,
  /(^|\/)[^/]*Tests\//,
  /(^|\/)__tests__\//,
  /(^|\/|_)tests?\.rs$/,
];
const TEST_LINES = [
  /^\+\s*#\[(tokio::)?test\b/,
  /^\+\s*(@Test\b|func test[A-Z_])/,
  /^\+\s*(test|it|describe)\(/,
];

/** The files and added lines in a unified diff. */
export function readDiff(diff) {
  const files = [];
  const added = [];
  for (const line of diff.split("\n")) {
    const file = /^\+\+\+ b\/(.+)$/.exec(line);
    if (file) files.push(file[1]);
    else if (line.startsWith("+") && !line.startsWith("+++")) added.push(line);
  }
  // A deleted file has no `+++ b/` line, and deleting a test is not adding one.
  return { files, added };
}

/** Why the pull request fails, or null when it passes. */
export function missingTest({ title, labels, files, added }) {
  if (!/^(feat|fix)(\(|:)/.test(title ?? "")) return null;
  if (labels.includes(LABEL)) return null;
  if (files.some((f) => TEST_FILES.some((re) => re.test(f)))) return null;
  if (added.some((line) => TEST_LINES.some((re) => re.test(line)))) return null;
  return (
    `"${title}" changes behaviour, and no test changed with it. Add or change the test that ` +
    `proves it, or, where only a person can check it, add the "${LABEL}" label and say in the ` +
    `description which QA row covers it.`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const at = args.indexOf(name);
    return at === -1 ? "" : (args[at + 1] ?? "");
  };
  const source = args.at(-1);
  if (!source || source.startsWith("--")) {
    console.error(
      'usage: git diff <base> <head> | node scripts/check-pr-tests.mjs --title "<title>" --labels "a,b" -'
    );
    process.exit(2);
  }
  const diff = readFileSync(source === "-" ? 0 : source, "utf8");
  const labels = flag("--labels")
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
  const problem = missingTest({ title: flag("--title"), labels, ...readDiff(diff) });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log("A test changed with the behaviour, or the pull request needs none.");
}
