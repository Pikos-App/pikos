#!/usr/bin/env node
// qa: INST-07:3
// Fails when a built app doesn't go by its own name or wear its own icon:
//
//   node scripts/check-app-identity.mjs staging "$HOME/Applications/Pikos Staging.app"
//   node scripts/check-app-identity.mjs stable <path to a released Pikos.app>
//
// The names come from the app's Info.plist, which is where macOS takes the menu bar's from. The icon
// is the one macOS draws for the app, compared with each channel's own picture
// (scripts/app-icon-distance.swift): its own has to be the nearest. The About and Quit items are
// scripts/verify-menu-rows.mjs's.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));
const TAURI = resolve(SCRIPTS, "../apps/desktop/src-tauri");
const CHANNELS = {
  beta: { config: "tauri.conf.beta.json", icon: "icons/beta/icon.png" },
  dev: { config: null, icon: "icons/dev/icon.png" },
  stable: { config: "tauri.conf.json", icon: "icons/icon.png" },
  staging: { config: "tauri.conf.staging.json", icon: "icons/staging/icon.png" },
};

const [channel, path] = process.argv.slice(2);
if (!CHANNELS[channel]?.config || !path) {
  console.error("usage: check-app-identity.mjs stable|staging|beta <app>");
  process.exit(2);
}
const app = resolve(path);
if (!existsSync(app)) {
  console.error(`check-app-identity: there's no app at ${app}`);
  process.exit(1);
}

function run(command, ...args) {
  const { error, status, stderr, stdout } = spawnSync(command, args, { encoding: "utf8" });
  if (error || status !== 0) {
    console.error(`check-app-identity: ${command} failed: ${error?.message ?? stderr.trim()}`);
    process.exit(1);
  }
  return stdout;
}

let failed = false;
function check(what, ok) {
  console.log(`${ok ? "✓" : "✗"} INST-07 ${what}`);
  failed ||= !ok;
}

const { identifier, productName } = JSON.parse(
  readFileSync(join(TAURI, CHANNELS[channel].config), "utf8")
);
const info = JSON.parse(
  run("plutil", "-convert", "json", "-o", "-", join(app, "Contents/Info.plist"))
);
const expected = {
  CFBundleDisplayName: productName,
  CFBundleIdentifier: identifier,
  CFBundleName: productName,
};
for (const [key, value] of Object.entries(expected)) {
  check(
    `${key} is ${value}${info[key] === value ? "" : `, not ${info[key]}`}`,
    info[key] === value
  );
}

const pictures = Object.values(CHANNELS).map(({ icon }) => join(TAURI, icon));
const distances = run("swift", join(SCRIPTS, "app-icon-distance.swift"), app, ...pictures)
  .trim()
  .split("\n")
  .map((line) => Number(line.split(" ")[0]));
const nearest = Object.keys(CHANNELS)[distances.indexOf(Math.min(...distances))];
check(
  nearest === channel
    ? `macOS draws the ${channel} icon`
    : `macOS draws an icon nearest the ${nearest} one, not the ${channel} one`,
  nearest === channel
);

process.exit(failed ? 1 : 0);
