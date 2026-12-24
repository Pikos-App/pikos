#!/usr/bin/env node
// qa: PRIV-06
// Drives the QA row about what the app reaches while a calendar account syncs, on Pikos Verify:
//
//   PRIV-06  with a CalDAV account connected and syncing, connecting, launching, typing, dating a
//            page, searching, the calendar and disconnecting ask for the account's own server and
//            no other host
//
//   node scripts/verify-egress-sync.mjs
//
// The account is made up and so is its server: a proxy on this machine answers for it from the
// recorded Radicale exchange the Rust tests replay, records every host the app asks for, and
// refuses the rest, so nothing leaves the machine. The server's name resolves nowhere, so a sync
// that works went through the proxy. A client that ignored the proxy settings wouldn't be seen.
// Google's hosts and the updater's aren't reached here: Pikos Verify has no updater, and a Google
// account needs a real one (PRIV-01).
//
// Every Pikos build keeps its passwords under one keychain service, the person's own included, so
// this run touches one entry by its exact name. The account's row is planted with a fixed id
// before connecting, the app stores the password under that id, and the run removes that entry
// first, last and on a failure; one left by a killed run goes at the start of the next. It never
// uses Delete all data, which clears the whole service.
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. Exit 0 when every check passes.

import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { check, DB, drive, eventually, runRows } from "./lib/verify-rows.mjs";

const RECORDING = fileURLToPath(
  new URL("../crates/pikos-calendar-sync/tests/fixtures/sync-replay/radicale.json", import.meta.url)
);
const PORT = 18767;
const PROXY = `http://127.0.0.1:${PORT}`;
const SERVER = "caldav-verify.pikos.invalid";
const SELF_TEST_HOST = "egress-self-test.pikos.invalid";
const USER = "pikos-verify";
/** As crates/pikos-calendar-sync names it in keychain.rs. */
const KEYCHAIN_SERVICE = "app.pikos.desktop.sync";
/** The throwaway account's id, and so its keychain entry's name. No app makes this one. */
const ACCOUNT_ID = "verify-egress-sync-throwaway-account";
const CALENDAR = "Home";
const PAGE = "PRIV-06 page";

/** The proxy and the calendar server behind it, in a process of its own because `drive` blocks. */
function serve(log) {
  const { exchanges, origins } = JSON.parse(readFileSync(RECORDING, "utf8"));
  const [recorded] = origins;
  const here = (text) => text.replaceAll(recorded, `http://${SERVER}`);
  const queues = new Map();
  for (const exchange of exchanges) {
    const key = `${exchange.method} ${exchange.path.split("?")[0]}`;
    queues.set(key, [...(queues.get(key) ?? []), exchange]);
  }
  const note = (entry) => appendFileSync(log, `${JSON.stringify(entry)}\n`);

  const proxy = createServer((request, response) => {
    const url = new URL(request.url, "http://not-proxied.invalid");
    request.resume();
    const queue = queues.get(`${request.method} ${url.pathname}`);
    const answer = queue?.length > 1 ? queue.shift() : queue?.[0];
    const isServer = url.hostname === SERVER;
    note({ answered: isServer && Boolean(answer), host: url.hostname, method: request.method });
    if (!isServer || !answer) {
      response.writeHead(isServer ? 404 : 403).end();
      return;
    }

    const headers = Object.entries(answer.headers).map(([name, value]) => [name, here(value)]);
    response.writeHead(answer.status, Object.fromEntries(headers)).end(here(answer.body));
  });
  proxy.on("connect", (request, socket) => {
    note({ host: request.url.replace(/:\d+$/, ""), method: "CONNECT" });
    socket.end("HTTP/1.1 403 Refused by the egress check\r\n\r\n");
  });
  proxy.listen(PORT, "127.0.0.1");
  // The run holds this pipe open, so the proxy ends with it however it ends.
  process.stdin.on("end", () => process.exit(0)).resume();
}

function requests(log) {
  if (!existsSync(log)) return [];

  return readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function listening() {
  return spawnSync("nc", ["-z", "127.0.0.1", String(PORT)]).status === 0;
}

/** `security` on the one entry, matched by service and account together. Never asks for the secret. */
function keychainEntry(verb) {
  return spawnSync("security", [verb, "-s", KEYCHAIN_SERVICE, "-a", ACCOUNT_ID], {
    encoding: "utf8",
  });
}

function hasPassword() {
  return keychainEntry("find-generic-password").status === 0;
}

function forgetPassword() {
  if (!hasPassword()) return;
  const removed = keychainEntry("delete-generic-password");
  if (removed.status !== 0) {
    throw new Error(
      `couldn't remove the keychain entry ${KEYCHAIN_SERVICE} / ${ACCOUNT_ID}: ` +
        `${removed.stderr.trim()}. Remove that one entry in Keychain Access.`
    );
  }
}

/** A disconnected account under the fixed id, which connecting the same server and username takes
 *  up again. Written with the app closed. */
function plantAccount() {
  const db = new DatabaseSync(DB);
  try {
    db.function("pikos_writer", () => "verify-egress-sync");
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO sync_account
         (id, provider, display_name, auth_kind, disconnected, created_at, updated_at)
       VALUES (?, 'caldav', ?, 'basic', 1, ?, ?)`
    ).run(ACCOUNT_ID, `${USER} · http://${SERVER}/`, now, now);
  } finally {
    db.close();
  }
}

function accountIds() {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db
      .prepare("SELECT id FROM sync_account")
      .all()
      .map((row) => row.id);
  } finally {
    db.close();
  }
}

function syncedPages() {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM page_sync").get().n;
  } finally {
    db.close();
  }
}

function openAccounts() {
  drive("menu", "settings");
  drive("click", "Calendar accounts", "button");
}

function connect() {
  openAccounts();
  drive("click", "Add account", "button");
  drive("click", "Other calendar", "button");
  drive("click", "Server URL", "textbox");
  drive("type", `http://${SERVER}`);
  drive("click", "Username", "textbox");
  drive("type", USER);
  drive("click", "App password", "textbox");
  drive("type", "made-up-password");
  drive("click", "Connect", "button");
  check(
    "PRIV-06",
    `the account connects and lists its calendar, ${CALENDAR}`,
    eventually(() => drive("controls").includes(CALENDAR), 30)
  );
  const ids = accountIds();
  if (ids.length !== 1 || ids[0] !== ACCOUNT_ID) {
    throw new Error(`the app connected as ${ids.join(", ")}, not the planted ${ACCOUNT_ID}`);
  }
  check("PRIV-06", "its password is in the keychain", hasPassword());
}

function useTheApp() {
  drive("menu", "new_page");
  drive("type", `${PAGE} tomorrow 3pm`);
  drive("key", "Enter");
  drive("menu", "search");
  drive("type", "PRIV-06");
  drive("key", "Escape");
  drive("click", "Show calendar", "button");
  drive("click", "Next week", "button");
}

/** Opens the account's menu and picks from it. A press while the last menu is still closing opens
 *  nothing, so it presses again until the item shows. */
function chooseAccountAction(name) {
  const isOpen = () => drive("controls").includes(`menuitem  "${name}"`);
  eventually(() => {
    drive("click", `Account actions for ${USER}`, "button");
    return eventually(isOpen, 1);
  });
  drive("click", name, "menuitem");
}

function disconnect() {
  chooseAccountAction("Disconnect");
  drive("click", "Disconnect", "button");
  check(
    "PRIV-06",
    "the account disconnects",
    eventually(() => !drive("controls").includes(`Account actions for ${USER}`))
  );
  check("PRIV-06", "disconnecting takes its password out of the keychain", !hasPassword());
}

function checkHosts(asked) {
  const hosts = [...new Set(asked.map((r) => r.host))];
  const others = hosts.filter((host) => host !== SERVER);
  check(
    "PRIV-06",
    `the app reached its calendar server ${asked.length} times`,
    hosts.includes(SERVER)
  );
  check(
    "PRIV-06",
    `it asked for no other host${others.length ? `, but for ${others.join(", ")}` : ""}`,
    others.length === 0
  );
}

function main() {
  const work = mkdtempSync(join(tmpdir(), "pikos-egress-sync-"));
  const log = join(work, "requests.jsonl");
  if (listening()) throw new Error(`something already listens on ${PORT}`);
  forgetPassword();
  const proxy = spawn(process.execPath, [fileURLToPath(import.meta.url), "--serve", log], {
    stdio: ["pipe", "ignore", "inherit"],
  });
  process.on("exit", () => {
    proxy.kill();
    rmSync(work, { force: true, recursive: true });
    forgetPassword();
  });
  // Asked to stop, the run finishes first, which takes seconds and leaves no entry behind.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});
  const served = () => requests(log).filter((r) => r.host === SERVER && r.answered).length;

  runRows(() => {
    eventually(listening, 10);
    spawnSync("curl", ["-s", "-x", PROXY, "--max-time", "5", `https://${SELF_TEST_HOST}/`]);
    check(
      "PRIV-06",
      "the proxy recorded its own test request, so a clean run proves something",
      requests(log).some((r) => r.host === SELF_TEST_HOST)
    );

    console.log(drive("launch"));
    drive("wait");
    drive("quit");
    plantAccount();
    for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]) {
      process.env[name] = PROXY;
      process.env[name.toLowerCase()] = PROXY;
    }
    for (const name of ["NO_PROXY", "no_proxy"]) delete process.env[name];
    drive("relaunch");

    connect();
    drive("click", `Sync ${CALENDAR}`, "switch");
    check(
      "PRIV-06",
      `turning ${CALENDAR} on brings its events in`,
      eventually(() => syncedPages() > 0, 30)
    );
    drive("click", "Close settings", "button");
    check(
      "PRIV-06",
      `${CALENDAR} is in the sidebar`,
      eventually(() => new RegExp(`"${CALENDAR}( \\d+)?"`).test(drive("controls")))
    );
    useTheApp();

    drive("quit");
    const beforeLaunch = served();
    drive("relaunch");
    check(
      "PRIV-06",
      "opened again, the app syncs on its own",
      eventually(() => served() > beforeLaunch, 30)
    );
    const beforeAsking = served();
    openAccounts();
    chooseAccountAction("Sync now");
    check(
      "PRIV-06",
      "Sync now syncs",
      eventually(() => served() > beforeAsking, 30)
    );

    disconnect();
    checkHosts(requests(log).filter((r) => r.host !== SELF_TEST_HOST));
  });
}

if (process.argv[2] === "--serve") serve(process.argv[3]);
else main();
