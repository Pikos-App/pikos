import {
  test as appTest,
  createFolder,
  expect,
  mod,
  openEditorForPage,
  quickAdd,
  WRITE_QUEUE_DEBOUNCE_MS,
} from "./fixtures";

appTest("bold formatting via Cmd+B", async ({ app }) => {
  await quickAdd(app, "bold test");
  const editor = await openEditorForPage(app, "bold test");

  await app.keyboard.type("normal ");
  await app.keyboard.press(mod("Mod+b"));
  await app.keyboard.type("bold text");
  await app.keyboard.press(mod("Mod+b"));

  await expect(editor.locator("strong")).toHaveText("bold text");
});

appTest("italic formatting via Cmd+I", async ({ app }) => {
  await quickAdd(app, "italic test");
  const editor = await openEditorForPage(app, "italic test");

  await app.keyboard.type("normal ");
  await app.keyboard.press(mod("Mod+i"));
  await app.keyboard.type("italic text");
  await app.keyboard.press(mod("Mod+i"));

  await expect(editor.locator("em")).toHaveText("italic text");
});

appTest("strikethrough formatting via Cmd+Shift+S", async ({ app }) => {
  await quickAdd(app, "strike test");
  const editor = await openEditorForPage(app, "strike test");

  await app.keyboard.press(mod("Mod+Shift+s"));
  await app.keyboard.type("struck");
  await app.keyboard.press(mod("Mod+Shift+s"));

  await expect(editor.locator("s")).toHaveText("struck");
});

appTest("inline code via Cmd+E", async ({ app }) => {
  await quickAdd(app, "code test");
  const editor = await openEditorForPage(app, "code test");

  await app.keyboard.press(mod("Mod+e"));
  await app.keyboard.type("const x = 1");
  await app.keyboard.press(mod("Mod+e"));

  await expect(editor.locator("code")).toHaveText("const x = 1");
});

appTest("slash command inserts heading", async ({ app }) => {
  await quickAdd(app, "slash heading test");
  const editor = await openEditorForPage(app, "slash heading test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();

  await app.keyboard.type("h1");
  await app.keyboard.press("Enter");

  await expect(app.locator(".slash-menu")).not.toBeVisible();

  await app.keyboard.type("My Heading");
  await expect(editor.locator("h1")).toHaveText("My Heading");
});

appTest("slash command inserts bullet list", async ({ app }) => {
  await quickAdd(app, "slash list test");
  const editor = await openEditorForPage(app, "slash list test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("bullet");
  await app.keyboard.press("Enter");

  await app.keyboard.type("First item");
  await app.keyboard.press("Enter");
  await app.keyboard.type("Second item");

  const items = editor.locator("ul:not([data-type]) li");
  await expect(items).toHaveCount(2);
});

appTest("slash command inserts task list", async ({ app }) => {
  await quickAdd(app, "slash task test");
  const editor = await openEditorForPage(app, "slash task test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("task");
  await app.keyboard.press("Enter");

  await app.keyboard.type("My task");

  const taskList = editor.locator("ul[data-type='taskList']");
  await expect(taskList).toBeVisible();
  await expect(taskList.locator("li")).toHaveCount(1);
});

appTest("slash command inserts code block", async ({ app }) => {
  await quickAdd(app, "slash code test");
  const editor = await openEditorForPage(app, "slash code test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("code");
  await app.keyboard.press("Enter");

  await app.keyboard.type("console.log('hello')");

  await expect(editor.locator("pre code")).toContainText("console.log");
});

appTest("slash command inserts blockquote", async ({ app }) => {
  await quickAdd(app, "slash quote test");
  const editor = await openEditorForPage(app, "slash quote test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("quote");
  await app.keyboard.press("Enter");

  await app.keyboard.type("Wise words");

  await expect(editor.locator("blockquote")).toContainText("Wise words");
});

appTest("slash command inserts horizontal rule", async ({ app }) => {
  await quickAdd(app, "slash hr test");
  const editor = await openEditorForPage(app, "slash hr test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("hr");
  await app.keyboard.press("Enter");

  await expect(editor.locator("hr")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  appTest(
    `the cursor beside a divider is the text cursor's colour in ${colorScheme}`,
    async ({ app }) => {
      // Set rather than emulated: on Linux, where CI runs, Pikos doesn't follow the system's theme.
      await app.evaluate((name) => localStorage.setItem("pikos-theme", name), colorScheme);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
      await expect(app.locator("html.dark")).toHaveCount(colorScheme === "dark" ? 1 : 0);
      await quickAdd(app, "divider cursor test");
      const editor = await openEditorForPage(app, "divider cursor test");

      await app.keyboard.type("/divider");
      await app.keyboard.press("Enter");
      await expect(editor.locator("hr")).toBeVisible();
      await app.keyboard.press("ArrowUp");
      await app.keyboard.press("ArrowLeft");

      const cursor = editor.locator(".ProseMirror-gapcursor");
      await expect(cursor).toHaveCSS("display", "block");

      const textCursorColour = await editor.evaluate(
        (element) => getComputedStyle(element).caretColor
      );
      const dividerCursorColour = await cursor.evaluate(
        (element) => getComputedStyle(element, "::after").borderTopColor
      );
      expect(dividerCursorColour).toBe(textCursorColour);
    }
  );
}

appTest("slash command inserts table", async ({ app }) => {
  await quickAdd(app, "slash table test");
  const editor = await openEditorForPage(app, "slash table test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("table");
  await app.keyboard.press("Enter");

  await expect(editor.locator("table")).toBeVisible();
  await expect(editor.locator("th")).toHaveCount(3);
  await expect(editor.locator("tr")).toHaveCount(3);
});

appTest("escape closes slash menu without inserting", async ({ app }) => {
  await quickAdd(app, "slash escape test");
  await openEditorForPage(app, "slash escape test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(app.locator(".slash-menu")).not.toBeVisible();
});

appTest("task checkbox toggles checked state", async ({ app }) => {
  await quickAdd(app, "checkbox test");
  const editor = await openEditorForPage(app, "checkbox test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("task");
  await app.keyboard.press("Enter");
  await app.keyboard.type("Toggle me");

  const checkbox = editor.locator("ul[data-type='taskList'] input[type='checkbox']");
  await expect(checkbox).not.toBeChecked();

  await checkbox.click();
  await expect(checkbox).toBeChecked();

  await checkbox.click();
  await expect(checkbox).not.toBeChecked();
});

// A body checkbox is one line of a note; the page's own status is whether the page is done. They read
// identically on screen, and nothing else pins them apart.

appTest(
  "ticking an inline task leaves the page's own status open",
  { tag: ["@EDIT-06"] },
  async ({ app }) => {
    await quickAdd(app, "inline status test");
    const editor = await openEditorForPage(app, "inline status test");

    await app.keyboard.type("/");
    await expect(app.locator(".slash-menu")).toBeVisible();
    await app.keyboard.type("task");
    await app.keyboard.press("Enter");
    await app.keyboard.type("Toggle me");

    const status = app.getByRole("button", { exact: true, name: "Complete" });
    await expect(status).toHaveText("Open");

    const checkbox = editor.locator("ul[data-type='taskList'] input[type='checkbox']");
    await checkbox.click();
    await expect(checkbox).toBeChecked();

    // A flipped page status renames the chip to "Reopen", so this resolves
    // to nothing rather than reading "Done".
    await expect(status).toHaveText("Open");
  }
);

appTest("formatted content persists across page switches @smoke", async ({ app }) => {
  await quickAdd(app, "persist-fmt-1");
  await quickAdd(app, "persist-fmt-2");

  const editor = await openEditorForPage(app, "persist-fmt-1");

  await app.keyboard.press(mod("Mod+b"));
  await app.keyboard.type("bold");
  await app.keyboard.press(mod("Mod+b"));
  await app.keyboard.type(" and ");
  await app.keyboard.press(mod("Mod+i"));
  await app.keyboard.type("italic");

  await app.locator("[data-page-list-item]").getByText("persist-fmt-2").click();
  await app.locator("[data-page-list-item]").getByText("persist-fmt-1").click();

  await expect(editor.locator("strong")).toHaveText("bold");
  await expect(editor.locator("em")).toHaveText("italic");
});

appTest(
  "a trip to the calendar and back keeps the editor and its place on the page",
  async ({ app }) => {
    await quickAdd(app, "kept under the calendar");
    const editor = await openEditorForPage(app, "kept under the calendar");
    for (let line = 0; line < 60; line++) {
      await app.keyboard.type(`line ${line}`);
      await app.keyboard.press("Enter");
    }
    const scroller = editor.locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')][1]");
    await scroller.evaluate((el) => {
      el.scrollTop = 400;
    });
    await editor.evaluate((el) => {
      Object.assign(el, { keptAcrossTheCalendar: true });
    });

    await app.keyboard.press(mod("Mod+Shift+c"));
    await expect(app.getByRole("region", { name: "Week calendar" })).toBeVisible();
    await app.keyboard.press(mod("Mod+Shift+c"));
    await expect(editor).toBeVisible();

    expect(await editor.evaluate((el) => "keptAcrossTheCalendar" in el)).toBe(true);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(400);
  }
);

appTest(
  "typing keeps a third of the pane clear below the line, and a click near the bottom leaves the page still",
  { tag: ["@EDIT-33:2"] },
  async ({ app }) => {
    await quickAdd(app, "a long page");
    const editor = await openEditorForPage(app, "a long page");
    for (let line = 0; line < 40; line++) {
      await app.keyboard.type(`line ${line}`);
      await app.keyboard.press("Enter");
    }
    await app.keyboard.type("the line being typed");
    const scroller = editor.locator("xpath=ancestor::div[contains(@class, 'overflow-y-auto')][1]");
    const afterFrames = () =>
      scroller.evaluate(
        (el) =>
          new Promise<number>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.scrollTop)));
          })
      );

    await appTest.step("EDIT-33 the typed line sits a third of the pane up", async () => {
      await afterFrames();
      const { caretBottom, pane } = await scroller.evaluate((el) => ({
        caretBottom: window.getSelection()!.getRangeAt(0).getClientRects()[0]!.bottom,
        pane: el.getBoundingClientRect().toJSON() as DOMRect,
      }));

      expect(pane.bottom - caretBottom).toBeGreaterThanOrEqual(pane.height / 3 - 1);
    });

    await appTest.step("EDIT-33 clicking a line by the bottom edge doesn't scroll", async () => {
      await scroller.evaluate((el) => {
        el.scrollTop = 0;
      });
      const lowest = await scroller.evaluate((el) => {
        const bottom = el.getBoundingClientRect().bottom;
        const fits = [...el.querySelectorAll(".ProseMirror p")].map(
          (p) => p.getBoundingClientRect().bottom <= bottom
        );
        return fits.lastIndexOf(true);
      });
      const scrollBefore = await afterFrames();

      await editor.locator("p").nth(lowest).click();

      expect(await afterFrames()).toBe(scrollBefore);
    });
  }
);

// Search drains pending writes through the same flush a quit and a window close run.
appTest("words typed a moment ago are written before a flush returns", async ({ app }) => {
  await quickAdd(app, "Field notes");
  await openEditorForPage(app, "Field notes");

  await app.keyboard.type("heron");
  await app.keyboard.press(mod("Mod+k"));
  const dialog = app.getByRole("dialog", { name: "Search pages" });
  await app.keyboard.type("heron");

  await expect(
    dialog.getByRole("button", { exact: true, name: "Field notes heron" })
  ).toBeVisible();
});

appTest("leaving the window writes what was typed", async ({ app, storage }) => {
  appTest.skip(storage !== "bridge", "reloads, and the mock keeps nothing across a reload");
  await quickAdd(app, "Field notes");
  const body = await openEditorForPage(app, "Field notes");

  await app.keyboard.type("heron at dusk");
  await app.evaluate(() => window.dispatchEvent(new Event("blur")));
  // Past the write queue's debounce but short of the editor's on top of it.
  await app.waitForTimeout(1.25 * WRITE_QUEUE_DEBOUNCE_MS);
  await app.reload();
  await app.locator("[data-page-list-item]").filter({ hasText: "Field notes" }).click();

  await expect(body).toHaveText("heron at dusk");
});

appTest("table toolbar appears when cursor is in table", async ({ app }) => {
  await quickAdd(app, "table toolbar test");
  await openEditorForPage(app, "table toolbar test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("table");
  await app.keyboard.press("Enter");

  await expect(app.locator(".table-toolbar")).toBeVisible();

  // Arrow the cursor out of the table; toolbar dismissal is not asserted here.
  await app.keyboard.press(mod("Mod+a"));
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("ArrowDown");
  await app.keyboard.press("ArrowDown");
});

appTest("table toolbar adds row below", { tag: ["@EDIT-09:3"] }, async ({ app }) => {
  await quickAdd(app, "table addrow test");
  const editor = await openEditorForPage(app, "table addrow test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("table");
  await app.keyboard.press("Enter");

  await expect(editor.locator("tr")).toHaveCount(3);

  await app.locator(".table-toolbar").getByRole("button", { name: "Add row below" }).click();

  await expect(editor.locator("tr")).toHaveCount(4);
});

appTest("table toolbar adds and removes column", { tag: ["@EDIT-09:3"] }, async ({ app }) => {
  await quickAdd(app, "table col test");
  const editor = await openEditorForPage(app, "table col test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("table");
  await app.keyboard.press("Enter");

  await expect(editor.locator("th")).toHaveCount(3);

  await app.locator(".table-toolbar").getByRole("button", { name: "Add column after" }).click();
  await expect(editor.locator("th")).toHaveCount(4);

  await app.locator(".table-toolbar").getByRole("button", { name: "Delete column" }).click();
  await expect(editor.locator("th")).toHaveCount(3);
});

appTest("table toolbar deletes table", { tag: ["@EDIT-09:3"] }, async ({ app }) => {
  await quickAdd(app, "table delete test");
  const editor = await openEditorForPage(app, "table delete test");

  await app.keyboard.type("/");
  await expect(app.locator(".slash-menu")).toBeVisible();
  await app.keyboard.type("table");
  await app.keyboard.press("Enter");

  await expect(editor.locator("table")).toBeVisible();

  await app.locator(".table-toolbar").getByRole("button", { name: "Delete table" }).click();

  await expect(editor.locator("table")).not.toBeVisible();
});

appTest("bubble toolbar inserts a link around the selection", async ({ app }) => {
  await quickAdd(app, "link insert test");
  const editor = await openEditorForPage(app, "link insert test");

  // Select the last word ("Pikos"): five Shift+ArrowLeft keys cover its 5 chars.
  await app.keyboard.type("Visit Pikos");
  for (let i = 0; i < 5; i++) await app.keyboard.press("Shift+ArrowLeft");

  // The Link button blurs the editor, preserving the selection in editor state, and surfaces the LinkPopover input.
  const bubble = app.locator(".bubble-toolbar");
  await expect(bubble).toBeVisible();
  await bubble.getByRole("button", { name: "Link" }).click();

  const urlInput = app.getByPlaceholder("Paste or type a URL…");
  await expect(urlInput).toBeFocused();
  const linkedWords = editor.locator(".linked-words");
  await expect(linkedWords).toHaveText("Pikos");
  await urlInput.fill("https://pikos.app");
  await app.keyboard.press("Enter");

  const link = editor.locator('a[href="https://pikos.app"]');
  await expect(link).toHaveText("Pikos");
  await expect(linkedWords).toHaveCount(0);
});

appTest(
  "the page toolbar holds Focus, the view control and More, and leaves the folder to its chip",
  { tag: ["@EDIT-32"] },
  async ({ app }) => {
    await createFolder(app, "Work");
    await quickAdd(app, "Deep work");
    await openEditorForPage(app, "Deep work");
    const more = app.getByRole("button", { name: "More" });

    await appTest.step("EDIT-32 the folder shows on its chip and not in the toolbar", async () => {
      const toolbar = app.getByRole("group", { name: "Show" }).locator("..");
      await expect(app.getByRole("button", { name: "Folder: Work" })).toBeVisible();
      await expect(toolbar).not.toContainText("Work");
    });

    await appTest.step("EDIT-32 More moves the open page to tomorrow", async () => {
      await more.click();
      await app.getByRole("menuitem", { name: "Tomorrow" }).click();
      await expect(app.getByText("“Deep work” moved to tomorrow")).toBeVisible();
    });

    await appTest.step("EDIT-32 More files the open page in a folder", async () => {
      await more.click();
      await app.getByRole("menuitem", { name: "Move to folder" }).click();
      // This submenu opens to the menu's left, and a pointer that jumps there from the trigger in
      // one move closes it before the click lands, so the pointer travels there as a person's does.
      const inbox = app.getByRole("menuitemradio", { name: "Inbox" });
      const box = (await inbox.boundingBox())!;
      await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
      await inbox.click();
      await expect(app.getByRole("button", { name: "Folder: Inbox" })).toBeVisible();
    });

    await appTest.step("EDIT-32 Focus shows the running time in its place", async () => {
      await app.getByRole("button", { name: "Start focus timer" }).click();
      await expect(app.getByTestId("focus-elapsed")).toHaveText("0:00");
      await app.getByRole("button", { name: "Stop focus timer" }).click();
      await expect(app.getByRole("button", { name: "Start focus timer" })).toHaveText("Focus");
    });
  }
);

// The session hides the left panels without writing the user's standing sidebar preference: quitting
// mid-run would otherwise leave them gone on the next launch.

appTest(
  "a focus session hides the left panels and gives them back",
  { tag: ["@EDIT-20:5"] },
  async ({ app }) => {
    await quickAdd(app, "Deep work");
    await openEditorForPage(app, "Deep work");
    const hiddenListRow = app.locator("[inert] [data-page-list-item]").getByText("Deep work");

    await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
    await expect(hiddenListRow).toHaveCount(0);

    await app.getByRole("button", { name: "Start focus timer" }).click();
    await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
    await expect(hiddenListRow).toHaveCount(1);

    await app.getByRole("button", { name: "Stop focus timer" }).click();
    await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
    await expect(hiddenListRow).toHaveCount(0);
  }
);

// Opening the sidebar mid-session is explicit, so the session stops driving it.

appTest(
  "reopening the sidebar mid-session survives the session ending",
  { tag: ["@EDIT-21"] },
  async ({ app }) => {
    await quickAdd(app, "Deep work");
    await openEditorForPage(app, "Deep work");

    await app.getByRole("button", { name: "Start focus timer" }).click();
    await app.getByRole("button", { name: "Show sidebar" }).click();
    await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();

    await app.getByRole("button", { name: "Stop focus timer" }).click();
    await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
  }
);

appTest("showing the calendar ends a focus session and brings back the panels", async ({ app }) => {
  await quickAdd(app, "Deep work");
  await openEditorForPage(app, "Deep work");

  await app.getByRole("button", { name: "Start focus timer" }).click();
  await app.getByRole("button", { name: "Show calendar" }).click();
  await expect(app.getByRole("status", { name: "Under 30 seconds, not recorded" })).toBeVisible();
  await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
  await expect(app.locator("[data-page-list-item]").getByText("Deep work")).toBeVisible();

  await app.getByRole("button", { name: "Show page" }).click();
  await expect(app.getByRole("button", { name: "Start focus timer" })).toBeVisible();
});

/** One second over the 30 s below which a session is discarded unrecorded. */
const PAST_THE_RECORDING_FLOOR_MS = 31_000;

appTest(
  "a relaunch mid-session brings back the panels as you had them, and records nothing",
  { tag: ["@EDIT-23"] },
  async ({ app, storage }) => {
    appTest.skip(
      storage !== "bridge",
      "EDIT-23 reloads, and the mock keeps nothing across a reload"
    );
    // The real writer can't run on a pinned clock, so passing the floor takes real time.
    appTest.slow();
    await quickAdd(app, "Deep work");
    await openEditorForPage(app, "Deep work");
    const relaunchMidSession = async (ranForMs: number) => {
      await app.getByRole("button", { name: "Start focus timer" }).click();
      await app.waitForTimeout(ranForMs);
      await app.reload();
      await expect(app.getByRole("main", { name: "Workspace" })).toBeVisible();
    };

    await appTest.step("EDIT-23 an open sidebar comes back open", async () => {
      await relaunchMidSession(PAST_THE_RECORDING_FLOOR_MS);
      await expect(app.getByRole("button", { name: "Hide sidebar" })).toBeVisible();
    });

    await appTest.step("EDIT-23 a collapsed sidebar stays collapsed", async () => {
      await app.keyboard.press(mod("Mod+\\"));
      await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
      await relaunchMidSession(0);
      await expect(app.getByRole("button", { name: "Show sidebar" })).toBeVisible();
    });

    await appTest.step("EDIT-23 neither session was recorded", async () => {
      await app.getByRole("button", { name: "Show sidebar" }).click();
      await app.getByRole("button", { exact: true, name: "Settings" }).click();
      const settings = app.getByRole("region", { name: "Settings" });
      await settings.getByRole("button", { exact: true, name: "Your data" }).click();
      await expect(settings.getByRole("group", { name: "Focus: not used" })).toBeVisible();
    });
  }
);

// Ending a session is otherwise invisible, so both outcomes toast. The strings are unit-pinned in
// useFocusTimer.dom.test.ts; this checks they reach the screen. A recorded session must outrun the 30s
// discard floor, so the length arm uses the raw `page` fixture: clock.install must land before the first
// app script reads Date.

appTest("stopping a focus session toasts how long it ran @mock-only", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-06-08T09:00:00") });
  await page.clock.resume();
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible();

  await quickAdd(page, "Deep work");
  await openEditorForPage(page, "Deep work");

  await page.getByRole("button", { name: "Start focus timer" }).click();
  await page.clock.setFixedTime(new Date("2026-06-08T09:25:00"));
  await page.getByRole("button", { name: "Stop focus timer" }).click();

  await expect(page.getByRole("status", { name: "Focused for 25 minutes" })).toBeVisible();
});

appTest(
  "a session under the floor toasts that nothing was recorded",
  { tag: ["@EDIT-20:5"] },
  async ({ app }) => {
    await quickAdd(app, "Quick glance");
    await openEditorForPage(app, "Quick glance");

    await app.getByRole("button", { name: "Start focus timer" }).click();
    await app.getByRole("button", { name: "Stop focus timer" }).click();

    await expect(app.getByRole("status", { name: "Under 30 seconds, not recorded" })).toBeVisible();
  }
);

appTest(
  "select all and typing on a long page still arriving replace the whole page @mock-only",
  async ({ page }) => {
    await page.goto("/?seedPages=2&bodyWords=200000&bodyShape=log");
    await expect(page.getByRole("main", { name: "Workspace" })).toBeVisible({ timeout: 60_000 });

    await page.getByLabel("Seeded page 1", { exact: true }).click();
    const body = page.getByRole("textbox", { name: "Page content" });
    await expect(body).toHaveAttribute("aria-busy", "true");

    await body.locator(":scope > p").first().click();
    await page.keyboard.press(mod("Mod+a"));
    await page.keyboard.type("only this");

    await expect(body).not.toHaveAttribute("aria-busy", "true");
    await expect(body).toHaveText("only this");
  }
);

// The editor's insert-link and the command palette both claim Cmd+Shift+K. The editor claims it only with a
// selection (what a link is made of), and the registry falls through otherwise.
appTest(
  "Cmd+Shift+K makes a link from a selection, opens the palette without one",
  async ({ app }) => {
    await quickAdd(app, "a page to write in");
    await app.locator("[data-page-list-item]").filter({ hasText: "a page to write in" }).click();

    const body = app.getByRole("textbox", { name: "Page content" });
    await body.click();
    await app.keyboard.type("link this phrase");

    // No selection: the editor stands down and the palette opens.
    await app.keyboard.press(mod("Mod+Shift+k"));
    const palette = app.getByRole("dialog", { name: "Search pages" });
    await expect(palette).toBeVisible();
    await app.keyboard.press("Escape");
    await expect(palette).not.toBeVisible();

    // With a selection the editor takes it and the palette stays shut.
    await body.click();
    await app.keyboard.press(mod("Mod+a"));
    await app.keyboard.press(mod("Mod+Shift+k"));
    await expect(palette).not.toBeVisible();
  }
);

appTest.describe("with lists loaded a window at a time", () => {
  appTest.use({ tightCache: true });

  appTest("typing in a page saves it without fetching the list again", async ({ app }) => {
    await quickAdd(app, "Meeting notes");
    await app.locator("[data-page-list-item]").filter({ hasText: "Meeting notes" }).click();
    const body = app.getByRole("textbox", { name: "Page content" });
    await body.click();
    await app.waitForTimeout(WRITE_QUEUE_DEBOUNCE_MS * 2);
    const fetches = () =>
      app.evaluate(
        () => (globalThis as { __PIKOS_LIST_FETCHES__?: number }).__PIKOS_LIST_FETCHES__ ?? 0
      );
    const before = await fetches();

    await app.keyboard.type("Agenda: budget, hiring, offsite.");
    await app.waitForTimeout(WRITE_QUEUE_DEBOUNCE_MS * 3);
    await app.keyboard.type(" Decisions to follow.");
    await app.waitForTimeout(WRITE_QUEUE_DEBOUNCE_MS * 3);

    expect(await fetches()).toBe(before);
  });
});

appTest.describe("with pages read ahead on hover", () => {
  appTest.use({ tightCache: true });

  appTest(
    "a page hovered before it's clicked opens from the read the hover started",
    async ({ app }) => {
      await quickAdd(app, "First page");
      await quickAdd(app, "Second page");
      const reads = () =>
        app.evaluate(
          () =>
            (globalThis as { __PIKOS_BODY_READS__?: { hits: number; misses: number } })
              .__PIKOS_BODY_READS__ ?? { hits: 0, misses: 0 }
        );
      const row = app.locator("[data-page-list-item]").filter({ hasText: "Second page" });
      const before = await reads();

      await row.hover();
      await app.waitForTimeout(300);
      await row.click();
      await expect(app.getByRole("textbox", { name: "Page content" })).toBeVisible();

      const after = await reads();
      expect(after.hits).toBeGreaterThan(before.hits);
      expect(after.misses).toBe(before.misses);
    }
  );
});

// WebKit visits every render layer on the page each frame, on screen or not, so one per list item
// made each keystroke on a long page pay for thousands of them (editor.css, Lists). A position
// other than static, a transform, or opacity below 1 is what gives a box a layer of its own.
appTest(
  "nothing in a list item or a struck run gets a render layer of its own",
  async ({ app }) => {
    await quickAdd(app, "list layers");
    const body = await openEditorForPage(app, "list layers");

    await app.keyboard.type("- a bullet");
    await app.keyboard.press("Enter");
    await app.keyboard.press("Enter");
    await app.keyboard.type("[ ] an open task");
    await app.keyboard.press("Enter");
    await app.keyboard.press("Enter");
    await app.keyboard.type("[x] a done task");
    await app.keyboard.press("Enter");
    await app.keyboard.press("Enter");
    await app.keyboard.type("some ~~struck~~ words");

    await expect(
      body.getByRole("checkbox", { name: "Task item checkbox for an open task" })
    ).toBeVisible();
    await expect(
      body.getByRole("checkbox", { name: "Task item checkbox for a done task" })
    ).toBeChecked();
    await expect(body.locator("s")).toHaveText("struck");

    const layers = await body.evaluate((editor) => {
      const found: string[] = [];
      const ownsLayer = (style: CSSStyleDeclaration) =>
        style.position !== "static" ||
        style.transform !== "none" ||
        style.translate !== "none" ||
        Number.parseFloat(style.opacity) < 1;
      const boxes = editor.querySelectorAll("li, li *, s");
      for (const element of boxes) {
        const style = getComputedStyle(element);
        if (style.display === "none") continue;
        const name = `${element.tagName.toLowerCase()} in "${element.closest("li, p")?.textContent}"`;
        if (ownsLayer(style)) found.push(name);
        for (const pseudo of ["::before", "::after"]) {
          const pseudoStyle = getComputedStyle(element, pseudo);
          if (
            pseudoStyle.content !== "none" &&
            pseudoStyle.content !== "normal" &&
            ownsLayer(pseudoStyle)
          ) {
            found.push(`${name}${pseudo}`);
          }
        }
      }
      return { checked: boxes.length, found };
    });
    expect(layers.checked).toBeGreaterThan(5);
    expect(layers.found).toEqual([]);

    // The tick is the checked box's own background, no longer a positioned pseudo-element.
    const doneBox = body.getByRole("checkbox", { name: "Task item checkbox for a done task" });
    expect(await doneBox.evaluate((box) => getComputedStyle(box).backgroundImage)).toContain("svg");
  }
);
