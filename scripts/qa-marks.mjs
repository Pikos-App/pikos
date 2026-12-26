#!/usr/bin/env node
// Print which QA checklist rows a test takes, and fail on a claim that can't hold.
//
// A test takes a row by carrying the row's ID as a Playwright tag:
//   appTest("title", { tag: ["@GOLD-01"] }, async ({ app }) => { … })
// or, for a Rust test, which runs on the real writer by definition, an annotation on the line
// above its attribute:
//   // qa: NOTIF-02
//   #[tokio::test]
// or the same annotation above a unit test's `it(` or `test(`, which every commit and CI run,
// or above an iPhone test's `func test…`, which the iOS workflow runs, or anywhere in a
// `scripts/*.mjs` check that `release.sh` needs before a tag, or, as `# qa: ROW`, in a
// `scripts/*.sh` check a workflow runs when a release is published.
// A row that takes N tests together says so on each of them, `@GOLD-01:2` or `qa: GOLD-01:2`,
// counted across both kinds. The release copy's automated marks are built from this output,
// never typed.
//
// A claim fails when the row isn't in the master, when the row is marked manual
// for good, when the test doesn't run on the real writer, or when a row's tests
// don't number what they declare. The writer check stops a mock-only pass from
// counting as a person's; the count stops a deleted test from leaving its
// partner claiming the whole row.
//
// With `--owed`, it also fails on a row that is neither claimed nor manual for good, unless
// `qa-owed-tests.json` lists it, and on a listed row that is claimed now or gone, so the list
// only shrinks. `pnpm verify` runs it that way. The master is shared by every branch, so a row whose
// test waits on an unmerged local branch is named in the output and isn't this branch's failure.
//
// It fails too on a claimed row, or its section, watching a path no file matches: the code moved, so
// a change to it would never flag the row.
//
// Reads the master from the working tree, so it runs where the release is cut,
// not in CI.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, matchesGlob, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readMaster as readSections } from "./lib/qa-rows.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const checkOwed = args.includes("--owed");
const MASTER =
  args.find((a) => !a.startsWith("--")) ?? join(ROOT, ".agent/qa/full-qa-checklist.md");
const OWED = join(ROOT, "scripts/qa-owed-tests.json");
const ROW_TAG = /^([A-Z][A-Z0-9]*-\d+)(?::(\d+))?$/;

function readMaster(path) {
  const rows = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^- \[[ x]\] \*\*([A-Z][A-Z0-9]*-\d+)\*\*/.exec(line);
    if (match) rows.set(match[1], { manualForGood: line.includes("· 🧑") });
  }
  return rows;
}

/** Every test a config would run, with its tags, without running anything. Calls the package's
 *  own Playwright rather than `pnpm exec`: a pnpm launcher without a shebang, as Homebrew's is
 *  until its first run replaces it, can't be spawned outside a shell. */
function listTests(config) {
  const dir = mkdtempSync(join(tmpdir(), "qa-marks-"));
  const out = join(dir, "list.json");
  const desktop = join(ROOT, "apps/desktop");
  try {
    execFileSync(
      join(desktop, "node_modules/.bin/playwright"),
      ["test", "--config", config, "--list", "--reporter=json"],
      {
        cwd: desktop,
        env: {
          ...process.env,
          // Playwright 1.58 registers its loader with module.register(), which Node 26 deprecates.
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --disable-warning=DEP0205`.trim(),
          PLAYWRIGHT_JSON_OUTPUT_NAME: out,
        },
        stdio: ["ignore", "ignore", "inherit"],
      }
    );
    const tests = [];
    const walk = (suite) => {
      for (const spec of suite.specs ?? []) {
        tests.push({
          id: `apps/desktop/e2e/${spec.file}:${spec.line} ${spec.title}`,
          tags: spec.tags,
        });
      }
      for (const child of suite.suites ?? []) walk(child);
    };
    for (const suite of JSON.parse(readFileSync(out, "utf8")).suites) walk(suite);
    return tests;
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

/** The scripts a CI workflow runs. A test that needs a real OS service is ignored by default and
 *  run by name from one of these, so its name appearing here is what makes its claim hold. */
function ciScriptText() {
  const dir = join(ROOT, ".github/workflows");
  const workflows = readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
  return [...new Set(workflows.match(/scripts\/[\w.-]+\.sh/g) ?? [])]
    .filter((script) => existsSync(join(ROOT, script)))
    .map((script) => readFileSync(join(ROOT, script), "utf8"))
    .join("\n");
}

/** Rust tests that claim a row, from the `// qa:` line above each one's test attribute. Every
 *  crate's tests run in CI and on push, so a claim needs a test that isn't ignored, or one a CI
 *  script runs by name. */
function rustClaims() {
  const ciScripts = ciScriptText();
  const claims = [];
  const roots = ["crates", "apps/desktop/src-tauri/src", "apps/desktop/src-tauri/bins"];
  for (const root of roots) {
    for (const rel of readdirSync(join(ROOT, root), { recursive: true })) {
      if (!rel.endsWith(".rs") || rel.includes("target/")) continue;
      const file = `${root}/${rel}`;
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      lines.forEach((line, i) => {
        const claim = /^\s*\/\/ qa: (.+)$/.exec(line);
        if (!claim) return;
        const below = lines.slice(i + 1, i + 6).join("\n");
        const fn = /fn (\w+)/.exec(below);
        const where = `${file}:${i + 2}${fn ? ` ${fn[1]}` : ""}`;
        const tags = claim[1].split(/,\s*/);
        if (!/#\[(tokio::)?test/.test(below) || !fn)
          claims.push({ bad: "isn't above a test", id: where, tags });
        else if (/#\[ignore/.test(below) && !new RegExp(`\\b${fn[1]}\\b`).test(ciScripts))
          claims.push({ bad: "is on an ignored test no CI script runs", id: where, tags });
        else claims.push({ id: where, tags });
      });
    }
  }
  return claims;
}

/** Unit tests that claim a row, from the `// qa:` line above each `it(` or `test(`. */
function unitClaims() {
  const claims = [];
  for (const root of ["apps/desktop/src", "packages/core/src"]) {
    for (const rel of readdirSync(join(ROOT, root), { recursive: true })) {
      if (!/\.test\.tsx?$/.test(rel)) continue;
      const file = `${root}/${rel}`;
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      lines.forEach((line, i) => {
        const claim = /^\s*\/\/ qa: (.+)$/.exec(line);
        if (!claim) return;
        const next = lines[i + 1] ?? "";
        const title = /^\s*(?:it|test)(\.\w+)?\(\s*(["'`])(.*?)\2/.exec(next);
        const where = `${file}:${i + 2}${title ? ` ${title[3]}` : ""}`;
        const tags = claim[1].split(/,\s*/);
        if (!title) claims.push({ bad: "isn't above an it( or test(", id: where, tags });
        else if (title[1] && title[1] !== ".each")
          claims.push({ bad: `is on a ${title[1]} test`, id: where, tags });
        else claims.push({ id: where, tags });
      });
    }
  }
  return claims;
}

/** iPhone tests that claim a row, from the `// qa:` line above a `func test…` (doc comments may sit
 *  between). The iOS workflow runs every UI flow and every host test, so the claim needs only a
 *  real test under it. */
function swiftClaims() {
  const claims = [];
  const roots = [
    "apps/ios/PikosUITests/Sources",
    "apps/ios/PikosCore/Tests",
    "apps/ios/PikosEditorBridge/Tests",
    "apps/apple/PikosSync/Tests",
  ];
  for (const root of roots.filter((r) => existsSync(join(ROOT, r)))) {
    for (const rel of readdirSync(join(ROOT, root), { recursive: true })) {
      if (!rel.endsWith(".swift")) continue;
      const file = `${root}/${rel}`;
      const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
      lines.forEach((line, i) => {
        const claim = /^\s*\/\/ qa: (.+)$/.exec(line);
        if (!claim) return;
        let next = i + 1;
        while (next < lines.length && /^\s*\/\/\//.test(lines[next])) next++;
        const fn = /^\s*(?:@MainActor\s+)?func (test\w+)\(/.exec(lines[next] ?? "");
        const where = `${file}:${next + 1}${fn ? ` ${fn[1]}` : ""}`;
        const tags = claim[1].split(/,\s*/);
        if (!fn) claims.push({ bad: "isn't above a func test…", id: where, tags });
        else claims.push({ id: where, tags });
      });
    }
  }
  return claims;
}

/** Release gates that claim a row, from a `// qa:` line in a script under `scripts/`. The claim holds
 *  only while `release.sh` runs the script, or `run-app-checks.mjs` holds the release to its pass. */
function gateClaims() {
  const gate = readFileSync(join(ROOT, "scripts/release.sh"), "utf8");
  const appChecks = "scripts/run-app-checks.mjs";
  const release = gate.includes(appChecks)
    ? gate + readFileSync(join(ROOT, appChecks), "utf8")
    : gate;
  const claims = [];
  for (const name of readdirSync(join(ROOT, "scripts")).filter((f) => f.endsWith(".mjs"))) {
    const file = `scripts/${name}`;
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
    lines.forEach((line, i) => {
      const claim = /^\/\/ qa: (.+)$/.exec(line);
      if (!claim) return;
      const where = `${file}:${i + 1} release gate`;
      const tags = claim[1].split(/,\s*/);
      const isGate = release.includes(file);
      if (isGate) claims.push({ id: where, tags });
      else claims.push({ bad: "is in a script no release needs", id: where, tags });
    });
  }
  return claims;
}

/** Publish checks that claim a row, from a `# qa:` line in a shell script under `scripts/`. They
 *  install what a release published, so the claim holds only while a workflow that runs on
 *  publish names the script. */
function publishClaims() {
  const dir = join(ROOT, ".github/workflows");
  const runOnPublish = new Set(
    readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .filter((workflow) => /^ {2}release:\n {4}types: \[published\]/m.test(workflow))
      .flatMap((workflow) =>
        [...workflow.matchAll(/^\s+run: (?:bash )?(scripts\/[\w.-]+\.sh)\b/gm)].map((m) => m[1])
      )
  );
  const claims = [];
  for (const name of readdirSync(join(ROOT, "scripts")).filter((f) => f.endsWith(".sh"))) {
    const file = `scripts/${name}`;
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
    lines.forEach((line, i) => {
      const claim = /^# qa: (.+)$/.exec(line);
      if (!claim) return;
      const where = `${file}:${i + 1} publish check`;
      const tags = claim[1].split(/,\s*/);
      if (runOnPublish.has(file)) claims.push({ id: where, tags });
      else claims.push({ bad: "is in a script no workflow runs on publish", id: where, tags });
    });
  }
  return claims;
}

function git(...gitArgs) {
  return execFileSync("git", ["-C", ROOT, ...gitArgs], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }).trim();
}

/** Every row a claim line or a spec's tag names at `rev`, whether or not the claim would hold. */
function rowsClaimedAt(rev) {
  const matching = (pattern, ...paths) => {
    try {
      return git("grep", "-hIE", pattern, rev, "--", ...paths);
    } catch (error) {
      const isNoMatch = error.status === 1;
      if (isNoMatch) return "";
      throw error;
    }
  };
  const text = [
    matching("^[[:space:]]*(//|#) qa: ", "apps", "crates", "packages", "scripts"),
    matching("[\"']@[A-Z][A-Z0-9]*-[0-9]+", "apps/desktop/e2e"),
  ].join("\n");
  return new Set(text.match(/\b[A-Z][A-Z0-9]*-\d+\b/g) ?? []);
}

/** Row → the unmerged local branch whose commits added its claim. A claim already there where the
 *  branch split off doesn't count, so deleting a test here still fails. */
function rowsWaitingOnBranches() {
  const waiting = new Map();
  const branches = git("for-each-ref", "--no-merged=HEAD", "--format=%(refname)", "refs/heads");
  for (const branch of branches.split("\n").filter(Boolean)) {
    const before = rowsClaimedAt(git("merge-base", "HEAD", branch));
    for (const row of rowsClaimedAt(branch)) {
      const isAddedThere = !before.has(row);
      if (isAddedThere && !waiting.has(row)) waiting.set(row, branch.replace("refs/heads/", ""));
    }
  }
  return waiting;
}

const rows = readMaster(MASTER);
const realWriterTests = listTests("playwright.bridge.config.ts");
const onRealWriter = new Set(realWriterTests.map((t) => t.id));
/** The production bundle under the shipped policy, which only this lane loads; what the PROD rows
 *  check is a property of that bundle, not of the writer, so they are proven here instead. */
const onReleaseBundle = listTests("playwright.csp.config.ts");
const onMockLane = listTests("playwright.config.ts");
const mockIds = new Set(onMockLane.map((t) => t.id));
const everyTest = [
  ...onMockLane,
  // `@large` tests run on the real writer alone, so the mock lane's list never names them.
  ...realWriterTests.filter((t) => !mockIds.has(t.id)),
  ...onReleaseBundle.map((t) => ({ ...t, releaseBundle: true })),
];

const automated = {};
const declared = new Map();
const failures = [];
for (const test of everyTest) {
  for (const match of test.tags.map((tag) => ROW_TAG.exec(tag)).filter(Boolean)) {
    const [, row, parts = "1"] = match;
    if (!rows.has(row)) failures.push(`${row} is not a row in the master: ${test.id}`);
    else if (rows.get(row).manualForGood) failures.push(`${row} is manual for good: ${test.id}`);
    else if (test.releaseBundle && !row.startsWith("PROD-"))
      failures.push(
        `${row} is claimed by the release-bundle lane, which proves only PROD rows: ${test.id}`
      );
    else if (!test.releaseBundle && !onRealWriter.has(test.id))
      failures.push(`${row} is claimed by a test off the real writer: ${test.id}`);
    else {
      (automated[row] ??= []).push(test.id);
      (declared.get(row) ?? declared.set(row, new Set()).get(row)).add(Number(parts));
    }
  }
}
for (const test of [
  ...rustClaims(),
  ...unitClaims(),
  ...swiftClaims(),
  ...gateClaims(),
  ...publishClaims(),
]) {
  for (const match of test.tags.map((tag) => ROW_TAG.exec(tag))) {
    if (!match) {
      failures.push(`a qa: line names something that isn't a row: ${test.id}`);
      continue;
    }
    const [, row, parts = "1"] = match;
    if (test.bad) failures.push(`${row}'s claim ${test.bad}: ${test.id}`);
    else if (!rows.has(row)) failures.push(`${row} is not a row in the master: ${test.id}`);
    else if (rows.get(row).manualForGood) failures.push(`${row} is manual for good: ${test.id}`);
    else {
      (automated[row] ??= []).push(test.id);
      (declared.get(row) ?? declared.set(row, new Set()).get(row)).add(Number(parts));
    }
  }
}
for (const [row, counts] of declared) {
  const found = automated[row].length;
  if (counts.size > 1) {
    failures.push(`${row}'s tests disagree on how many take it: ${[...counts].join(", ")}`);
  } else if (!counts.has(found)) {
    failures.push(
      `${row} declares ${[...counts][0]} test(s) and ${found} claim it: ${automated[row].join("; ")}`
    );
  } else {
    continue;
  }
  delete automated[row];
}

if (checkOwed) {
  const owed = new Set(JSON.parse(readFileSync(OWED, "utf8")).rows);
  const unproven = [...rows.keys()].filter(
    (row) => !rows.get(row).manualForGood && !automated[row] && !owed.has(row)
  );
  const waiting = unproven.length > 0 ? rowsWaitingOnBranches() : new Map();
  for (const row of unproven.filter((r) => !waiting.has(r))) {
    failures.push(
      `${row} has no test claiming it and isn't marked 🧑 with a reason; a behaviour lands with its test (PKOS-0193)`
    );
  }
  const elsewhere = unproven.filter((r) => waiting.has(r));
  for (const branch of new Set(elsewhere.map((r) => waiting.get(r)))) {
    const theirs = elsewhere.filter((r) => waiting.get(r) === branch);
    console.error(`${theirs.length} row(s) have their test on ${branch}: ${theirs.join(", ")}`);
  }
  for (const row of owed) {
    if (!rows.has(row))
      failures.push(
        `${row} is owed a test but isn't in the master; take it off scripts/qa-owed-tests.json`
      );
    else if (automated[row])
      failures.push(`${row} is claimed now; take it off scripts/qa-owed-tests.json`);
    else if (rows.get(row).manualForGood)
      failures.push(`${row} is manual for good now; take it off scripts/qa-owed-tests.json`);
  }
}

if (checkOwed) {
  const files = git("ls-files", "--cached", "--others", "--exclude-standard").split("\n");
  const isStale = (glob) => !files.some((file) => matchesGlob(file, glob));
  for (const section of readSections().sections) {
    const claimed = section.rows.filter((row) => automated[row.id]);
    const watched = claimed.flatMap((row) => (row.paths ?? []).map(({ glob }) => [row.id, glob]));
    if (claimed.length > 0) watched.push(...section.globs.map((glob) => [section.key, glob]));
    for (const [who, glob] of watched.filter(([, g]) => isStale(g))) {
      failures.push(
        `${who} watches \`${glob}\`, which matches no file; point it at the code's new place`
      );
    }
  }
}

console.log(JSON.stringify({ automated }, null, 2));
if (failures.length > 0) {
  console.error(`${failures.length} problem(s) with QA row claims:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
