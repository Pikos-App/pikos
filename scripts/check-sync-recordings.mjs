#!/usr/bin/env node
// The release half of the sync replay tests: each provider's recording has to be newer than the
// last shipped release, so a provider that changed since then shows in the tests before the tag.
//
//   node scripts/check-sync-recordings.mjs     prints one line for the release record, or fails
//
// Re-recording signs in to Alex's test accounts, which only he can do, so a refusal names the
// stale recordings and scripts/record-sync.sh rather than anything an agent could run.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..");
const FIXTURES = join(ROOT, "crates/pikos-calendar-sync/tests/fixtures/sync-replay");
/** Recordings of a real provider, by the start of the fixture's name. The rest are a local server
 *  or made up by hand, and nothing upstream can change under them. */
const PROVIDERS = ["icloud", "fastmail", "google"];

/** `recordings` is `[{ name, recorded }]` and `shipped` is `{ tag, date }`, both dates ISO. */
export function staleRecordingsProblem(recordings, shipped) {
  const providerRecordings = recordings.filter((r) => PROVIDERS.some((p) => r.name.startsWith(p)));
  const stale = providerRecordings.filter((r) => r.recorded < shipped.date);
  if (stale.length === 0) return null;

  const list = stale.map((r) => `  ${r.name}.json, recorded ${r.recorded}`).join("\n");
  return (
    `${stale.length} provider recording(s) predate ${shipped.tag}, shipped ${shipped.date}:\n${list}\n` +
    "Re-record each with scripts/record-sync.sh (its header says how), commit them, and run the " +
    'release again. SKIP_SYNC_RECORDINGS="<why>" lets a release through and records why.'
  );
}

function readRecordings() {
  return readdirSync(FIXTURES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({
      name: file.slice(0, -".json".length),
      recorded: JSON.parse(readFileSync(join(FIXTURES, file), "utf8")).recorded,
    }));
}

function lastShipped() {
  const line = execFileSync(
    "git",
    [
      "for-each-ref",
      "--sort=-creatordate",
      "--count=1",
      "--format=%(refname:short) %(creatordate:short)",
      "refs/tags/v*",
    ],
    { cwd: ROOT, encoding: "utf8" }
  ).trim();
  const [tag, date] = line.split(" ");
  return { tag, date };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const shipped = lastShipped();
  const problem = staleRecordingsProblem(readRecordings(), shipped);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  console.log(`Sync recordings: every provider was recorded since ${shipped.tag}.`);
}
