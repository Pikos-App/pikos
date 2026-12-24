#!/usr/bin/env node
// Launch and drive a real desktop build, so an agent can see a change work in the app itself. The
// build is Pikos Verify: a debug build under its own identifier, carrying the verify driver
// (apps/desktop/src-tauri/src/verify_driver.rs), on a workspace this script creates fresh at every
// launch. It never opens, reads or shoots anything of the installed app, Staging or Beta, whose
// data is the person's own: the identifier is checked here and again in the app, every request first confirms
// it is talking to Pikos Verify, and the app opens no workspace outside its own data folder.
//
//   node scripts/verify-desktop.mjs launch [--pages N]  build it, wipe its data, open it fresh;
//                                                       --pages seeds N realistic pages first;
//                                                       --long-page W adds one page of W words
//   node scripts/verify-desktop.mjs doctor              the toolchain, the driver, the data folder
//   node scripts/verify-desktop.mjs wait [--restart-from PID]
//                                                       wait until it has opened its workspace,
//                                                       under a pid other than PID when given
//   node scripts/verify-desktop.mjs click <name> [role] click the visible control with that name
//   node scripts/verify-desktop.mjs type <text>         type into whatever has focus
//   node scripts/verify-desktop.mjs key <combo>         press a key the page handles: Escape, Enter, /
//   node scripts/verify-desktop.mjs menu <id>           choose a menu item, as its shortcut does:
//                                                       new_page, settings, search, toggle_calendar
//   node scripts/verify-desktop.mjs read [selector]     the visible text of the window, or one element
//   node scripts/verify-desktop.mjs controls            every visible control, by role and name
//   node scripts/verify-desktop.mjs eval <js>           run an async function body, print its result
//   node scripts/verify-desktop.mjs screenshot <file>   the window as PNG
//   node scripts/verify-desktop.mjs window [x y w h]    the window's frame in points, after setting it
//   node scripts/verify-desktop.mjs window-state [minimized|fullscreen|normal]
//                                                       minimised, full screen and the minimum size
//                                                       a drag can reach, as JSON, after asking for
//                                                       the mode when given
//   node scripts/verify-desktop.mjs window-buttons      where macOS draws the close, minimise and zoom
//                                                       buttons, in points from the window's top left,
//                                                       as JSON
//   node scripts/verify-desktop.mjs menu-bar            the menu bar as AppKit holds it, as JSON: each
//                                                       item's title, key, modifiers and enabled
//   node scripts/verify-desktop.mjs choose <menu> <item> [<item>…]
//                                                       click a menu item by the titles a person
//                                                       reads, like choose View "Show Calendar";
//                                                       prints each visible window's title and labels
//   node scripts/verify-desktop.mjs mouse <button>      a native click of AppKit's button 2 to 31 in
//                                                       the window: 3 is back, 4 is forward
//   node scripts/verify-desktop.mjs quit [--as-system]  quit it as the Quit menu item does, or as
//                                                       the Dock's Quit and a logout do
//   node scripts/verify-desktop.mjs relaunch            open the last build again, keeping its data
//
// relaunch, read and screenshot take --no-workspace first, for an app that refused its workspace:
// relaunch then doesn't wait for one to open, and read and screenshot don't require one.
//   node scripts/verify-desktop.mjs cleanup             stop it and remove its data, logs and caches
//
// How to use it to prove a change is .claude/skills/verify-desktop/SKILL.md.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DESKTOP = join(ROOT, "apps/desktop");
const OVERLAY = "src-tauri/tauri.conf.verify.json";
const FEATURE = "verify-driver";
/** The only identifier this script drives. The app refuses to start its driver under another. */
const ID = "app.pikos.desktop.verify";
const NAME = "Pikos Verify";
const LIB = join(homedir(), "Library");
const DATA = join(LIB, "Application Support", ID);
const SOCKET = join(DATA, "driver.sock");
const APP = join(DESKTOP, "src-tauri/target/debug/bundle/macos", `${NAME}.app`);
const BINARY = join(APP, "Contents/MacOS/pikos");
/** Everything macOS and Tauri keep for one identifier, all of it removed between launches. */
const FOLDERS = [
  DATA,
  join(LIB, "Logs", ID),
  join(LIB, "Caches", ID),
  join(LIB, "WebKit", ID),
  join(LIB, "Saved Application State", `${ID}.savedState`),
];

function fail(message) {
  console.error(`[verify-desktop] ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`[verify-desktop] ${message}`);
}

/** Refuses unless the overlay still names Pikos Verify, so a build can't drift onto real data. */
function checkOverlay() {
  const identifier = JSON.parse(readFileSync(join(DESKTOP, OVERLAY), "utf8")).identifier;
  if (identifier !== ID) {
    fail(`${OVERLAY} names ${identifier}, not ${ID}; refusing to build or drive it`);
  }
}

/** Removes one of Pikos Verify's folders, and nothing that isn't one. */
function removeFolder(path) {
  const name = path.split(sep).pop();
  if (!FOLDERS.includes(path) || !name.startsWith(ID)) {
    fail(`refusing to remove ${path}: it isn't one of ${NAME}'s folders`);
  }
  if (existsSync(path)) {
    rmSync(path, { recursive: true, force: true });
    log(`removed ${path}`);
  }
}

/**
 * One request to the driver, answered with its parsed reply, or null when nothing answers. A
 * connection that closes before replying answers `{ ok: false, dropped: true }`: the app quit or
 * restarted while handling the request, as Restore and restart and Delete All Data both do. Left
 * unhandled, that close left the promise pending and Node exited mid-command.
 */
function send(request, { quiet = false } = {}) {
  return new Promise((done, reject) => {
    if (!existsSync(SOCKET)) {
      done(null);
      return;
    }
    const socket = createConnection(SOCKET);
    let buffer = "";
    let connected = false;
    let answered = false;
    const answer = (value) => {
      if (answered) return;
      answered = true;
      done(value);
    };
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      connected = true;
      socket.write(`${JSON.stringify(request)}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end === -1) return;
      socket.end();
      answer(JSON.parse(buffer.slice(0, end)));
    });
    socket.on("close", () => answer(connected ? { dropped: true, ok: false } : null));
    socket.on("error", (error) => {
      if (answered) return;
      if (quiet || error.code === "ECONNREFUSED" || error.code === "ENOENT") answer(null);
      else if (["ECONNRESET", "EPIPE"].includes(error.code)) answer({ dropped: true, ok: false });
      else {
        answered = true;
        reject(error);
      }
    });
  });
}

/** The driver's info once its app has opened a workspace, waiting up to `seconds` for one. */
async function readyInfo(seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const info = await send({ cmd: "info" }, { quiet: true });
    if (info?.ok && info.workspace) return info;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

/** True while a process with this pid is alive. */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * The driver's own account of itself, after checking it is Pikos Verify on its own data. A driver
 * that is starting, as after a restart, gets up to 30 s to open its workspace, so a command sent
 * straight after one waits for it rather than failing on "not open yet".
 */
async function confirmedInfo() {
  const info = (await readyInfo(30)) ?? (await send({ cmd: "info" }, { quiet: true }));
  if (!info?.workspace && info?.ok) {
    fail(`${NAME} is running but hasn't opened its workspace after 30 s`);
  }

  return checkedInfo(info);
}

/**
 * The driver's account of an app that may have opened no workspace, for a check that the app
 * refused one. It still never accepts a workspace outside Pikos Verify's data folder.
 */
async function answeringInfo() {
  return checkedInfo(await send({ cmd: "info" }, { quiet: true }));
}

function checkedInfo(info) {
  if (!info) fail(`${NAME} isn't running. Start it: node scripts/verify-desktop.mjs launch`);
  if (!info.ok) fail(`the driver answered with an error: ${info.error}`);
  const problems = identityProblems(info);
  if (problems.length) fail(`refusing to drive this app: ${problems.join("; ")}`);
  return info;
}

/** Why an app that answered on the socket isn't one this script may drive. */
function identityProblems(info) {
  const problems = [];
  if (info.identifier !== ID) problems.push(`it is ${info.identifier}, not ${ID}`);
  if (resolve(info.dataDir) !== resolve(DATA)) {
    problems.push(`its data folder is ${info.dataDir}, not ${DATA}`);
  }
  if (info.workspace && !resolve(info.workspace).startsWith(resolve(DATA) + sep)) {
    problems.push(`its workspace ${info.workspace} is outside ${DATA}`);
  }
  return problems;
}

/**
 * Runs `js` in the window and returns its value. When the app goes away mid-script, which a
 * control that restarts or quits it does, this says which: it waits up to 60 s for a new process
 * to open its workspace and reports the restart, or reports that the app quit.
 */
async function evaluate(js, before) {
  before ??= await confirmedInfo();
  const reply = await send({ cmd: "eval", js: `${PRELUDE}\n${js}` });
  if (reply?.dropped) return afterDrop(before.pid);
  if (!reply) fail(`${NAME} stopped answering before the script ran`);
  if (!reply.ok) fail(reply.error);
  return reply.value;
}

async function afterDrop(oldPid) {
  const until = Date.now() + 60_000;
  while (Date.now() < until) {
    const info = await send({ cmd: "info" }, { quiet: true });
    if (info?.ok && info.workspace && info.pid !== oldPid) {
      const problems = identityProblems(info);
      if (problems.length)
        fail(`the app that came back isn't safe to drive: ${problems.join("; ")}`);
      return `${NAME} restarted: pid ${oldPid} → ${info.pid}, on ${info.workspace}`;
    }
    if (!info && !alive(oldPid) && Date.now() > until - 50_000) {
      // Ten seconds with neither the old process nor a new driver: it quit and isn't coming back.
      return `${NAME} quit (pid ${oldPid}) and hasn't restarted`;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  fail(`${NAME} dropped the connection, and no new process opened its workspace within 60 s`);
}

async function waitFor(what, test, seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const value = await test();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 250));
  }
  fail(`${what} didn't happen within ${seconds} s. The log: ${join(LIB, "Logs", ID, "pikos.log")}`);
}

// Helpers every eval can call. Controls are found by role and accessible name, the way a person
// and the Playwright specs find them, and events are dispatched as the browser would send them.
const PRELUDE = String.raw`
const visible = (el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
};
const IMPLICIT = { BUTTON: "button", TEXTAREA: "textbox", SELECT: "combobox", SUMMARY: "button" };
const roleOf = (el) =>
  el.getAttribute("role") ||
  (el.tagName === "A" && el.hasAttribute("href") ? "link" : null) ||
  (el.tagName === "INPUT"
    ? ["checkbox", "radio", "button", "submit"].includes(el.type) ? (el.type === "submit" ? "button" : el.type) : "textbox"
    : null) ||
  IMPLICIT[el.tagName] ||
  (el.isContentEditable && el.hasAttribute("contenteditable") ? "textbox" : null);
const nameOf = (el) =>
  (
    el.getAttribute("aria-label") ||
    (el.getAttribute("aria-labelledby") || "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ")
      .trim() ||
    (el.labels?.[0]?.innerText ?? "") ||
    el.innerText ||
    el.getAttribute("title") ||
    el.getAttribute("placeholder") ||
    ""
  ).replace(/\s+/g, " ").trim();
const controls = () =>
  [...document.querySelectorAll("button, a[href], input, textarea, select, summary, [role], [contenteditable]")]
    .filter(visible)
    .map((el) => ({ el, role: roleOf(el), name: nameOf(el) }))
    .filter((c) => c.role && !["presentation", "none", "group", "region", "dialog"].includes(c.role));
const find = (name, role) => {
  const wanted = name.toLowerCase();
  const pool = controls().filter((c) => !role || c.role === role);
  const exact = pool.filter((c) => c.name.toLowerCase() === wanted);
  const found = exact.length ? exact : pool.filter((c) => c.name.toLowerCase().includes(wanted));
  if (found.length === 0) {
    throw new Error("no visible control named " + JSON.stringify(name) + (role ? " with role " + role : "") +
      ". Run controls to see what is on screen.");
  }
  if (found.length > 1 && !exact.length) {
    throw new Error(found.length + " controls contain " + JSON.stringify(name) + ": " +
      found.slice(0, 8).map((c) => c.role + " " + JSON.stringify(c.name)).join(", ") + ". Name one exactly, or add a role.");
  }
  return found[0];
};
const click = (el) => {
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, view: window, button: 0,
    clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  el.dispatchEvent(new PointerEvent("pointerdown", { ...at, pointerType: "mouse", isPrimary: true, buttons: 1 }));
  el.dispatchEvent(new MouseEvent("mousedown", { ...at, buttons: 1 }));
  if (typeof el.focus === "function") el.focus();
  el.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", isPrimary: true }));
  el.dispatchEvent(new MouseEvent("mouseup", at));
  el.dispatchEvent(new MouseEvent("click", at));
};
const type = (text) => {
  const el = document.activeElement;
  const editable = el && (el.isContentEditable || ["INPUT", "TEXTAREA"].includes(el.tagName));
  if (!editable) throw new Error("nothing that takes text has focus. Click the field first.");
  if (!document.execCommand("insertText", false, text)) {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }
};
const CODES = { Enter: "Enter", Escape: "Escape", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
  ArrowUp: "ArrowUp", ArrowDown: "ArrowDown", ArrowLeft: "ArrowLeft", ArrowRight: "ArrowRight", " ": "Space" };
const key = (combo) => {
  const parts = combo.split("+");
  const k = parts.pop();
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const init = { key: k, code: CODES[k] ?? (/^[a-z]$/i.test(k) ? "Key" + k.toUpperCase() : /^\d$/.test(k) ? "Digit" + k : k),
    bubbles: true, cancelable: true, composed: true,
    metaKey: mods.has("mod") || mods.has("cmd") || mods.has("meta"), ctrlKey: mods.has("ctrl"),
    altKey: mods.has("alt") || mods.has("option"), shiftKey: mods.has("shift") };
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent("keydown", init));
  target.dispatchEvent(new KeyboardEvent("keyup", init));
};
// Two frames, or 300 ms if frames don't come: WebKit stops animation frames in a window behind
// another, and a settle waiting on frames alone reported "hadn't settled" for a click that worked.
const settle = () => new Promise((r) => {
  let done = false;
  const finish = () => { if (!done) { done = true; setTimeout(r, 50); } };
  requestAnimationFrame(() => requestAnimationFrame(finish));
  setTimeout(finish, 300);
});
`;

async function launch(args) {
  checkOverlay();
  const pagesAt = args.indexOf("--pages");
  const longAt = args.indexOf("--long-page");
  const longWords = longAt === -1 ? 0 : Number(args[longAt + 1]);
  if (longAt !== -1 && !(longWords > 0))
    fail("--long-page takes a word count, like --long-page 500000");
  // A long page alone still wants a few ordinary pages around it, as a workspace has.
  const pages = pagesAt === -1 ? (longWords ? 5 : 0) : Number(args[pagesAt + 1]);
  if (pagesAt !== -1 && !(pages > 0)) fail("--pages takes a number of pages, like --pages 500");
  if (await send({ cmd: "info" }, { quiet: true })) {
    fail(`${NAME} is already running. Quit it first: node scripts/verify-desktop.mjs quit`);
  }

  // Every launch starts from nothing, so whatever a person or a run left in this folder is gone
  // before the app could open it.
  for (const folder of FOLDERS) removeFolder(folder);

  if (pages) {
    mkdirSync(DATA, { recursive: true });
    log(`seeding ${pages} pages`);
    const seeded = spawnSync(
      "cargo",
      [
        "run",
        "--quiet",
        "--release",
        "-p",
        "pikos-cli",
        "--",
        "stress",
        "seed",
        "--db",
        join(DATA, "default.sqlite"),
        "--shape",
        "mixed",
        "--pages",
        String(pages),
        // One page of exactly that many words for a speed question, or the seeder's own mix.
        ...(longWords ? ["--large-pages", "1", "--large-words", String(longWords)] : []),
      ],
      { cwd: ROOT, stdio: "inherit" }
    );
    if (seeded.status !== 0) fail("seeding failed; the CLI's output is above");
  }

  log(`building ${NAME}: a debug build with the ${FEATURE} feature`);
  // A Developer ID in the environment would sign, and an Apple ID would notarize, neither of which
  // a throwaway debug build wants.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("APPLE_"))
  );
  const built = spawnSync(
    "pnpm",
    ["tauri", "build", "--debug", "--bundles", "app", "--features", FEATURE, "--config", OVERLAY],
    { cwd: DESKTOP, env: { ...env, VITE_NO_UPDATER: "true" }, stdio: "inherit" }
  );
  if (built.status !== 0) fail("the build failed; its output is above");

  await openApp();
  await awaitWorkspace();
}

/**
 * Opens the last build again on the data the last run left, for a check that survives a quit.
 * With --no-workspace it returns once the driver answers, for a check that no workspace opens.
 */
async function relaunch(args) {
  checkOverlay();
  if (!existsSync(BINARY)) fail(`no build yet at ${APP}. Launch builds it.`);
  if (await send({ cmd: "info" }, { quiet: true })) {
    fail(`${NAME} is still running. Quit it first: node scripts/verify-desktop.mjs quit`);
  }

  const info = await openApp();
  if (args[0] === "--no-workspace") log(`${NAME} is running, pid ${info.pid}`);
  else await awaitWorkspace();
}

async function openApp() {
  log(`opening ${APP}`);
  const app = spawn(BINARY, [], { detached: true, stdio: "ignore" });
  app.unref();

  const info = await waitFor(
    "the driver answering",
    () => send({ cmd: "info" }, { quiet: true }),
    60
  );
  const problems = identityProblems(info);
  if (problems.length) fail(`the app that started isn't safe to drive: ${problems.join("; ")}`);
  return info;
}

async function awaitWorkspace() {
  const ready = await waitFor(
    "the workspace opening",
    async () => {
      const now = await send({ cmd: "info" }, { quiet: true });
      return now?.workspace ? now : null;
    },
    60
  );
  log(`${NAME} is running, pid ${ready.pid}, on ${ready.workspace}`);
}

async function doctor() {
  let failed = false;
  const line = (ok, what, detail = "") => {
    console.log(`${ok ? "✓" : "✗"} ${what}${detail ? `: ${detail}` : ""}`);
    if (!ok) failed = true;
  };
  for (const [tool, args] of [
    ["node", ["--version"]],
    ["pnpm", ["--version"]],
    ["cargo", ["--version"]],
  ]) {
    try {
      line(true, tool, execFileSync(tool, args, { encoding: "utf8" }).trim());
    } catch {
      line(false, tool, "not on PATH");
    }
  }
  line(process.platform === "darwin", "macOS", "the driver snapshots WebKit on macOS only");
  const identifier = JSON.parse(readFileSync(join(DESKTOP, OVERLAY), "utf8")).identifier;
  line(identifier === ID, "overlay identifier", identifier);
  line(existsSync(BINARY), "build", existsSync(BINARY) ? APP : "none yet; launch builds it");

  const info = await send({ cmd: "info" }, { quiet: true });
  if (!info) {
    line(false, "driver", `not answering on ${SOCKET}; launch starts it`);
  } else {
    const problems = info.ok ? identityProblems(info) : [info.error];
    line(
      problems.length === 0,
      "driver",
      problems.length ? problems.join("; ") : `pid ${info.pid}`
    );
    line(Boolean(info.workspace), "workspace", info.workspace ?? "not open yet");
  }
  line(
    resolve(DATA) !== resolve(join(LIB, "Application Support", "app.pikos.desktop")),
    "data folder",
    DATA
  );
  process.exit(failed ? 1 : 0);
}

/** Quits as the Quit menu item does, so the window's state and every pending write are saved.
 *  With `--as-system`, through macOS's own quit request instead: the Apple event the Dock's Quit,
 *  logging out and restarting send, which the app has to answer itself. */
async function quit(args) {
  const info = await send({ cmd: "info" }, { quiet: true });
  if (!info) {
    log(`${NAME} isn't running`);
    return;
  }
  if (identityProblems(info).length) fail("refusing to quit an app that isn't Pikos Verify");
  if (args.includes("--as-system")) {
    execFileSync("osascript", ["-e", `tell application ${JSON.stringify(APP)} to quit`]);
  } else {
    await send({ cmd: "quit" });
  }
  await waitFor(`${NAME} quitting`, async () => !alive(info.pid), 20);
  log(`quit ${NAME}, pid ${info.pid}`);
}

/** Kills whatever Pikos Verify is running, without the quit's save, so cleanup can't hang. */
async function kill() {
  const info = await send({ cmd: "info" }, { quiet: true });
  if (!info) return;
  if (identityProblems(info).length) fail("refusing to stop an app that isn't Pikos Verify");
  process.kill(info.pid, "SIGTERM");
  await waitFor(`${NAME} stopping`, async () => !alive(info.pid), 20);
}

const [command, ...args] = process.argv.slice(2);
const print = (value) =>
  console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
const printIfAny = (value) => {
  if (value !== null && value !== undefined) print(value);
};

switch (command) {
  case "launch":
    await launch(args);
    break;
  case "doctor":
    await doctor();
    break;
  case "wait": {
    // A control can hand back its answer just before the app restarts, so a check that a restart
    // happened names the pid it started from and waits for a different one.
    const fromAt = args.indexOf("--restart-from");
    const from = fromAt === -1 ? null : Number(args[fromAt + 1]);
    if (fromAt !== -1 && !(from > 0)) fail("--restart-from takes the pid the app had before");
    const until = Date.now() + 60_000;
    let info = null;
    while (Date.now() < until) {
      info = await readyInfo(1);
      if (info && (from === null || info.pid !== from)) break;
      info = null;
    }
    if (!info) {
      fail(
        from === null
          ? `${NAME} didn't open its workspace within 60 s`
          : `${NAME} didn't restart from pid ${from} within 60 s`
      );
    }
    const problems = identityProblems(info);
    if (problems.length) fail(`refusing to drive this app: ${problems.join("; ")}`);
    print(`pid ${info.pid}, on ${info.workspace}`);
    break;
  }
  case "click": {
    if (!args[0]) fail('click takes a control\'s name, like: click "New page"');
    print(
      await evaluate(`const c = find(${JSON.stringify(args[0])}, ${JSON.stringify(args[1] ?? null)});
click(c.el); await settle(); return "clicked " + c.role + " " + JSON.stringify(c.name);`)
    );
    break;
  }
  case "type":
    if (args[0] === undefined) fail("type takes the text to type");
    printIfAny(await evaluate(`type(${JSON.stringify(args[0])}); await settle();`));
    break;
  case "key":
    if (!args[0]) fail("key takes a combo, like Mod+n or Escape");
    printIfAny(await evaluate(`key(${JSON.stringify(args[0])}); await settle();`));
    break;
  case "menu":
    // The app menu's shortcuts are native, so a key event in the page never reaches them. A menu
    // item hands its id to the page through this hook (src-tauri/src/menu.rs), and so does this.
    if (!args[0])
      fail("menu takes a menu item's id, like new_page; src-tauri/src/menu.rs has them all");
    printIfAny(
      await evaluate(`if (typeof window.__onMenuEvent !== "function") throw new Error("the page has no menu hook yet");
window.__onMenuEvent(${JSON.stringify(args[0])}); await settle();`)
    );
    break;
  case "read": {
    const isNoWorkspace = args[0] === "--no-workspace";
    const selector = isNoWorkspace ? args[1] : args[0];
    print(
      await evaluate(
        `const el = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : "document.body"};
if (!el) throw new Error("nothing matches " + ${JSON.stringify(selector ?? "")});
return el.innerText;`,
        isNoWorkspace ? await answeringInfo() : undefined
      )
    );
    break;
  }
  case "controls":
    print(
      await evaluate(
        `return controls().map((c) => c.role + "  " + JSON.stringify(c.name.slice(0, 80))).join("\\n");`
      )
    );
    break;
  case "eval":
    if (!args[0])
      fail("eval takes the body of an async function, like: eval 'return document.title'");
    print(await evaluate(args[0]));
    break;
  case "screenshot": {
    const isNoWorkspace = args[0] === "--no-workspace";
    const target = isNoWorkspace ? args[1] : args[0];
    if (!target) fail("screenshot takes the PNG file to write");
    if (isNoWorkspace) await answeringInfo();
    else await confirmedInfo();
    const reply = await send({ cmd: "screenshot" });
    if (!reply.ok) fail(reply.error);
    const file = resolve(target);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(reply.png, "base64"));
    log(`wrote ${file}`);
    break;
  }
  case "quit":
    await quit(args);
    break;
  case "relaunch":
    await relaunch(args);
    break;
  case "window": {
    const numbers = args.map(Number);
    const isSetting = args.length === 4 && numbers.every((n) => Number.isFinite(n));
    if (args.length && !isSetting) fail("window takes nothing, or x y width height in points");
    await confirmedInfo();
    const bounds = isSetting
      ? { height: numbers[3], width: numbers[2], x: numbers[0], y: numbers[1] }
      : null;
    const reply = await send({ bounds, cmd: "window" });
    if (!reply.ok) fail(reply.error);
    print(`${reply.x} ${reply.y} ${reply.width} ${reply.height}`);
    break;
  }
  case "window-state": {
    const modes = ["minimized", "fullscreen", "normal"];
    if (args.length > 1 || (args[0] && !modes.includes(args[0]))) {
      fail(`window-state takes nothing, or one of ${modes.join(", ")}`);
    }
    await confirmedInfo();
    const reply = await send({ cmd: "windowState", mode: args[0] ?? null });
    if (!reply.ok) fail(reply.error);
    const { fullscreen, minHeight, minimized, minWidth } = reply;
    print(JSON.stringify({ fullscreen, minHeight, minimized, minWidth }));
    break;
  }
  case "window-buttons": {
    await confirmedInfo();
    const reply = await send({ cmd: "windowButtons" });
    if (!reply.ok) fail(reply.error);
    print(JSON.stringify(reply.buttons));
    break;
  }
  case "menu-bar": {
    await confirmedInfo();
    const reply = await send({ cmd: "menuBar" });
    if (!reply.ok) fail(reply.error);
    print(JSON.stringify(reply.menus));
    break;
  }
  case "choose": {
    if (args.length < 2)
      fail('choose takes a menu and an item by title, like choose View "Show Calendar"');
    const before = await confirmedInfo();
    const reply = await send({ cmd: "menuItem", path: args });
    if (!reply) fail(`${NAME} stopped answering after ${args.join(" › ")}`);
    if (!reply.ok) fail(reply.error);
    await evaluate("await settle();", before);
    print(JSON.stringify({ windows: reply.windows }));
    break;
  }
  case "mouse": {
    const button = Number(args[0]);
    if (!Number.isInteger(button)) fail("mouse takes AppKit's button number: 3 is back, 4 forward");
    const before = await confirmedInfo();
    const reply = await send({ button, cmd: "otherMouse" });
    if (!reply) fail(`${NAME} stopped answering before the click`);
    if (!reply.ok) fail(reply.error);
    printIfAny(await evaluate("await settle();", before));
    break;
  }
  case "cleanup":
    await kill();
    for (const folder of FOLDERS) removeFolder(folder);
    log(`${NAME}'s data, logs and caches are gone; the build stays in ${APP}`);
    break;
  default:
    // The header comment is the usage, so the two can't drift.
    console.log(
      readFileSync(fileURLToPath(import.meta.url), "utf8")
        .split("\n")
        .slice(1)
        .filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith("//")))
        .map((l) => l.replace(/^\/\/ ?/, ""))
        .join("\n")
    );
    if (command) fail(`no command ${command}`);
}
