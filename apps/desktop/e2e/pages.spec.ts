import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import {
  test as appTest,
  bridgeCall,
  createFolder,
  flushWrites,
  isMacBrowser,
  mod,
  openEditorForPage,
  quickAdd,
  quickAddWithSubtitle,
  ringDoorbell,
  WRITE_QUEUE_DEBOUNCE_MS,
} from "./fixtures";

appTest("open page and edit content @smoke", async ({ app }) => {
  await quickAdd(app, "my test page");
  await quickAdd(app, "other page");

  await app.locator("[data-page-list-item]").getByText("my test page").click();
  await expect(app.locator("[data-page-list-item][data-active='true']")).toContainText(
    "my test page"
  );

  // The title renders as a div when unfocused and a textarea when focused.
  const titleDisplay = app.getByLabel("Page title");
  await expect(titleDisplay).toHaveText("my test page");
  await titleDisplay.click();
  const titleInput = app.getByRole("textbox", { name: "Page title" });
  await expect(titleInput).toBeFocused();
  await app.keyboard.press(mod("Mod+a"));
  await app.keyboard.type("renamed page");
  await expect(titleInput).toHaveValue("renamed page");

  await expect(app.locator("[data-page-list-item][data-active='true']")).toContainText(
    "renamed page"
  );

  const editor = app.getByRole("textbox", { name: "Page content" });
  await editor.click();
  await app.keyboard.type("Hello world");
  await expect(editor).toContainText("Hello world");

  await app.locator("[data-page-list-item]").getByText("other page").click();
  await app.locator("[data-page-list-item]").getByText("renamed page").click();
  await expect(app.getByLabel("Page title")).toHaveText("renamed page");
  await expect(editor).toContainText("Hello world");
});

// Two characters, not one: a caret re-placed after the state round-trip lands the first correctly and
// sends every later one to the end ("abcXdefY" instead of "abcXYdef").
appTest("typing into the middle of a title stays there @smoke", async ({ app }) => {
  await quickAdd(app, "abcdef");

  await app.locator("[data-page-list-item]").getByText("abcdef").click();

  await app.getByLabel("Page title").click();
  const titleInput = app.getByRole("textbox", { name: "Page title" });
  await expect(titleInput).toBeFocused();
  await app.keyboard.press("ArrowLeft");
  await app.keyboard.press("ArrowLeft");
  await app.keyboard.press("ArrowLeft");
  await app.keyboard.type("XY");
  await expect(titleInput).toHaveValue("abcXYdef");
});

appTest(
  "a page without a subtitle offers none, and one cleared stays gone when the page is opened again",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to give a page a subtitle");
    await quickAdd(app, "elsewhere");
    await quickAddWithSubtitle(app, "trip notes", "By train");
    const subtitle = app.getByLabel("Page subtitle");

    await openEditorForPage(app, "elsewhere");
    await expect(subtitle).toHaveCount(0);
    await app.getByLabel("Page title").click();
    await app.keyboard.press("Enter");
    await expect(app.getByRole("textbox", { name: "Page content" })).toBeFocused();

    await openEditorForPage(app, "trip notes");
    await subtitle.click();
    await app.keyboard.type(" and boat");
    await app.keyboard.press("Enter");
    await expect(subtitle).toHaveText("By train and boat");

    await subtitle.click();
    await app.getByRole("textbox", { name: "Page subtitle" }).fill("");
    await expect(app.getByRole("textbox", { name: "Page subtitle" })).toBeFocused();
    await app.keyboard.press("Enter");
    await expect(subtitle).toHaveCount(0);

    await openEditorForPage(app, "elsewhere");
    await openEditorForPage(app, "trip notes");
    await expect(app.getByLabel("Page title")).toHaveText("trip notes");
    await expect(subtitle).toHaveCount(0);
  }
);

appTest("complete a page via status toggle @smoke", async ({ app }) => {
  await quickAdd(app, "task to complete");

  const pageItem = app.locator("[data-page-list-item]").filter({ hasText: "task to complete" });
  await expect(pageItem).toBeVisible();

  await pageItem.getByRole("checkbox", { name: /^Complete / }).click();

  await expect(pageItem).not.toBeVisible();

  const completedToggle = app.getByRole("button", { name: /Completed/ });
  await expect(completedToggle).toBeVisible();

  await completedToggle.click();
  await expect(
    app.locator("[data-page-list-item]").filter({ hasText: "task to complete" })
  ).toBeVisible();
});

appTest("delete a page and undo @smoke", { tag: ["@TRASH-02:3"] }, async ({ app }) => {
  await quickAdd(app, "page to delete");

  const pageItem = app.locator("[data-page-list-item]").filter({ hasText: "page to delete" });
  await expect(pageItem).toBeVisible();

  await pageItem.click({ button: "right" });
  await app.getByRole("menuitem", { name: "Delete" }).click();

  await expect(pageItem).not.toBeVisible();
  const toast = app.getByRole("alert", { name: /page to delete/ });
  await expect(toast).toBeVisible();

  // The toast's action button is labelled "Undo" (UndoDeleteContext.requestDeletePage), not "Undo delete".
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(pageItem).toBeVisible();
});

const UNDO_NOTICE_MS = 8000;

appTest(
  "the undo notice stays while focus is on it and goes once focus leaves",
  { tag: ["@A11Y-06"] },
  async ({ app }) => {
    await quickAdd(app, "page to delete");
    const pageItem = app.locator("[data-page-list-item]").filter({ hasText: "page to delete" });

    async function deleteAndFocusUndo() {
      await pageItem.click({ button: "right" });
      await app.getByRole("menuitem", { name: "Delete" }).click();
      await expect(pageItem).not.toBeVisible();
      const undo = app
        .getByRole("alert", { name: /page to delete/ })
        .getByRole("button", { name: "Undo" });
      await undo.focus();
      return undo;
    }

    const undo = await deleteAndFocusUndo();
    await app.waitForTimeout(UNDO_NOTICE_MS + 1000);
    await expect(undo).toBeVisible();
    await app.keyboard.press("Enter");
    await expect(pageItem).toBeVisible();

    const nextUndo = await deleteAndFocusUndo();
    await nextUndo.blur();
    await expect(nextUndo).not.toBeVisible({ timeout: UNDO_NOTICE_MS + 2000 });
    await expect(pageItem).not.toBeVisible();
  }
);

appTest("move page to folder via context menu @smoke", { tag: ["@LIST-05:2"] }, async ({ app }) => {
  await createFolder(app, "Work");

  // Create the page from Inbox: quickAdd lands pages in the active view's folder.
  await app.getByRole("button", { name: /Inbox/ }).click();
  await quickAdd(app, "movable page");

  const pageItem = app.locator("[data-page-list-item]").filter({ hasText: "movable page" });
  await expect(pageItem).toBeVisible();

  await pageItem.click({ button: "right" });
  await app.getByRole("menuitem", { name: "Move to folder" }).click();
  await app.getByRole("menuitemradio", { name: /Work/ }).click();

  await expect(pageItem).not.toBeVisible();

  await app.getByRole("button", { name: "Work" }).click();
  await expect(
    app.locator("[data-page-list-item]").filter({ hasText: "movable page" })
  ).toBeVisible();
});

// Reorder commits only in manual sort mode (the default sort is by date), so the test switches first.
// Guards the SortableContext wiring over the page-list rows (useThreePanelDnD's page branch), which
// could fail silently while folders still rearrange.

appTest("drag a page above another reorders the page list", async ({ app }) => {
  await quickAdd(app, "alpha task");
  await quickAdd(app, "bravo task");
  await quickAdd(app, "charlie task");

  // Reorder is a no-op in the automatic sort modes.
  await app.getByRole("button", { name: /^Sort (by|manually)/ }).click();
  await app.getByRole("menuitemradio", { name: "Manual" }).click();
  await expect(app.getByRole("button", { name: "Sort manually" })).toBeVisible();

  // Manual sort defaults to creation order, newest or oldest first by build; either way the post-drag order must differ.
  const items = app.locator("[data-page-list-item]");
  await expect(items).toHaveCount(3);
  const before = await items.allInnerTexts();

  // Drag the last visible item onto the first item. dnd-kit's PointerSensor
  // needs ≥8 px of motion before activation, so nudge before targeting.
  const source = items.last();
  const target = items.first();
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  if (!sourceBox || !targetBox) throw new Error("page list items missing bounding boxes");

  await app.mouse.move(sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
  await app.mouse.down();
  await app.mouse.move(sourceBox.x + sourceBox.width / 2 + 16, sourceBox.y + sourceBox.height / 2, {
    steps: 4,
  });
  // Aim for the top half of the target so the drop slot resolves above it.
  await app.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 4, { steps: 10 });
  await app.mouse.up();

  const formerLastTitle = before[before.length - 1]!.trim().split("\n")[0]!;
  await expect(items.first()).toContainText(formerLastTitle);
});

appTest(
  "a page written outside the app shows once the doorbell rings, without a reload",
  { tag: ["@CLI-08"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
    await quickAdd(app, "made in the app");
    await bridgeCall(app, "create_page", {
      data: {
        completedAt: null,
        content: "",
        folderId: null,
        lastOpenedAt: null,
        parentId: null,
        priority: 0,
        scheduledEnd: null,
        scheduledStart: null,
        status: "not_started",
        subtitle: null,
        tags: [],
        title: "made outside",
      },
    });
    const list = app.locator("[data-page-list-item]");
    await expect(list.getByText("made in the app")).toBeVisible();
    await expect(list.getByText("made outside")).toHaveCount(0);

    // The app ignores the bell for 1.5 s after its own last write (`externalChange.ts`), so it
    // rings until the change lands; the change counter in the large-workspace rebuild ends that.
    await expect
      .poll(async () => {
        await ringDoorbell(app);
        return list.getByText("made outside").count();
      })
      .toBe(1);
  }
);

appTest(
  "an edit waiting to save on a page deleted outside the app is dropped without an error",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to delete outside the app");
    const errors: string[] = [];
    app.on("pageerror", (e) => errors.push(e.message));
    await quickAdd(app, "goes while saving");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "goes while saving" });
    const id = await row.getAttribute("data-page-id");
    await row.click();

    await app.getByLabel("Page title").click();
    await app.keyboard.type(" edited");
    await bridgeCall(app, "delete_page", { id });
    await app.getByRole("textbox", { name: "Page content" }).click();
    await app.waitForTimeout(WRITE_QUEUE_DEBOUNCE_MS * 2);

    await expect(app.getByText("Not found")).toHaveCount(0);
    expect(errors).toEqual([]);
  }
);

function paragraphDoc(text: string): string {
  return JSON.stringify({
    content: [{ content: [{ text, type: "text" }], type: "paragraph" }],
    type: "doc",
  });
}

async function writeBodyOutside(app: Page, id: string, text: string) {
  await bridgeCall(app, "update_page", {
    id,
    updates: { content: paragraphDoc(text) },
  });
}

/** The stored body's text, one line per paragraph. */
async function storedBody(app: Page, id: string): Promise<string> {
  const answer = await bridgeCall<{ page: { content: string } }>(app, "get_page_if_newer", {
    id,
    known: null,
  });
  const doc = JSON.parse(answer.page.content) as { content?: { content?: { text?: string }[] }[] };
  return (doc.content ?? [])
    .map((block) => (block.content ?? []).map((run) => run.text ?? "").join(""))
    .join("\n");
}

appTest(
  "a body written outside the app replaces the open page's once the doorbell rings",
  { tag: ["@CLI-17:2"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
    await quickAdd(app, "Agent notes");
    await quickAdd(app, "Elsewhere");
    const body = await openEditorForPage(app, "Agent notes");
    await app.keyboard.type("typed in the app");
    await flushWrites(app);
    const id = (await body.getAttribute("data-page-id")) ?? "";

    await writeBodyOutside(app, id, "written by an agent");
    await expect
      .poll(async () => {
        await ringDoorbell(app);
        return body.textContent();
      })
      .toContain("written by an agent");

    await app.locator("[data-page-list-item]").getByText("Elsewhere").click();
    await app.locator("[data-page-list-item]").getByText("Agent notes").click();
    await expect(body).toContainText("written by an agent");
    await flushWrites(app);
    expect(await storedBody(app, id)).toBe("written by an agent");
  }
);

appTest(
  "switching away from a page with nothing typed since its save leaves an outside change alone",
  { tag: ["@CLI-17:2"] },
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
    await quickAdd(app, "Agent notes");
    await quickAdd(app, "Elsewhere");
    const body = await openEditorForPage(app, "Agent notes");
    await app.keyboard.type("typed in the app");
    await flushWrites(app);
    const id = (await body.getAttribute("data-page-id")) ?? "";

    await writeBodyOutside(app, id, "written by an agent");
    await app.locator("[data-page-list-item]").getByText("Elsewhere").click();
    await flushWrites(app);

    expect(await storedBody(app, id)).toBe("written by an agent");
  }
);

appTest(
  "a body from a newer Pikos opens read-only and no write reaches it",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
    await quickAdd(app, "From the future");
    const row = app.locator("[data-page-list-item]").filter({ hasText: "From the future" });
    const id = (await row.getAttribute("data-page-id")) ?? "";
    await writeBodyOutside(app, id, "written by a newer Pikos");
    await bridgeCall(app, "bridge_mark_body_newer", { id });
    await app.reload();

    const body = await openEditorForPage(app, "From the future");
    await expect(app.getByRole("status").getByText(/edited in a newer version/)).toBeVisible();
    await expect(body).toHaveAttribute("contenteditable", "false");
    await app.keyboard.type("typed anyway");
    await flushWrites(app);
    expect(await storedBody(app, id)).toBe("written by a newer Pikos");

    await expect(writeBodyOutside(app, id, "from the CLI")).rejects.toThrow(/newer version/);
  }
);

appTest(
  "the list reads answer over the real writer with the adapter's argument names",
  async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "reads the real writer's commands");
    await quickAdd(app, "first today at 9am #work");
    await quickAdd(app, "second #work");
    const zone = "America/New_York";
    const inbox = { dates: null, scope: { kind: "inbox" }, sort: "manual", zone };

    const window = await bridgeCall<{ rows: { id: string }[]; next: unknown; total: number }>(
      app,
      "list_view",
      { after: null, key: inbox, limit: 1 }
    );
    expect(window.rows).toHaveLength(1);
    expect(window.total).toBe(2);
    const second = await bridgeCall<{ rows: { id: string }[] }>(app, "list_view", {
      after: window.next,
      key: inbox,
      limit: 1,
    });
    const ids = await bridgeCall<string[]>(app, "list_view_ids", {
      after: null,
      key: inbox,
      through: null,
    });
    expect(ids).toEqual([window.rows[0]!.id, second.rows[0]!.id]);

    const moved = await bridgeCall<{ renumbered: boolean }>(app, "move_pages", {
      ids: [ids[1]],
      place: { after: null, before: ids[0] },
    });
    expect(moved.renumbered).toBe(false);
    expect(
      await bridgeCall<string[]>(app, "list_view_ids", { after: null, key: inbox, through: null })
    ).toEqual([ids[1], ids[0]]);

    const today = await app.evaluate(() => {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    });
    const counts = await bridgeCall<{ inbox: number; today: number }>(app, "count_views", {
      today,
      zone,
    });
    expect(counts).toMatchObject({ inbox: 2, today: 1 });
    const pages = await bridgeCall<{ tags: string[] }[]>(app, "get_pages", { ids });
    expect(pages.map((p) => p.tags)).toEqual([["work"], ["work"]]);
    expect(await bridgeCall<{ name: string; pageCount: number }[]>(app, "list_tags")).toEqual([
      { name: "work", pageCount: 2 },
    ]);
    expect(pages).toHaveLength(2);
    expect(
      await bridgeCall<{ kind: string }>(app, "get_page_if_newer", { id: ids[0], known: null })
    ).toMatchObject({ kind: "newer" });
    expect(await bridgeCall<unknown[]>(app, "list_series_heads", { openOnly: true })).toEqual([]);
    expect(
      await bridgeCall<unknown[]>(app, "list_recent_pages", { exclude: null, limit: 10 })
    ).toBeInstanceOf(Array);
    expect(
      await bridgeCall<unknown[]>(app, "list_range", {
        end: "2100-01-01T00:00:00Z",
        openOnly: true,
        start: null,
        zone,
      })
    ).toHaveLength(1);
    expect(
      await bridgeCall<{ total: number }>(app, "list_completed_window", {
        after: null,
        limit: 10,
        scope: { kind: "inbox" },
        since: null,
      })
    ).toMatchObject({ total: 0 });
    const state = await bridgeCall<{ seq: number; ownChanges: number }>(app, "change_state");
    expect(state.seq).toBeGreaterThan(0);
  }
);

appTest.describe("with lists loaded a window at a time", () => {
  appTest.use({ tightCache: true });

  appTest(
    "search lists recently opened pages after a reload, from the database",
    { tag: ["@SRCH-02:3"] },
    async ({ app, storage }) => {
      appTest.skip(storage !== "bridge", "the mock's database doesn't outlive a reload");
      for (const title of ["first opened", "second opened", "never opened"])
        await quickAdd(app, title);
      const rows = app.locator("[data-page-list-item]");
      await rows.filter({ hasText: "first opened" }).click();
      await expect(app.getByLabel("Page title")).toHaveText("first opened");
      await rows.filter({ hasText: "second opened" }).click();
      await expect(app.getByLabel("Page title")).toHaveText("second opened");
      await flushWrites(app);
      // An empty folder on screen, so after the reload no list holds the pages.
      await createFolder(app, "Elsewhere");
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();

      await app.keyboard.press(mod("Mod+k"));
      const dialog = app.getByRole("dialog", { name: "Search pages" });
      await expect(dialog.getByText("first opened")).toBeVisible();
      await expect(dialog.getByText("never opened")).toHaveCount(0);
    }
  );

  appTest("the page open at launch opens again after a reload", async ({ app, storage }) => {
    appTest.skip(storage !== "bridge", "the mock's database doesn't outlive a reload");
    await quickAdd(app, "remember me");
    await app.locator("[data-page-list-item]").filter({ hasText: "remember me" }).click();
    const title = app.getByLabel("Page title");
    await expect(title).toHaveText("remember me");
    await app.reload();
    await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    await expect(title).toHaveText("remember me");
  });

  appTest(
    "the page open in the editor closes when it's trashed outside the app",
    { tag: ["@TRASH-01:5"] },
    async ({ app, storage }) => {
      appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
      await quickAdd(app, "trashed elsewhere");
      const row = app.locator("[data-page-list-item]").filter({ hasText: "trashed elsewhere" });
      await row.click();
      const title = app.getByLabel("Page title");
      await expect(title).toHaveText("trashed elsewhere");

      await bridgeCall(app, "soft_delete_page", { id: await row.getAttribute("data-page-id") });
      await expect
        .poll(async () => {
          await ringDoorbell(app);
          return title.count();
        })
        .toBe(0);
    }
  );

  appTest(
    "a page trashed outside the app isn't reopened at launch",
    { tag: ["@TRASH-01:5"] },
    async ({ app, storage }) => {
      appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
      await quickAdd(app, "open elsewhere");
      const row = app.locator("[data-page-list-item]").filter({ hasText: "open elsewhere" });
      await row.click();
      const title = app.getByLabel("Page title");
      await expect(title).toHaveText("open elsewhere");

      await bridgeCall(app, "soft_delete_page", { id: await row.getAttribute("data-page-id") });
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(title).toHaveCount(0);
    }
  );

  appTest(
    "a selected page trashed outside the app leaves the list and the selection when the bell rings",
    { tag: ["@LIST-09:12"] },
    async ({ app, storage }) => {
      appTest.skip(storage !== "bridge", "needs the bridge to write outside the app");
      for (const title of ["keep me", "trash me", "leave me"]) await quickAdd(app, title);
      const list = app.locator("[data-page-list-item]");
      const row = (title: string) => list.filter({ hasText: title });
      await row("keep me").click({
        modifiers: [isMacBrowser ? "Meta" : "Control"],
      });
      await row("trash me").click({
        modifiers: [isMacBrowser ? "Meta" : "Control"],
      });
      await expect(app.locator("[data-selected]")).toHaveCount(2);

      const window = await bridgeCall<{ rows: { id: string; title: string }[] }>(app, "list_view", {
        after: null,
        key: { scope: { kind: "inbox" }, sort: "manual", zone: "America/New_York" },
        limit: 10,
      });
      const trashed = window.rows.find((p) => p.title === "trash me");
      await bridgeCall(app, "soft_delete_page", { id: trashed?.id });

      await expect
        .poll(async () => {
          await ringDoorbell(app);
          return row("trash me").count();
        })
        .toBe(0);
      await expect(row("keep me")).toHaveAttribute("data-selected", "true");
      // A menu acting on one page offers Rename; the trashed id still selected would make it two.
      await row("keep me").click({ button: "right" });
      await expect(app.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    }
  );
});
