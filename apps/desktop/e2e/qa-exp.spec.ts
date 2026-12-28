import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Page } from "@playwright/test";

import {
  test as appTest,
  bridgeCall,
  expect,
  flushWrites,
  mod,
  openEditorForPage,
  quickAdd,
  quitApp,
} from "./fixtures";

/** The folder the bridge writes this test's exports to, standing in for ~/Downloads. */
async function downloadsOf(app: Page) {
  return join(dirname(await bridgeCall<string>(app, "bridge_workspace_path")), "Downloads");
}

function row(app: Page, title: string) {
  return app.locator("[data-page-list-item]").filter({ hasText: title });
}

async function expectExported(app: Page, count: number) {
  await expect(app.getByText("Exported to Downloads", { exact: true })).toHaveCount(count);
}

appTest(
  "a page exports as Markdown to Downloads from its menu, ⌘⇧E and the palette, never over an earlier one",
  { tag: ["@EXP-12:2"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-12 reads the file the real writer wrote");
    await quickAdd(app, "Trip notes");
    await quickAdd(app, "Packing list");
    await openEditorForPage(app, "Trip notes");
    await app.keyboard.type("Pack light");
    await flushWrites(app);
    const downloads = await downloadsOf(app);

    await appTest.step("EXP-12 from its right-click menu", async () => {
      await row(app, "Trip notes").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Export as Markdown" }).click();
      await expectExported(app, 1);
      expect(readFileSync(join(downloads, "Trip notes.md"), "utf8")).toContain("Pack light");
    });

    await appTest.step("EXP-12 with ⌘⇧E on the open page, as a second file", async () => {
      await app.getByRole("textbox", { name: "Page content" }).click();
      await app.keyboard.press(mod("Mod+Shift+e"));
      await expectExported(app, 2);
      expect(readFileSync(join(downloads, "Trip notes 2.md"), "utf8")).toContain("Pack light");
    });

    await appTest.step("EXP-12 from the palette, as a third", async () => {
      await app.locator("body").click({ position: { x: 0, y: 0 } });
      await app.keyboard.press(mod("Mod+k"));
      const palette = app.getByRole("dialog", { name: "Search pages" });
      await palette.getByPlaceholder("Search pages, or > for commands…").fill(">export page");
      await palette.getByRole("button", { name: /^Export page as Markdown/ }).click();
      await expectExported(app, 3);
      expect(existsSync(join(downloads, "Trip notes 3.md"))).toBe(true);
      expect(readFileSync(join(downloads, "Trip notes.md"), "utf8")).toContain("Pack light");
    });

    await appTest.step("EXP-12 the menu doesn't offer it with several pages selected", async () => {
      await row(app, "Trip notes").click({ modifiers: ["ControlOrMeta"] });
      await row(app, "Packing list").click({ modifiers: ["ControlOrMeta"] });
      await expect(app.locator("[data-page-list-item][data-selected=true]")).toHaveCount(2);
      await row(app, "Packing list").click({ button: "right" });
      await expect(app.getByRole("menuitem", { name: "Delete" })).toBeVisible();
      await expect(app.getByRole("menuitem", { name: "Export as Markdown" })).toHaveCount(0);
    });
  }
);

appTest(
  "a link to a renamed page exports as [[its new title]], from the workspace and from the page alone",
  { tag: ["@EXP-14"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-14 reads the files the real writer wrote");
    await quickAdd(app, "Plans");
    await quickAdd(app, "Garden journal");
    const body = await openEditorForPage(app, "Garden journal");
    await app.keyboard.type("See [[Plans");
    await expect(app.getByRole("listbox", { name: "Link to page" })).toBeVisible();
    await app.keyboard.press("Enter");
    await expect(body.getByRole("button", { exact: true, name: "Plans" })).toBeVisible();
    await flushWrites(app);

    await row(app, "Plans").click();
    await app.getByLabel("Page title").click();
    await app.keyboard.press(mod("Mod+a"));
    await app.keyboard.type("Plans for spring");
    await app.keyboard.press("Enter");
    await expect(row(app, "Plans for spring")).toHaveCount(1);
    await flushWrites(app);
    const downloads = await downloadsOf(app);

    await appTest.step("EXP-14 the whole workspace writes the link by the new title", async () => {
      await app.getByRole("button", { exact: true, name: "Settings" }).click();
      await app.getByRole("button", { exact: true, name: "Your data" }).click();
      await app.getByRole("button", { exact: true, name: "Export Markdown" }).click();
      await expect(app.getByText("Saved to Downloads")).toBeVisible();
      const [folder] = readdirSync(downloads).filter((name) => name.startsWith("pikos-markdown-"));
      const tree = join(downloads, folder!);
      const file = readdirSync(tree, { recursive: true })
        .map(String)
        .find((path) => path.endsWith("Garden journal.md"));
      expect(readFileSync(join(tree, file!), "utf8")).toContain("See [[Plans for spring]]");
      await app.keyboard.press("Escape");
    });

    await appTest.step("EXP-14 the linking page alone writes it the same way", async () => {
      await row(app, "Garden journal").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Export as Markdown" }).click();
      await expectExported(app, 1);
      expect(readFileSync(join(downloads, "Garden journal.md"), "utf8")).toContain(
        "See [[Plans for spring]]"
      );
    });
  }
);

appTest(
  "a Markdown export without an image its page shows says so, from the workspace and from the page alone",
  { tag: ["@EXP-18:3"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-18 exports through the real writer");
    await quickAdd(app, "Harbour walk");
    await flushWrites(app);
    const pages = await bridgeCall<{ id: string; title: string }[]>(app, "list_pages");
    const image = "assets/0b0e6d0c-3f8e-4a59-9a43-1d6c2b7e8f10.png";
    await bridgeCall(app, "update_page", {
      id: pages.find((page) => page.title === "Harbour walk")!.id,
      updates: {
        content: JSON.stringify({
          content: [{ attrs: { src: image }, type: "image" }],
          type: "doc",
        }),
      },
    });

    await appTest.step("EXP-18 the page alone", async () => {
      await row(app, "Harbour walk").click({ button: "right" });
      await app.getByRole("menuitem", { name: "Export as Markdown" }).click();
      await expect(
        app.getByText(/^Exported to Downloads\. 1 image isn’t in the export/)
      ).toBeVisible();
      expect(existsSync(join(await downloadsOf(app), "Harbour walk.md"))).toBe(true);
    });

    await appTest.step("EXP-18 the whole workspace", async () => {
      await app.getByRole("button", { exact: true, name: "Settings" }).click();
      await app.getByRole("button", { exact: true, name: "Your data" }).click();
      await app.getByRole("button", { exact: true, name: "Export Markdown" }).click();
      await expect(
        app.getByText(/^Saved to Downloads\. 1 image isn’t in the export/)
      ).toBeVisible();
      await expect(app.getByRole("button", { name: "Show in Finder" })).toBeVisible();
    });
  }
);

interface TaskPage {
  completedAt: string | null;
  id: string;
  scheduledStart: string | null;
  status: string;
  subtitle: string | null;
  title: string;
}

/** Every page with what its export has to carry, by title, leaving out its id. */
async function taskPages(app: Page) {
  const pages = await bridgeCall<TaskPage[]>(app, "list_pages");
  const described = await Promise.all(
    pages.map(async ({ completedAt, id, scheduledStart, status, subtitle, title }) => {
      const rule = await bridgeCall<{ rrule: string } | null>(app, "get_recurrence_rule", {
        pageId: id,
      });
      const reminders = await bridgeCall<{ minutesBefore: number }[]>(app, "list_page_reminders", {
        pageId: id,
      });
      return {
        completedAt,
        reminders: reminders.map((r) => r.minutesBefore).sort((a, b) => a - b),
        rrule: rule?.rrule ?? null,
        scheduledStart,
        status,
        subtitle,
        title,
      };
    })
  );

  return described.sort((a, b) => a.title.localeCompare(b.title));
}

appTest(
  "a Markdown export imported into an empty workspace keeps subtitles, repeats, reminders and done times",
  { tag: ["@EXP-05:5"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-05 exports and imports through the real writer");
    const scheduledStart = "2030-06-03T09:00:00";
    const timezone = "America/New_York";
    const page = { content: "", folderId: null, priority: 0, tags: [] };
    const standup = await bridgeCall<TaskPage>(app, "create_page", {
      data: { ...page, status: "not_started", subtitle: 'Room "4"', title: "Standup" },
    });
    await bridgeCall(app, "create_page_schedule", {
      data: { pageId: standup.id, scheduledStart, timezone },
    });
    await bridgeCall(app, "create_recurrence_rule", {
      data: { pageId: standup.id, rrule: "FREQ=WEEKLY;BYDAY=MO", scheduledStart, timezone },
    });
    for (const minutesBefore of [0, 15]) {
      await bridgeCall(app, "create_page_reminder", {
        data: { minutesBefore, pageId: standup.id },
      });
    }
    await bridgeCall(app, "create_page", {
      data: {
        ...page,
        completedAt: "2026-06-02T17:45:00",
        status: "done",
        subtitle: "For the board",
        title: "Report",
      },
    });
    const before = await taskPages(app);
    expect(before.map((p) => p.title)).toEqual(["Report", "Standup"]);

    const { path } = await bridgeCall<{ path: string }>(app, "export_markdown", {
      includeSynced: false,
    });
    const files = readdirSync(path)
      .filter((name) => name.endsWith(".md"))
      .map((name) => ({ content: readFileSync(join(path, name), "utf8"), path: name }));
    await bridgeCall(app, "reset_db");
    await app.goto("/");
    expect(await taskPages(app)).toEqual([]);

    await app.evaluate(
      (vault) => {
        (window as unknown as Record<string, unknown>)["__PIKOS_TEST_VAULT__"] = vault;
      },
      { files, path: "/tmp/pikos-e2e-export" }
    );
    await app.getByRole("button", { exact: true, name: "Settings" }).click();
    await app.getByRole("button", { exact: true, name: "Your data" }).click();
    await app.getByRole("button", { name: /Select folder/ }).click();
    await app.getByRole("button", { name: /^Import 2 pages/ }).click();
    await expect(app.getByText(/^Imported 2 pages into/)).toBeVisible();

    expect(await taskPages(app)).toEqual(before);
  }
);

/** Overwrite part of the workspace file, as the manual row's `dd` does. */
function damage(file: string) {
  execFileSync("dd", [
    "if=/dev/urandom",
    `of=${file}`,
    "bs=4096",
    "seek=4",
    "count=4",
    "conv=notrunc",
  ]);
}

appTest(
  "a workspace damaged while the app was closed opens to the damaged screen with its snapshots",
  { tag: ["@EXP-15"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-15 damages the real writer's file");
    await quickAdd(app, "Before the damage");
    // The snapshot an import leaves, so the restore list has one to offer.
    await bridgeCall(app, "backup_db_before_import");
    await flushWrites(app);
    damage(await quitApp(app));
    await app.goto("/");

    await appTest.step("EXP-15 it opens to Your workspace file is damaged", async () => {
      await expect(app.getByText("Your workspace file is damaged")).toBeVisible();
      await expect(app.getByRole("main", { name: "Workspace" })).toHaveCount(0);
    });

    await appTest.step("EXP-15 it offers Show backups and the snapshots to restore", async () => {
      await expect(app.getByRole("button", { name: "Show backups" })).toBeVisible();
      await expect(app.getByText("Before an import")).toBeVisible();
      await expect(app.getByRole("button", { name: /^Restore the backup from / })).toHaveCount(1);
    });
  }
);

appTest(
  "a workspace damaged while the app is open gives way to the damaged screen and takes no more edits",
  { tag: ["@EXP-16"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "EXP-16 damages the real writer's file");
    await quickAdd(app, "Before the damage");
    await bridgeCall(app, "backup_db_before_import");
    await flushWrites(app);
    const file = await bridgeCall<string>(app, "bridge_workspace_path");
    // As the app's own background checkpoint would by now: recent writes leave the
    // write-ahead log for the file, so the damage lands on pages the app reads.
    execFileSync("sqlite3", ["-cmd", ".timeout 5000", file, "PRAGMA wal_checkpoint(TRUNCATE);"]);
    damage(file);

    await appTest.step("EXP-16 working on gives way to the damaged screen", async () => {
      const damaged = app.getByText("Your workspace file is damaged");
      const work = [
        () => quickAdd(app, "After the damage"),
        () => app.getByRole("button", { name: /^Upcoming/ }).click(),
        () => app.getByRole("button", { exact: true, name: "Trash" }).click(),
        () => app.getByRole("button", { name: "Show calendar" }).click(),
        async () => {
          await app.keyboard.press(mod("Mod+k"));
          await app.keyboard.type("damage");
          await app.keyboard.press("Escape");
        },
      ];
      for (const step of work) {
        if (await damaged.isVisible()) break;
        await step().catch(() => undefined);
      }
      await expect(app.getByText("Your workspace file is damaged")).toBeVisible();
      await expect(app.getByRole("button", { name: /^Restore the backup from / })).toHaveCount(1);
    });

    await appTest.step("EXP-16 no further edit reaches the workspace", async () => {
      await expect(app.getByRole("main", { name: "Workspace" })).toHaveCount(0);
      await expect(app.getByRole("textbox")).toHaveCount(0);
    });
  }
);
