#!/usr/bin/env node
// qa: UPD-01
// Drives the QA row about updating over the previous release, on Pikos Verify:
//
//   UPD-01  this build opens a workspace at the previous release's schema: nothing is lost, the
//           page count is unchanged, and Settings → Your data → Restore lists "Before an update
//           changed the workspace", whose file still holds the old workspace
//
//   node scripts/verify-update-rows.mjs
//
// The workspace is invented and built here: the migrations of the newest release tag this branch
// contains, recorded as sqlx records them, then folders, tags, dates, a repeat, a reminder, a done
// page, a trashed one and an image. The previous release's own binary never runs, so its installer
// and the signed build's update stay with a person (UPD-02). When the tag and this tree have the
// same migrations no backup is due, and the script checks that none is listed.
//
// It launches a fresh Pikos Verify (scripts/verify-desktop.mjs, which builds it), takes the window
// to the front while it runs, and cleans up after itself. Exit 0 when every check passes.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { check, DATA, DB, drive, eventually, LOG, pidOf, runRows } from "./lib/verify-rows.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MIGRATIONS = "crates/pikos-db/migrations";
const BACKUPS = join(DATA, "backups");
const BACKUP_LABEL = "Before an update changed the workspace";
const FILLER_PAGES = 40;
/** A 2×2 red PNG, so the image has pixels a decode can measure. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==";

function git(...args) {
  return execFileSync("git", ["-C", ROOT, ...args], { encoding: "utf8" });
}

/** The newest release this branch contains, leaving out one being tagged at this very commit. */
function previousRelease() {
  const tags = git("tag", "--merged", "HEAD", "--no-contains", "HEAD", "--sort=-v:refname");
  const release = tags.split("\n").find((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
  if (!release) throw new Error("no release tag before HEAD; fetch the tags and run it again");

  return release;
}

function migrationsAt(tag) {
  return git("ls-tree", "--name-only", tag, `${MIGRATIONS}/`)
    .split("\n")
    .filter((path) => path.endsWith(".sql"))
    .map((path) => ({ name: basename(path), sql: git("show", `${tag}:${path}`) }));
}

function versionOf(name) {
  return Number(name.split("_")[0]);
}

function newestVersion(names) {
  return Math.max(...names.map(versionOf));
}

/** Stand-ins for the functions the app registers for its triggers. The title keys and the instants
 *  they would derive are left NULL, which the app fills in on its first open. */
function registerFunctions(db) {
  db.function("pikos_utc", { varargs: true }, () => null);
  db.function("pikos_writer", () => "verify-update-rows");
  db.function("pikos_title_key", { varargs: true }, () => null);
  db.function("pikos_hlc_next", { varargs: true }, (previous) => previous);
  db.function("pikos_now_ms", () => Date.now());
}

/** Applies the release's migrations and records each as sqlx does, so this build's migrator
 *  accepts them only if every one is byte for byte the file it carries. */
function migrate(db, migrations) {
  db.exec(`CREATE TABLE _sqlx_migrations (
    version BIGINT PRIMARY KEY,
    description TEXT NOT NULL,
    installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    success BOOLEAN NOT NULL,
    checksum BLOB NOT NULL,
    execution_time BIGINT NOT NULL
  )`);
  const record = db.prepare(
    `INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
     VALUES (?, ?, 1, ?, 0)`
  );
  for (const { name, sql } of migrations) {
    db.exec(sql);
    const description = name
      .replace(/^\d+_/, "")
      .replace(/\.sql$/, "")
      .replaceAll("_", " ");
    record.run(versionOf(name), description, createHash("sha384").update(sql).digest());
  }
}

function paragraph(text) {
  return { content: [{ text, type: "text" }], type: "paragraph" };
}

/** `YYYY-MM-DD` that many days from today, local. */
function day(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);

  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

/** Everything the seeded pages carry that the checks read back. */
const SEEDED = {
  body: "Written by the release before this one",
  folder: "Garden plans",
  imagePage: "Seed catalogue",
  plainPage: "Paint colours",
  repeatPage: "Water the beds",
  schedule: `${day(9)}T09:30:00`,
  tag: "outdoors",
  trashed: "Old compost note",
};

function seed(db) {
  const now = new Date().toISOString();
  const insertPage = db.prepare(
    `INSERT INTO pages (id, folder_id, title, content, content_text, status, tags, sort_order,
       scheduled_start, scheduled_end, completed_at, deleted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let order = 0;
  const addPage = (page) =>
    insertPage.run(
      page.id,
      page.folder ?? null,
      page.title,
      JSON.stringify({ content: page.blocks ?? [], type: "doc" }),
      page.text ?? "",
      page.done ? "done" : "not_started",
      JSON.stringify(page.tags ?? []),
      order++,
      page.start ?? null,
      page.end ?? null,
      page.done ? `${day(-1)}T10:00:00` : null,
      page.trashed ? now : null,
      now,
      now
    );

  db.prepare(
    "INSERT INTO folders (id, name, sort_order, created_at, updated_at) VALUES (?, ?, 0, ?, ?)"
  ).run("upd-folder", SEEDED.folder, now, now);
  db.prepare("INSERT INTO tags (id, name) VALUES (?, ?)").run("upd-tag", SEEDED.tag);

  mkdirSync(join(DATA, "assets"), { recursive: true });
  const image = join(DATA, "assets", "0b7ad1f2-5f0c-4b7e-9a39-6d1c2f3a4b5c.png");
  writeFileSync(image, Buffer.from(PNG_BASE64, "base64"));

  addPage({
    blocks: [
      paragraph(SEEDED.body),
      { attrs: { "data-asset-path": image, src: image }, type: "image" },
    ],
    folder: "upd-folder",
    id: "upd-image",
    tags: [SEEDED.tag],
    text: SEEDED.body,
    title: SEEDED.imagePage,
  });
  addPage({
    end: `${day(9)}T10:00:00`,
    folder: "upd-folder",
    id: "upd-repeat",
    start: SEEDED.schedule,
    title: SEEDED.repeatPage,
  });
  addPage({ done: true, folder: "upd-folder", id: "upd-done", title: "Order gravel" });
  addPage({ id: "upd-trashed", title: SEEDED.trashed, trashed: true });
  addPage({ id: "upd-allday", start: day(12), title: SEEDED.plainPage });
  for (let i = 1; i <= FILLER_PAGES; i++) {
    const text = `Filler text ${i}`;
    addPage({ blocks: [paragraph(text)], id: `upd-filler-${i}`, text, title: `Filler page ${i}` });
  }

  db.prepare("INSERT INTO page_tags (page_id, tag_id) VALUES ('upd-image', 'upd-tag')").run();
  db.prepare(
    `INSERT INTO page_recurrence_rules
       (id, page_id, rrule, scheduled_start, scheduled_end, timezone, created_at)
     VALUES ('upd-rule', 'upd-repeat', 'FREQ=WEEKLY', ?, ?, 'America/New_York', ?)`
  ).run(SEEDED.schedule, `${day(9)}T10:00:00`, now);
  db.prepare(
    `INSERT INTO page_schedules (id, page_id, scheduled_start, created_at)
     VALUES ('upd-schedule', 'upd-allday', ?, ?)`
  ).run(day(12), now);
  db.prepare(
    "INSERT INTO page_reminders (id, page_id, minutes_before, created_at) VALUES (?, ?, 10, ?)"
  ).run("upd-reminder", "upd-repeat", now);
}

/** Puts the previous release's workspace where Pikos Verify keeps its own. */
function placeOldWorkspace(migrations) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(`${DB}${suffix}`, { force: true });
  rmSync(BACKUPS, { force: true, recursive: true });

  const db = new DatabaseSync(DB);
  try {
    db.exec("PRAGMA journal_mode = WAL");
    registerFunctions(db);
    migrate(db, migrations);
    seed(db);
  } finally {
    db.close();
  }
}

function query(file, sql) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Object.values(db.prepare(sql).get())[0];
  } finally {
    db.close();
  }
}

const COUNTS = {
  "live pages": "SELECT count(*) FROM pages WHERE deleted_at IS NULL",
  "trashed pages": "SELECT count(*) FROM pages WHERE deleted_at IS NOT NULL",
  folders: "SELECT count(*) FROM folders",
  "tags on pages": "SELECT count(*) FROM page_tags",
  dates: "SELECT count(*) FROM page_schedules",
  repeats: "SELECT count(*) FROM page_recurrence_rules",
  reminders: "SELECT count(*) FROM page_reminders",
};

function counts(file) {
  return Object.fromEntries(Object.entries(COUNTS).map(([what, sql]) => [what, query(file, sql)]));
}

function backups() {
  return existsSync(BACKUPS) ? readdirSync(BACKUPS).filter((f) => f.endsWith(".sqlite")) : [];
}

function controls() {
  return drive("controls");
}

function openPage(title) {
  drive("click", title, "link");
  check(
    "UPD-01",
    `${title} opens`,
    eventually(() => drive("read", '[aria-label="Page title"]') === title)
  );
}

/** What the seeded pages carry, read where a person reads it. */
function checkPagesRead() {
  const inbox = FILLER_PAGES + 1;
  check(
    "UPD-01",
    `the sidebar counts ${inbox} open pages in Inbox and 2 in ${SEEDED.folder}`,
    eventually(() => {
      const shown = controls();
      return (
        shown.includes(`"Inbox ${inbox}"`) &&
        shown.includes(`${JSON.stringify(`${SEEDED.folder} 2`)}`)
      );
    })
  );

  drive("click", SEEDED.folder, "button");
  openPage(SEEDED.imagePage);
  check(
    "UPD-01",
    "its text is there",
    eventually(() => drive("read", '[aria-label="Page content"]').includes(SEEDED.body))
  );
  check(
    "UPD-01",
    "its image renders",
    eventually(
      () =>
        drive(
          "eval",
          `const img = document.querySelector(".ProseMirror .pikos-image-wrapper img");
           if (!img) return false;
           await img.decode().catch(() => {});
           return img.complete && img.naturalWidth > 0;`
        ) === "true"
    )
  );
  check("UPD-01", "its tag is there", controls().includes(`"Tags: ${SEEDED.tag}"`));

  openPage(SEEDED.repeatPage);
  const shown = controls();
  check("UPD-01", "its time is there", /"Scheduled: .*9:30.*"/.test(shown));
  check("UPD-01", "its repeat is there", shown.includes('"Repeat: Every week"'));
  check("UPD-01", "its reminder is there", shown.includes('"Reminder: 10 minutes before"'));

  drive("click", "Trash", "button");
  check(
    "UPD-01",
    "the trashed page is in Trash",
    eventually(() => drive("read").includes(SEEDED.trashed))
  );
}

/** The page count and the Restore list in Settings, then the file behind the entry. `from` is the
 *  migration the backup should hold, or null when none is due. */
function checkRestoreList(tag, before, from) {
  drive("menu", "settings");
  drive("click", "Your data", "button");
  check(
    "UPD-01",
    `Settings counts ${before["live pages"]} pages`,
    eventually(() => new RegExp(`\\nPages\\n${before["live pages"]}\\n`).test(drive("read")))
  );
  if (from === null) {
    check("UPD-01", "no backup is listed, as none was due", !drive("read").includes(BACKUP_LABEL));
    check("UPD-01", "no backup was made", backups().length === 0);
    return;
  }

  check(
    "UPD-01",
    `Restore lists "${BACKUP_LABEL}"`,
    eventually(() => drive("read").includes(BACKUP_LABEL))
  );
  const files = backups();
  check("UPD-01", "one backup was made", files.length === 1);
  if (files.length !== 1) return;

  const file = join(BACKUPS, files[0]);
  check(
    "UPD-01",
    `the backup is ${tag}'s workspace, at migration ${from}`,
    query(file, "SELECT max(version) FROM _sqlx_migrations") === from
  );
  check(
    "UPD-01",
    "the backup holds everything the workspace held",
    JSON.stringify(counts(file)) === JSON.stringify(before)
  );
}

runRows(() => {
  const tag = previousRelease();
  const old = migrationsAt(tag);
  const oldVersion = newestVersion(old.map((m) => m.name));
  const newVersion = newestVersion(
    readdirSync(join(ROOT, MIGRATIONS)).filter((name) => name.endsWith(".sql"))
  );
  const migrates = newVersion > oldVersion;
  console.log(
    `${tag} is at migration ${oldVersion} and this build at ${newVersion}` +
      (migrates ? "" : ", so no migration is due and no backup should be made")
  );

  console.log(drive("launch"));
  const pid = pidOf(drive("wait"));
  drive("quit");
  placeOldWorkspace(old);
  const before = counts(DB);

  drive("relaunch");
  const next = pidOf(drive("wait"));
  check("UPD-01", `the build opens ${tag}'s workspace`, next !== pid);
  check(
    "UPD-01",
    `the workspace is at migration ${newVersion}`,
    query(DB, "SELECT max(version) FROM _sqlx_migrations") === newVersion
  );
  const after = counts(DB);
  for (const [what, count] of Object.entries(before)) {
    check("UPD-01", `${what}: ${count} before, ${after[what]} after`, after[what] === count);
  }
  checkPagesRead();
  checkRestoreList(tag, before, migrates ? oldVersion : null);
  check("UPD-01", "nothing panicked", !readFileSync(LOG, "utf8").includes("[panic]"));
});
