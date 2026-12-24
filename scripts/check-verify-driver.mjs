#!/usr/bin/env node
// Fails when anything could put the verify driver into a build that ships. The driver runs script
// in the window on request (apps/desktop/src-tauri/src/verify_driver.rs), so only the debug build
// scripts/verify-desktop.mjs makes, Pikos Verify, may carry it. Four things keep it there:
//
// - The module refuses to compile without debug_assertions, so a release, staging, beta or bench
//   build with the feature fails. This checks the refusal is still there.
// - No other Cargo feature, `default` included, turns it on, and no release profile turns
//   debug_assertions back on.
// - Only the files allowed below name the feature, so a workflow, release script or Tauri config
//   that adds it fails here before anything is built. Markdown is free to mention it.
// - The overlay it builds with names Pikos Verify's identifier, the one the driver runs under, and
//   gives the updater no endpoint, so no update can put a build that opens real data in its place.
//
//   node scripts/check-verify-driver.mjs

import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FEATURE = "verify-driver";
export const IDENTIFIER = "app.pikos.desktop.verify";
const CARGO = "apps/desktop/src-tauri/Cargo.toml";
const MODULE = "apps/desktop/src-tauri/src/verify_driver.rs";
const OVERLAY = "apps/desktop/src-tauri/tauri.conf.verify.json";

/** The files that may name the feature, each for the reason given. */
export const ALLOWED = new Map([
  [CARGO, "declares it"],
  ["apps/desktop/src-tauri/src/lib.rs", "starts the driver behind it"],
  ["apps/desktop/src-tauri/src/db/commands.rs", "puts the driver's command guard in front"],
  [MODULE, "is the driver"],
  ["scripts/verify-desktop.mjs", "builds Pikos Verify with it, in debug"],
  ["scripts/check-verify-driver.mjs", "is this check"],
  ["scripts/check-verify-driver.test.mjs", "tests this check"],
]);

/** The feature's name as a word, so `check-verify-driver.mjs` doesn't count as naming it. */
const NAMED = new RegExp(`(?<![\\w-])${FEATURE}(?![\\w.-])`);

/** The body of one `[table]` in a TOML file, up to the next table header. */
function table(toml, name) {
  const lines = toml.split("\n");
  const start = lines.findIndex((l) => l.trim() === `[${name}]`);
  if (start === -1) return "";
  const end = lines.findIndex((l, i) => i > start && /^\s*\[/.test(l));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** Every reason the tree could ship the driver. `files` maps a repo path to its text. */
export function problems(files) {
  const found = [];

  for (const [path, text] of files) {
    if (path.endsWith(".md") || ALLOWED.has(path)) continue;
    if (NAMED.test(text)) {
      found.push(
        `${path} names the ${FEATURE} feature. Only the debug build scripts/verify-desktop.mjs ` +
          `makes may carry it; take it out of this file.`
      );
    }
  }

  const cargo = files.get(CARGO) ?? "";
  const features = table(cargo, "features");
  for (const [, name, list] of features.matchAll(/^([\w-]+)\s*=\s*\[([\s\S]*?)\]/gm)) {
    if (name !== FEATURE && NAMED.test(list)) {
      found.push(`${CARGO}: the "${name}" feature turns on ${FEATURE}. Nothing may imply it.`);
    }
  }
  if (!new RegExp(`^${FEATURE}\\s*=`, "m").test(features)) {
    found.push(`${CARGO} has no ${FEATURE} feature, so this check guards nothing. Update it.`);
  }
  if (/^\s*debug-assertions\s*=\s*true/m.test(table(cargo, "profile.release"))) {
    found.push(
      `${CARGO}: [profile.release] turns debug-assertions on, which lets a release build ` +
        `compile the verify driver. Take it out.`
    );
  }

  const module = files.get(MODULE) ?? "";
  if (!/#\[cfg\(not\(debug_assertions\)\)\]\s*compile_error!/.test(module)) {
    found.push(
      `${MODULE} no longer refuses to compile without debug_assertions. Put the ` +
        `#[cfg(not(debug_assertions))] compile_error! back at its top.`
    );
  }

  let overlay = {};
  try {
    overlay = JSON.parse(files.get(OVERLAY) ?? "");
  } catch {
    // Reported below as a missing identifier.
  }
  const identifier = overlay.identifier ?? null;
  const endpoints = overlay.plugins?.updater?.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length > 0) {
    found.push(
      `${OVERLAY} must set plugins.updater.endpoints to []. An update would put the public ` +
        `release in Pikos Verify's place, and that build opens the real workspace.`
    );
  }
  if (identifier !== IDENTIFIER) {
    found.push(
      `${OVERLAY} names ${identifier ?? "no identifier"}, not ${IDENTIFIER}. The driver runs ` +
        `only under that identifier, whose data folder holds nothing but throwaway workspaces.`
    );
  }

  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const paths = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  const files = new Map();
  for (const path of paths) {
    try {
      files.set(path, readFileSync(join(root, path), "utf8"));
    } catch {
      // Deleted in the working tree but still in the index: nothing to read.
    }
  }
  const found = problems(files);
  if (found.length) {
    console.error(`The verify driver could reach a build that ships:`);
    for (const line of found) console.error(`  ${line}`);
    process.exit(1);
  }
  console.log(`The ${FEATURE} feature is reachable only from the debug Pikos Verify build.`);
}
