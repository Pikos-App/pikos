#!/usr/bin/env node
// qa: WIN-02, WIN-04, EDIT-16, INST-08
// Drives the QA rows that quit the app and open it again on the same data, on Pikos Verify:
//
//   WIN-02   closing the window and opening the app again brings its state back
//   WIN-04   after Quit and a relaunch, the window's size and position and the last view persist
//   EDIT-16  after Quit and a relaunch, an image pasted into a page earlier still renders
//   and macOS's own quit request, which the Dock's Quit and a logout send, saves the last typing
//   INST-08  a workspace list naming a file outside the app's data folder, as another build's list
//            does, opens nothing: the app says why and the file is left untouched
//
//   node scripts/verify-relaunch-rows.mjs
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. On a Mac the window's close ends the app,
// and Quit closes the window, so one quit takes both window rows. Exit 0 when every row passes.

import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { check, DATA, DB, drive, eventually, pidOf, runRows } from "./lib/verify-rows.mjs";

/** A frame no fresh window opens at, small enough to fit any Mac's screen. */
const FRAME = { height: 640, width: 980, x: 90, y: 110 };
/** A view no fresh launch opens on. */
const LAST_VIEW = "Upcoming";
const IMAGE_PAGE = "EDIT-16 image page";
/** Typed straight before a quit, while the write queue still holds it. */
const TYPED_BEFORE_QUIT = "typed just before the Dock's Quit";
/** A 2×2 red PNG, so the pasted image has pixels a decode can measure. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==";

function frame() {
  const [x, y, width, height] = drive("window").split(" ").map(Number);

  return { height, width, x, y };
}

function sameFrame(a, b) {
  return ["x", "y", "width", "height"].every((side) => Math.abs(a[side] - b[side]) <= 1);
}

function quitAndRelaunch(row, pid, ...quitArgs) {
  drive("quit", ...quitArgs);
  drive("relaunch");
  const next = pidOf(drive("wait"));
  check(row, `the app opened again as a new process (pid ${pid} → ${next})`, next !== pid);

  return next;
}

function openPageTitle() {
  return drive("read", '[aria-label="Page title"]');
}

function pasteImage() {
  drive(
    "eval",
    `const bytes = Uint8Array.from(atob(${JSON.stringify(PNG_BASE64)}), (c) => c.charCodeAt(0));
const data = new DataTransfer();
data.items.add(new File([bytes], "red.png", { type: "image/png" }));
const editor = document.querySelector(".ProseMirror");
editor.focus();
editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));`
  );
}

/** True once the open page shows an image the web view has decoded. */
function imageRenders() {
  return (
    drive(
      "eval",
      `const img = document.querySelector(".ProseMirror .pikos-image-wrapper img");
if (!img) return false;
await img.decode().catch(() => {});
return img.complete && img.naturalWidth > 0;`
    ) === "true"
  );
}

function savedImages() {
  return readdirSync(join(DATA, "assets")).filter((name) => name.endsWith(".png"));
}

/** Points every workspace the app knows at `file`, as copying another build's list over does. */
function pointWorkspacesAt(file) {
  const store = join(DATA, "workspaces.json");
  const saved = JSON.parse(readFileSync(store, "utf8"));
  saved.workspaces = saved.workspaces.map((workspace) => ({ ...workspace, dbPath: file }));
  writeFileSync(store, JSON.stringify(saved));
}

/** The window's text, or nothing while the page is still loading and can't run a script yet. */
function readWithoutWorkspace() {
  try {
    return drive("read", "--no-workspace");
  } catch {
    return "";
  }
}

runRows(() => {
  console.log(drive("launch"));
  let pid = pidOf(drive("wait"));

  // WIN-02, WIN-04
  const placed = frame();
  drive("window", ...[FRAME.x, FRAME.y, FRAME.width, FRAME.height].map(String));
  check(
    "WIN-04",
    "the window took the new frame",
    eventually(() => sameFrame(frame(), FRAME))
  );
  check("WIN-04", "the new frame isn't where a fresh window opens", !sameFrame(placed, FRAME));
  drive("click", LAST_VIEW, "button");
  check(
    "WIN-04",
    `${LAST_VIEW} is showing before the quit`,
    eventually(() => drive("read", "h1") === LAST_VIEW)
  );

  pid = quitAndRelaunch("WIN-02", pid);
  check(
    "WIN-04",
    "the window opens at the frame it was left at",
    eventually(() => sameFrame(frame(), FRAME))
  );
  check("WIN-02", "the window state is back", sameFrame(frame(), FRAME));
  check(
    "WIN-04",
    `the app opens on ${LAST_VIEW}, the view it was left on`,
    eventually(() => drive("read", "h1") === LAST_VIEW)
  );

  // EDIT-16
  drive("menu", "new_page");
  drive("type", IMAGE_PAGE);
  drive("key", "Enter");
  drive("click", IMAGE_PAGE, "link");
  check(
    "EDIT-16",
    "the new page is open",
    eventually(() => openPageTitle() === IMAGE_PAGE)
  );
  pasteImage();
  check("EDIT-16", "the pasted image renders", eventually(imageRenders));
  check("EDIT-16", "the image is saved in the workspace", savedImages().length === 1);

  pid = quitAndRelaunch("EDIT-16", pid);
  check(
    "EDIT-16",
    "the page reopens",
    eventually(() => openPageTitle() === IMAGE_PAGE)
  );
  check("EDIT-16", "the image still renders after the relaunch", eventually(imageRenders));

  // The Dock's Quit and a logout send macOS's own quit request, not the menu's.
  drive("eval", 'document.querySelector(".ProseMirror").focus();');
  drive("type", TYPED_BEFORE_QUIT);
  quitAndRelaunch("System quit", pid, "--as-system");
  check(
    "System quit",
    "typing still waiting on the write queue was saved",
    eventually(() => drive("read", '[aria-label="Page content"]').includes(TYPED_BEFORE_QUIT))
  );

  // INST-08
  drive("quit");
  const outside = mkdtempSync(join(tmpdir(), "pikos-inst-08-"));
  try {
    const foreign = join(outside, "default.sqlite");
    copyFileSync(DB, foreign);
    pointWorkspacesAt(foreign);
    const modifiedBefore = statSync(foreign).mtimeMs;

    drive("relaunch", "--no-workspace");
    check(
      "INST-08",
      "the app says it couldn't open the workspace, naming the other file as outside its folder",
      eventually(() => {
        const screen = readWithoutWorkspace();
        return (
          screen.includes("Couldn't open your workspace") &&
          screen.includes(basename(outside)) &&
          screen.includes("outside this app's data folder")
        );
      })
    );
    check(
      "INST-08",
      "the other file's modified time hasn't changed",
      statSync(foreign).mtimeMs === modifiedBefore
    );
    // SQLite's first write lands in the journal, so an open leaves the file's own time alone.
    check("INST-08", "no journal was opened beside it", !existsSync(`${foreign}-wal`));
  } finally {
    rmSync(outside, { force: true, recursive: true });
  }
});
