import { expect, type Page, test } from "@playwright/test";

import {
  clearMessages,
  docWithLink,
  docWithPageLink,
  docWithText,
  installFakeHost,
  messagesOfType,
  sendToEditor,
} from "./harness";

/** The debounce in main.ts, plus headroom for a loaded CI machine. */
const DEBOUNCE_SETTLE_MS = 600;

test.beforeEach(async ({ page }) => {
  await installFakeHost(page);
  await page.goto("/");
  // Wait on `ready`, not a selector, so tests never race startup.
  await expect.poll(async () => (await messagesOfType(page, "ready")).length).toBeGreaterThan(0);
});

test.describe("startup", () => {
  test("announces the protocol version it was built against", async ({ page }) => {
    const [ready] = await messagesOfType(page, "ready");
    expect(ready?.v).toBe(1);
    expect(ready?.payload["protocolVersion"]).toBe(1);
  });

  test("mounts an editable surface", async ({ page }) => {
    await expect(page.locator(".ProseMirror")).toBeVisible();
    await expect(page.locator(".ProseMirror")).toHaveAttribute("contenteditable", "true");
  });
});

test.describe("startup in dark mode", () => {
  test.use({ colorScheme: "dark" });

  test("draws dark before the host sends its theme", async ({ page }) => {
    const text = await page.evaluate(() => getComputedStyle(document.body).color);
    expect(text).toBe("rgb(240, 239, 237)");
  });

  test("paints no background, so the screen behind it shows", async ({ page }) => {
    const backgrounds = await page.evaluate(() =>
      [document.documentElement, document.body].map((el) => getComputedStyle(el).backgroundColor)
    );
    expect(backgrounds).toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
  });
});

test.describe("Increase Contrast", () => {
  const CHECKBOX = {
    dark: { more: "#a3a29d", standard: "#7a7975" },
    light: { more: "#7a7975", standard: "#d5d4d0" },
  } as const;

  for (const system of ["light", "dark"] as const) {
    for (const host of [null, "light", "dark"] as const) {
      test(`darkens checkboxes with the system ${system} and the app ${host ?? "not heard from"}`, async ({
        page,
      }) => {
        await page.evaluate((scheme) => {
          if (scheme) document.documentElement.dataset["scheme"] = scheme;
        }, host);
        const checkbox = () =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue("--pikos-check").trim()
          );
        const expected = CHECKBOX[host ?? system];

        await page.emulateMedia({ colorScheme: system, contrast: "no-preference" });
        expect(await checkbox()).toBe(expected.standard);

        await page.emulateMedia({ colorScheme: system, contrast: "more" });
        expect(await checkbox()).toBe(expected.more);
      });
    }
  }
});

/** The document's blocks from the top: a photo as "photo", anything else as its text. */
function linesOf(page: Page): Promise<string[]> {
  return page
    .locator(".ProseMirror")
    .evaluate((body) =>
      Array.from(body.children, (child) =>
        child.querySelector("img") ? "photo" : (child.textContent ?? "")
      )
    );
}

test.describe("an empty page", () => {
  const EMPTY_PAGE = JSON.stringify({ content: [{ type: "paragraph" }], type: "doc" });

  const placeholder = (page: Page) =>
    page.locator(".ProseMirror").evaluate((el) => getComputedStyle(el, "::before").content);

  test("says Start writing until the first character, and again once cleared", async ({ page }) => {
    await sendToEditor(page, "load", { doc: EMPTY_PAGE, pageId: "p1" });
    expect(await placeholder(page)).toContain("Start writing");

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("P");
    expect(await placeholder(page)).toBe("none");

    await page.keyboard.press("Backspace");
    expect(await placeholder(page)).toContain("Start writing");
  });

  test("keeps the placeholder out of what a screen reader reads as content", async ({ page }) => {
    await sendToEditor(page, "load", { doc: EMPTY_PAGE, pageId: "p1" });

    expect(await placeholder(page)).toBe('"Start writing" / ""');
    await expect(page.locator(".ProseMirror")).toHaveAttribute("aria-placeholder", "Start writing");
  });

  test("names the body for a screen reader, and leaves its language to the reader", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: EMPTY_PAGE, pageId: "p1" });
    await expect(page.getByRole("textbox", { name: "Page content" })).toBeVisible();

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("Leche");
    await expect(page.getByRole("textbox", { name: "Page content" })).toContainText("Leche");
    await expect(page.locator("html")).not.toHaveAttribute("lang");
  });

  test("shows no placeholder before the page has loaded", async ({ page }) => {
    expect(await placeholder(page)).toBe("none");
  });

  test("shows no placeholder on a page that can't be written", async ({ page }) => {
    await sendToEditor(page, "load", { doc: EMPTY_PAGE, pageId: "p1" });
    await sendToEditor(page, "setEditable", { editable: false });
    expect(await placeholder(page)).toBe("none");
  });

  test("shows no placeholder once the first line is a list", async ({ page }) => {
    await sendToEditor(page, "load", { doc: EMPTY_PAGE, pageId: "p1" });
    await sendToEditor(page, "toggleBlock", { headingLevel: 0, nodeType: "bulletList" });
    await expect(page.locator(".ProseMirror")).not.toHaveAttribute("aria-placeholder");
  });
});

test.describe("loading a document", () => {
  test("shows the document the host sends", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Hello from the host"), pageId: "p1" });
    await expect(page.locator(".ProseMirror")).toContainText("Hello from the host");
  });

  test("does not report the host's own load back as a change", async ({ page }) => {
    // Otherwise every page open looks like an edit, and with sync a write.
    await clearMessages(page);
    await sendToEditor(page, "load", { doc: docWithText("Untouched"), pageId: "p1" });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);
    expect(await messagesOfType(page, "docChanged")).toEqual([]);
  });

  test("does not report being locked or unlocked as a change", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Untouched"), pageId: "p1" });
    await clearMessages(page);
    await sendToEditor(page, "setEditable", { editable: false });
    await sendToEditor(page, "setEditable", { editable: true });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);
    expect(await messagesOfType(page, "docChanged")).toEqual([]);
  });

  test("recovers from a document that will not parse", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Previous page"), pageId: "p1" });
    await expect(page.locator(".ProseMirror")).toContainText("Previous page");

    // Stale content would leave the user editing one page believing it is another.
    await sendToEditor(page, "load", { doc: "{ not json", pageId: "p2" });
    await expect(page.locator(".ProseMirror")).not.toContainText("Previous page");
  });
});

test.describe("showing a newer body in place", () => {
  const twoLines = (first: string, second: string) =>
    JSON.stringify({
      content: [
        { content: [{ text: first, type: "text" }], type: "paragraph" },
        { content: [{ text: second, type: "text" }], type: "paragraph" },
      ],
      type: "doc",
    });

  async function caretAtEnd(page: Page): Promise<void> {
    await page.locator(".ProseMirror p").last().click();
    await page.keyboard.press("End");
  }

  test("keeps the caret in the line it was in when a line above changed", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("First line", "Second line"), pageId: "p1" });
    await caretAtEnd(page);
    await clearMessages(page);

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: twoLines("First line, changed on the Mac", "Second line"),
      pageId: "p1",
    });
    await page.keyboard.type("X");

    await expect(page.locator(".ProseMirror p").first()).toHaveText(
      "First line, changed on the Mac"
    );
    await expect(page.locator(".ProseMirror p").last()).toHaveText("Second lineX");
    const [answer] = await messagesOfType(page, "reloadResult");
    expect(answer?.payload).toEqual({ applied: true, pageId: "p1" });
  });

  test("keeps the caret in its line when a line was added above it", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("One", "Two"), pageId: "p1" });
    await caretAtEnd(page);

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: JSON.stringify({
        content: ["Added on the Mac", "One", "Two"].map((text) => ({
          content: [{ text, type: "text" }],
          type: "paragraph",
        })),
        type: "doc",
      }),
      pageId: "p1",
    });
    await page.keyboard.type("X");

    await expect(page.locator(".ProseMirror p")).toHaveText(["Added on the Mac", "One", "TwoX"]);
  });

  test("does not report the newer body back as a change", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("One", "Two"), pageId: "p1" });
    await clearMessages(page);

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: twoLines("One", "Two, again"),
      pageId: "p1",
    });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    await expect(page.locator(".ProseMirror")).toContainText("Two, again");
    expect(await messagesOfType(page, "docChanged")).toEqual([]);
  });

  test("refuses it while typing hasn't been sent to the host", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("One", "Two"), pageId: "p1" });
    await caretAtEnd(page);
    await clearMessages(page);

    await page.keyboard.type(" typed");
    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: twoLines("Changed", "Two"),
      pageId: "p1",
    });

    await expect(page.locator(".ProseMirror p")).toHaveText(["One", "Two typed"]);
    const [answer] = await messagesOfType(page, "reloadResult");
    expect(answer?.payload).toEqual({ applied: false, pageId: "p1" });
    await expect
      .poll(async () => (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"])
      .toContain("Two typed");
  });

  test("refuses one sent before the host saw the latest change", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("One", "Two"), pageId: "p1" });
    await caretAtEnd(page);
    await page.keyboard.type(" typed");
    await expect.poll(async () => (await messagesOfType(page, "docChanged")).length).toBe(1);

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: twoLines("Stale", "Two"),
      pageId: "p1",
    });
    await expect(page.locator(".ProseMirror p")).toHaveText(["One", "Two typed"]);

    await sendToEditor(page, "reload", {
      changesSeen: 1,
      doc: twoLines("Merged", "Two typed"),
      pageId: "p1",
    });
    await expect(page.locator(".ProseMirror p")).toHaveText(["Merged", "Two typed"]);
    const answers = await messagesOfType(page, "reloadResult");
    expect(answers.map((a) => a.payload["applied"])).toEqual([false, true]);
  });

  test("refuses a body for a page that isn't open", async ({ page }) => {
    await sendToEditor(page, "load", { doc: twoLines("One", "Two"), pageId: "p1" });

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: twoLines("Other", "Page"),
      pageId: "p2",
    });

    await expect(page.locator(".ProseMirror p")).toHaveText(["One", "Two"]);
    const [answer] = await messagesOfType(page, "reloadResult");
    expect(answer?.payload).toEqual({ applied: false, pageId: "p2" });
  });
});

test.describe("reporting changes", () => {
  test("sends the document and its page id", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "page-42" });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("Buy milk");

    await expect
      .poll(async () => (await messagesOfType(page, "docChanged")).length)
      .toBeGreaterThan(0);
    const [change] = await messagesOfType(page, "docChanged");
    expect(change?.payload["pageId"]).toBe("page-42");
    expect(change?.payload["doc"]).toContain("Buy milk");
    expect(JSON.parse(change?.payload["doc"] as string)).toMatchObject({ type: "doc" });
  });

  test("coalesces a burst of typing into one message", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("abcdefghij", { delay: 10 });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const changes = await messagesOfType(page, "docChanged");
    expect(changes.length).toBeGreaterThan(0);
    expect(changes.length).toBeLessThan(4);
    expect(changes.at(-1)?.payload["doc"]).toContain("abcdefghij");
  });

  test("flushes pending changes when the page is hidden", async ({ page }) => {
    // iOS can suspend the process after backgrounding, losing a pending debounce.
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("unsaved");
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect
      .poll(async () => (await messagesOfType(page, "docChanged")).length)
      .toBeGreaterThan(0);
    expect((await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"]).toContain("unsaved");
  });

  test("a flush sends typing still inside the debounce before it returns", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("Pack the charger");
    await sendToEditor(page, "flush", {});

    const changes = await messagesOfType(page, "docChanged");
    expect(changes.at(-1)?.payload["doc"]).toContain("Pack the charger");
  });

  test("reports the selection when it moves", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Some text here"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    // Move the caret: ProseMirror fires a selection update only on a change, and after a load
    // the caret already sits at the end.
    await page.keyboard.press("Home");

    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).length)
      .toBeGreaterThan(0);
    const latest = (await messagesOfType(page, "selectionChanged")).at(-1);
    expect(latest?.payload["nodeType"]).toBe("paragraph");
    expect(latest?.payload["isEmpty"]).toBe(true);
    expect(Array.isArray(latest?.payload["marks"])).toBe(true);
  });

  test("reports the selection on focus, even when the caret has not moved", async ({ page }) => {
    // Tapping where the caret already sits moves nothing, so the toolbar would keep the
    // previous page's state.
    await sendToEditor(page, "load", { doc: docWithText("Some text"), pageId: "p1" });
    await sendToEditor(page, "blur", {});
    await clearMessages(page);

    await sendToEditor(page, "focus", {});

    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).length)
      .toBeGreaterThan(0);
  });

  test("reports active marks so the toolbar can show them", async ({ page }) => {
    await sendToEditor(page, "load", {
      doc: JSON.stringify({
        content: [
          {
            content: [{ marks: [{ type: "bold" }], text: "bold text", type: "text" }],
            type: "paragraph",
          },
        ],
        type: "doc",
      }),
      pageId: "p1",
    });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowRight");

    await expect
      .poll(async () => {
        const latest = (await messagesOfType(page, "selectionChanged")).at(-1);
        return (latest?.payload["marks"] as string[] | undefined) ?? [];
      })
      .toContain("bold");
  });
});

test.describe("links", () => {
  // The schema sets `openOnClick: false`, so the editor reports the tap and the host acts: a
  // webview that followed the href would replace the editor with a web page.
  test("reports a tapped link to the host", async ({ page }) => {
    await sendToEditor(page, "load", {
      doc: docWithLink("the docs", "https://example.com/a b"),
      pageId: "p1",
    });
    await clearMessages(page);

    await page.locator(".ProseMirror a").click();

    await expect.poll(async () => (await messagesOfType(page, "linkTapped")).length).toBe(1);
    const [tapped] = await messagesOfType(page, "linkTapped");
    // Verbatim: the host escapes, and escaping twice breaks a URL with a space.
    expect(tapped?.payload["url"]).toBe("https://example.com/a b");
  });

  test("reports a tapped page link as that page's address", async ({ page }) => {
    const pageId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
    await sendToEditor(page, "load", { doc: docWithPageLink("Trip notes", pageId), pageId: "p1" });
    await clearMessages(page);

    await page.getByText("Trip notes").click();

    await expect.poll(async () => (await messagesOfType(page, "linkTapped")).length).toBe(1);
    const [tapped] = await messagesOfType(page, "linkTapped");
    expect(tapped?.payload["url"]).toBe(`pikos://page/${pageId}`);
  });

  test("a tap on ordinary text reports nothing", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("no links here"), pageId: "p1" });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();

    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).length)
      .toBeGreaterThan(0);
    expect(await messagesOfType(page, "linkTapped")).toHaveLength(0);
  });

  test("tapping a link still moves the caret into it", async ({ page }) => {
    // Refusing the navigation must not stop the user editing the link text.
    await sendToEditor(page, "load", {
      doc: docWithLink("the docs", "https://example.com"),
      pageId: "p1",
    });
    await clearMessages(page);

    await page.locator(".ProseMirror a").click();

    await expect
      .poll(async () => {
        const latest = (await messagesOfType(page, "selectionChanged")).at(-1);
        return (latest?.payload["marks"] as string[] | undefined) ?? [];
      })
      .toContain("link");
  });
});

test.describe("photos", () => {
  test("reports a tapped photo and its place in the document, and leaves the caret alone", async ({
    page,
  }) => {
    await page.route("https://photos.test/harbour.svg", (route) =>
      route.fulfill({
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"/>',
        contentType: "image/svg+xml",
      })
    );
    const above = Array.from({ length: 60 }, () => ({
      content: [{ text: "Day", type: "text" }],
      type: "paragraph",
    }));
    const photoNode = {
      attrs: { alt: "Harbour", src: "https://photos.test/harbour.svg" },
      type: "image",
    };
    await sendToEditor(page, "load", {
      doc: JSON.stringify({ content: [...above, photoNode, above[0]], type: "doc" }),
      pageId: "p1",
    });
    const photo = page.getByRole("button", { name: "Open photo, Harbour" });
    await expect.poll(async () => (await photo.boundingBox())?.height).toBeGreaterThan(50);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await clearMessages(page);

    await photo.click();

    await expect.poll(async () => (await messagesOfType(page, "imageTapped")).length).toBe(1);
    const [tapped] = await messagesOfType(page, "imageTapped");
    const scrollY = await page.evaluate(() => window.scrollY);
    const box = (await photo.boundingBox())!;
    expect(scrollY).toBeGreaterThan(0);
    expect(tapped?.payload).toMatchObject({
      label: "Harbour",
      url: "https://photos.test/harbour.svg",
    });
    expect(tapped?.payload["y"]).toBeCloseTo(box.y + scrollY, 0);
    expect(tapped?.payload["width"]).toBeCloseTo(box.width, 0);
    expect(await messagesOfType(page, "focusChanged")).toHaveLength(0);
  });

  test("a photo that can't be drawn says so in words, and opens nothing", async ({ page }) => {
    await page.route("https://photos.test/gone.png", (route) => route.abort());
    await sendToEditor(page, "load", {
      doc: JSON.stringify({
        content: [
          { attrs: { alt: "Gone", src: "https://photos.test/gone.png" }, type: "image" },
          { type: "paragraph" },
        ],
        type: "doc",
      }),
      pageId: "p1",
    });

    const note = page.getByRole("img", { name: "Gone. This photo couldn’t be loaded." });
    await expect(note).toHaveText("This photo couldn’t be loaded.");
    await note.click();

    expect(await messagesOfType(page, "imageTapped")).toHaveLength(0);
  });
});

test.describe("setting a link", () => {
  test("links the selected text, adding https:// to a bare address", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("the docs"), pageId: "p1" });
    await page.locator(".ProseMirror p").first().click({ clickCount: 3 });

    await sendToEditor(page, "setLink", { href: "example.com" });

    await expect(page.locator(".ProseMirror a")).toHaveAttribute("href", "https://example.com");
    await expect(page.locator(".ProseMirror a")).toHaveText("the docs");
  });

  test("with nothing selected, inserts the address as its own link and types on unlinked", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docWithText("See "), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");

    await sendToEditor(page, "setLink", { href: "https://example.com/<b>" });
    await page.keyboard.type(" next");

    await expect(page.locator(".ProseMirror a")).toHaveText("https://example.com/<b>");
    await expect(page.locator(".ProseMirror b")).toHaveCount(0);
    await expect(page.locator(".ProseMirror p")).toHaveText("See https://example.com/<b> next");
  });

  test("changes and then removes the whole link under the caret", async ({ page }) => {
    await sendToEditor(page, "load", {
      doc: docWithLink("the docs", "https://old.example"),
      pageId: "p1",
    });
    await page.locator(".ProseMirror a").click();
    await expect
      .poll(
        async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["linkHref"]
      )
      .toBe("https://old.example");

    await sendToEditor(page, "setLink", { href: "https://new.example" });
    await expect(page.locator(".ProseMirror a")).toHaveAttribute("href", "https://new.example");
    await expect(page.locator(".ProseMirror a")).toHaveText("the docs");

    await sendToEditor(page, "setLink", { href: "" });
    await expect(page.locator(".ProseMirror a")).toHaveCount(0);
    await expect(page.locator(".ProseMirror p")).toHaveText("the docs");
  });
});

test.describe("linking to another page", () => {
  const typed = async (page: Page) =>
    (await messagesOfType(page, "pageLinkTyped")).at(-1)?.payload ?? null;

  async function writeIn(page: Page, text: string): Promise<void> {
    await sendToEditor(page, "load", { doc: docWithText(text), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");
  }

  test("typing [[ asks for pages, and the one chosen takes its place", async ({ page }) => {
    await writeIn(page, "Notes for");

    await page.keyboard.type(" [[Trip pl");
    await expect
      .poll(() => typed(page))
      .toEqual({ isBegun: false, isTyping: true, query: "Trip pl" });

    await sendToEditor(page, "insertPageLink", { pageId: "p2", title: "Trip plan" });
    await page.keyboard.type("today");

    await expect(page.locator("[data-page-link]")).toHaveAttribute("data-page-id", "p2");
    await expect(page.locator(".ProseMirror p")).toHaveText("Notes for Trip plan today");
    expect(await typed(page)).toEqual({ isBegun: false, isTyping: false, query: "" });
  });

  test("[[ in code is only text", async ({ page }) => {
    await writeIn(page, "Code");
    await sendToEditor(page, "toggleBlock", { headingLevel: 0, nodeType: "codeBlock" });

    await page.keyboard.type(" a[[1");

    await expect(page.locator(".ProseMirror pre")).toHaveText("Code a[[1");
    expect(await typed(page)).toBeNull();
  });

  test("closing leaves a typed [[ as text, and the next one asks again", async ({ page }) => {
    await writeIn(page, "See");
    await page.keyboard.type(" [[a");

    await sendToEditor(page, "closePageLink", {});
    await page.keyboard.type("b");
    expect(await typed(page)).toEqual({ isBegun: false, isTyping: false, query: "" });
    await expect(page.locator(".ProseMirror p")).toHaveText("See [[ab");

    await page.keyboard.type(" [[c");
    await expect.poll(() => typed(page)).toEqual({ isBegun: false, isTyping: true, query: "c" });
  });

  test("a link begun from the bar looks for the selected words, and closing selects them again", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docWithText("Trip"), pageId: "p1" });
    await page.locator(".ProseMirror p").first().click({ clickCount: 3 });

    await sendToEditor(page, "beginPageLink", {});
    await expect.poll(() => typed(page)).toEqual({ isBegun: true, isTyping: true, query: "Trip" });

    await sendToEditor(page, "closePageLink", {});
    await expect(page.locator(".ProseMirror p")).toHaveText("Trip");
    expect(await typed(page)).toEqual({ isBegun: false, isTyping: false, query: "" });

    await sendToEditor(page, "setLink", { href: "example.com" });
    await expect(page.locator(".ProseMirror a")).toHaveText("Trip");
  });

  test("a page chosen after the caret has left the link changes nothing", async ({ page }) => {
    await writeIn(page, "See");
    await page.keyboard.type(" [[a");
    for (let i = 0; i < "[[a".length; i += 1) await page.keyboard.press("ArrowLeft");
    await expect.poll(() => typed(page)).toEqual({ isBegun: false, isTyping: false, query: "" });

    await sendToEditor(page, "insertPageLink", { pageId: "p2", title: "Trip plan" });

    await expect(page.locator(".ProseMirror p")).toHaveText("See [[a");
  });
});

test.describe("headings and counts", () => {
  test("reports the heading level under the caret", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("a heading"), pageId: "p1" });
    await page.locator(".ProseMirror").click();

    await sendToEditor(page, "toggleBlock", { headingLevel: 2, nodeType: "heading" });

    await expect
      .poll(
        async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["headingLevel"]
      )
      .toBe(2);
  });

  test("counts words on load and as they are typed, as the desktop counts them", async ({
    page,
  }) => {
    const doc = JSON.stringify({
      content: [
        {
          content: [
            { text: "one ", type: "text" },
            { marks: [{ type: "bold" }], text: "tw", type: "text" },
            { text: "o three", type: "text" },
          ],
          type: "paragraph",
        },
        { content: [{ text: "  four  ", type: "text" }], type: "paragraph" },
      ],
      type: "doc",
    });
    await clearMessages(page);

    await sendToEditor(page, "load", { doc, pageId: "p1" });
    expect((await messagesOfType(page, "wordCount")).at(-1)?.payload["words"]).toBe(4);

    await page.locator(".ProseMirror p").last().click();
    await page.keyboard.press("End");
    await page.keyboard.type(" five");
    await expect
      .poll(async () => (await messagesOfType(page, "wordCount")).at(-1)?.payload["words"])
      .toBe(5);
  });
});

test.describe("focus", () => {
  test("the host hears when the document takes the caret and when it lets go", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("hello"), pageId: "p1" });
    const focusReports = async () =>
      (await messagesOfType(page, "focusChanged")).map((m) => m.payload["focused"]);

    await page.locator(".ProseMirror").click();
    await page.keyboard.type("x");
    await expect.poll(focusReports).toEqual([true]);

    await sendToEditor(page, "blur", {});
    await expect.poll(focusReports).toEqual([true, false]);
  });
});

test.describe("document fidelity", () => {
  // A document must round-trip desktop and iOS with zero diff; the editor half is testable here.
  const documents: [name: string, doc: unknown][] = [
    [
      "headings and paragraphs",
      {
        content: [
          {
            attrs: { indent: 0, level: 1 },
            content: [{ text: "Title", type: "text" }],
            type: "heading",
          },
          { attrs: { indent: 0 }, content: [{ text: "Body", type: "text" }], type: "paragraph" },
        ],
        type: "doc",
      },
    ],
    [
      "task list",
      {
        content: [
          {
            content: [
              {
                attrs: { checked: true },
                content: [
                  {
                    attrs: { indent: 0 },
                    content: [{ text: "done", type: "text" }],
                    type: "paragraph",
                  },
                ],
                type: "taskItem",
              },
            ],
            type: "taskList",
          },
          // Tiptap appends a trailing paragraph after a final task list; both platforms do, so
          // the fixture keeps it.
          { attrs: { indent: 0 }, type: "paragraph" },
        ],
        type: "doc",
      },
    ],
    [
      "marks",
      {
        content: [
          {
            attrs: { indent: 0 },
            content: [
              { text: "plain ", type: "text" },
              { marks: [{ type: "bold" }], text: "bold", type: "text" },
              { marks: [{ type: "italic" }], text: " italic", type: "text" },
            ],
            type: "paragraph",
          },
        ],
        type: "doc",
      },
    ],
    [
      "image with a durable asset path",
      {
        content: [
          {
            attrs: {
              alt: null,
              "data-asset-path": "assets/photo.png",
              height: null,
              src: null,
              title: null,
              width: null,
            },
            type: "image",
          },
          { attrs: { indent: 0 }, type: "paragraph" },
        ],
        type: "doc",
      },
    ],
  ];

  for (const [name, doc] of documents) {
    test(`${name} survives a load and save unchanged`, async ({ page }) => {
      await sendToEditor(page, "load", { doc: JSON.stringify(doc), pageId: "p1" });
      await clearMessages(page);

      await page.locator(".ProseMirror").click();
      await page.keyboard.type("x");
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

      const changes = await messagesOfType(page, "docChanged");
      expect(changes.length).toBeGreaterThan(0);
      expect(JSON.parse(changes.at(-1)!.payload["doc"] as string)).toEqual(doc);
    });
  }

  test("never writes a platform-specific URL into the document", async ({ page }) => {
    // A resolved pikos-asset:// URL in the stored document would only resolve on the device that wrote it.
    await sendToEditor(page, "load", {
      doc: JSON.stringify({
        content: [
          { attrs: { "data-asset-path": "assets/photo.png" }, type: "image" },
          // A paragraph to type into: with an image as the only node it is selected, and typing replaces it.
          { attrs: { indent: 0 }, type: "paragraph" },
        ],
        type: "doc",
      }),
      pageId: "p1",
    });
    await clearMessages(page);

    await page.locator(".ProseMirror").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("x");
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const latest = (await messagesOfType(page, "docChanged")).at(-1);
    expect(latest?.payload["doc"]).not.toContain("pikos-asset://");
    expect(latest?.payload["doc"]).toContain("assets/photo.png");
  });
});

test.describe("host commands", () => {
  test("applies the host's theme", async ({ page }) => {
    await sendToEditor(page, "setTheme", { accent: "#00ff00", scheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");
    const accent = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--pikos-accent").trim()
    );
    expect(accent).toBe("#00ff00");
  });

  test("the body, headings and a checkbox grow with the host's text size", async ({ page }) => {
    const text = (value: string) => [{ text: value, type: "text" }];
    const heading = (level: number) => ({
      attrs: { level },
      content: text(`Heading ${level}`),
      type: "heading",
    });
    await sendToEditor(page, "load", {
      doc: JSON.stringify({
        content: [
          { content: text("Body"), type: "paragraph" },
          heading(1),
          heading(2),
          heading(3),
          {
            content: [
              {
                attrs: { checked: false },
                content: [{ content: text("Task"), type: "paragraph" }],
                type: "taskItem",
              },
            ],
            type: "taskList",
          },
        ],
        type: "doc",
      }),
      pageId: "p1",
    });

    const sizes = () =>
      page.evaluate(() => {
        const fontSize = (selector: string) =>
          parseFloat(
            getComputedStyle(document.querySelector(`.ProseMirror ${selector}`)!).fontSize
          );
        return {
          body: fontSize("> p"),
          checkbox: document.querySelector("input[type=checkbox]")!.getBoundingClientRect().width,
          h1: fontSize("h1"),
          h2: fontSize("h2"),
          h3: fontSize("h3"),
        };
      });
    expect(await sizes()).toEqual({ body: 16, checkbox: 16, h1: 28, h2: 20, h3: 17 });

    await sendToEditor(page, "setTextSize", { bodyPx: 51 });
    expect(await sizes()).toEqual({ body: 51, checkbox: 51, h1: 63, h2: 55, h3: 52 });
  });

  test("the cursor beside a block with no text stops blinking when the host asks", async ({
    page,
  }) => {
    await sendToEditor(page, "load", {
      doc: JSON.stringify({ content: [{ type: "horizontalRule" }], type: "doc" }),
      pageId: "p1",
    });
    await page.locator(".ProseMirror").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".ProseMirror-gapcursor")).toHaveCSS("display", "block");

    const blink = () =>
      page
        .locator(".ProseMirror-gapcursor")
        .evaluate((cursor) => getComputedStyle(cursor, "::after").animationName);
    expect(await blink()).toBe("ProseMirror-cursor-blink");

    await sendToEditor(page, "setCursorBlinks", { blinks: false });
    expect(await blink()).toBe("none");

    await sendToEditor(page, "setCursorBlinks", { blinks: true });
    expect(await blink()).toBe("ProseMirror-cursor-blink");
  });

  for (const { accent, scheme } of [
    { accent: "rgb(17, 122, 96)", scheme: "light" },
    { accent: "rgb(45, 212, 168)", scheme: "dark" },
  ] as const) {
    test(`the cursor beside a block with no text is the text cursor's colour in ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await sendToEditor(page, "load", {
        doc: JSON.stringify({ content: [{ type: "horizontalRule" }], type: "doc" }),
        pageId: "p1",
      });
      await page.locator(".ProseMirror").focus();
      await page.keyboard.press("ArrowLeft");

      const cursor = page.locator(".ProseMirror-gapcursor");
      await expect(cursor).toHaveCSS("display", "block");
      await expect(page.locator(".ProseMirror")).toHaveCSS("caret-color", accent);
      expect(
        await cursor.evaluate((element) => getComputedStyle(element, "::after").borderTopColor)
      ).toBe(accent);
    });
  }

  test("inserts an image by its asset path", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Before"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await sendToEditor(page, "insertImage", { assetPath: "assets/inserted.png" });

    await expect(page.locator(".ProseMirror img")).toHaveCount(1);
    await expect(page.locator(".ProseMirror img")).toHaveAttribute(
      "src",
      /pikos-asset:\/\/asset\/inserted\.png/
    );
  });

  test("toggles a mark over a selected range", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("make me bold"), pageId: "p1" });
    // Triple-click rather than a select-all shortcut, which may not reach the webview.
    await page.locator(".ProseMirror p").first().click({ clickCount: 3 });
    await clearMessages(page);

    await sendToEditor(page, "toggleMark", { mark: "bold" });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
    expect(doc).toContain('"type":"bold"');
  });

  test("a mark toggled with no selection applies to what is typed next", async ({ page }) => {
    // Tap bold, then type, as the toolbar is used: with a collapsed caret the mark stays
    // pending until a character arrives.
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    await sendToEditor(page, "toggleMark", { mark: "italic" });
    await page.keyboard.type("emphasised");
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
    expect(doc).toContain('"type":"italic"');
    expect(doc).toContain("emphasised");
  });

  test("the toolbar hears a mark toggled at the caret before anything is typed", async ({
    page,
  }) => {
    // Unheard, the bold button stays unlit, and the second tap meant to make sure turns it off.
    await sendToEditor(page, "load", { doc: docWithText("plain"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("End");
    await clearMessages(page);

    await sendToEditor(page, "toggleMark", { mark: "bold" });
    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["marks"])
      .toEqual(["bold"]);

    await sendToEditor(page, "toggleMark", { mark: "bold" });
    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["marks"])
      .toEqual([]);
  });

  test("the toolbar hears a mark toggled over a selected range", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("make me bold"), pageId: "p1" });
    await page.locator(".ProseMirror p").first().click({ clickCount: 3 });
    await clearMessages(page);

    await sendToEditor(page, "toggleMark", { mark: "bold" });

    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["marks"])
      .toEqual(["bold"]);
  });

  test("toggles a block type", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("make me a heading"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    await sendToEditor(page, "toggleBlock", { headingLevel: 2, nodeType: "heading" });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
    expect(doc).toContain('"type":"heading"');
    expect(doc).toContain('"level":2');
  });

  test("clamps a heading level the schema does not declare", async ({ page }) => {
    // The schema declares levels 1-3; others are dropped on the next parse.
    await sendToEditor(page, "load", { doc: docWithText("heading"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    await sendToEditor(page, "toggleBlock", { headingLevel: 9, nodeType: "heading" });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
    expect(doc).toContain('"level":3');
  });

  test("ignores a mark it does not know", async ({ page }) => {
    // Unknown names are refused rather than forwarded to the editor's chain.
    await sendToEditor(page, "load", { doc: docWithText("unchanged"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    await sendToEditor(page, "toggleMark", { mark: "destroyEverything" });
    await page.waitForTimeout(300);

    expect(await messagesOfType(page, "docChanged")).toEqual([]);
    await expect(page.locator(".ProseMirror")).toContainText("unchanged");
  });

  test("toggling a list keeps the text", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("a list item"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await clearMessages(page);

    await sendToEditor(page, "toggleBlock", { headingLevel: 0, nodeType: "taskList" });
    await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
    expect(doc).toContain('"type":"taskList"');
    expect(doc).toContain("a list item");
  });

  test("focus and blur move the caret in and out", async ({ page }) => {
    await sendToEditor(page, "focus", {});
    await expect
      .poll(async () =>
        page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false)
      )
      .toBe(true);

    await sendToEditor(page, "blur", {});
    await expect
      .poll(async () =>
        page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false)
      )
      .toBe(false);
  });
});

test.describe("coming back after the editor ended", () => {
  const lines = (count: number) =>
    JSON.stringify({
      content: Array.from({ length: count }, (_, i) => ({
        content: [{ text: `Line ${i}`, type: "text" }],
        type: "paragraph",
      })),
      type: "doc",
    });

  test("the caret goes back to the position last reported, and typing carries on there", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docWithText("Pack the tent"), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("Home");
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
    const caret = 5;
    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["caret"])
      .toBe(caret);

    await page.reload();
    await expect.poll(async () => (await messagesOfType(page, "ready")).length).toBe(1);
    await sendToEditor(page, "load", { doc: docWithText("Pack the tent"), pageId: "p1" });
    await sendToEditor(page, "restorePlace", { caret, focused: true, scrollY: 0 });
    await page.keyboard.type("ed");

    await expect(page.locator(".ProseMirror")).toHaveText("Packed the tent");
  });

  test("a caret past the end of an older body goes to the end of its text", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Pack"), pageId: "p1" });
    await sendToEditor(page, "restorePlace", { caret: 900, focused: true, scrollY: 0 });
    await page.keyboard.type("ed");

    await expect(page.locator(".ProseMirror")).toHaveText("Packed");
  });

  test("a page being read scrolls back without taking the keyboard", async ({ page }) => {
    await sendToEditor(page, "load", { doc: lines(200), pageId: "p1" });
    await sendToEditor(page, "restorePlace", { caret: 1, focused: false, scrollY: 700 });

    expect(await page.evaluate(() => window.scrollY)).toBe(700);
    await expect(page.locator(".ProseMirror")).not.toBeFocused();
  });
});

test.describe("lists", () => {
  const listItem = (text: string) => ({
    content: [{ attrs: { indent: 0 }, content: [{ text, type: "text" }], type: "paragraph" }],
    type: "listItem",
  });
  const taskItem = (text: string, checked: boolean) => ({
    ...listItem(text),
    attrs: { checked },
    type: "taskItem",
  });
  const lists = JSON.stringify({
    content: [
      { content: [listItem("a bullet")], type: "bulletList" },
      {
        content: [taskItem("an open task", false), taskItem("a done task", true)],
        type: "taskList",
      },
    ],
    type: "doc",
  });

  // Why a layer per item costs a long page: editor.css, above the list rules.
  test("nothing in a list item gets a render layer of its own", async ({ page }) => {
    await sendToEditor(page, "load", { doc: lists, pageId: "p1" });
    const editor = page.locator(".ProseMirror");
    await expect(editor.getByRole("checkbox")).toHaveCount(2);
    await expect(editor.getByRole("checkbox").last()).toBeChecked();

    const layers = await editor.evaluate((root) => {
      const found: string[] = [];
      const ownsLayer = (style: CSSStyleDeclaration) =>
        style.position !== "static" ||
        style.transform !== "none" ||
        style.translate !== "none" ||
        Number.parseFloat(style.opacity) < 1;
      const boxes = root.querySelectorAll("li, li *");
      for (const element of boxes) {
        const style = getComputedStyle(element);
        if (style.display === "none") continue;
        const name = `${element.tagName.toLowerCase()} in "${element.closest("li")?.textContent}"`;
        if (ownsLayer(style)) found.push(name);
        for (const pseudo of ["::before", "::after"]) {
          const pseudoStyle = getComputedStyle(element, pseudo);
          const isDrawn = pseudoStyle.content !== "none" && pseudoStyle.content !== "normal";
          if (isDrawn && ownsLayer(pseudoStyle)) found.push(`${name}${pseudo}`);
        }
      }
      return { checked: boxes.length, found };
    });
    expect(layers.checked).toBeGreaterThan(5);
    expect(layers.found).toEqual([]);

    // The tick is the checked box's own background, not a positioned pseudo-element.
    const doneBox = editor.getByRole("checkbox").last();
    expect(await doneBox.evaluate((box) => getComputedStyle(box).backgroundImage)).toContain("svg");
  });
});

test.describe("refusing bad messages", () => {
  test("ignores a message from another protocol version", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Original"), pageId: "p1" });
    await expect(page.locator(".ProseMirror")).toContainText("Original");

    await sendToEditor(page, "load", { doc: docWithText("From the future"), pageId: "p2" }, 99);
    await page.waitForTimeout(200);
    await expect(page.locator(".ProseMirror")).toContainText("Original");
  });

  test("ignores an unknown message type", async ({ page }) => {
    await sendToEditor(page, "selfDestruct", {});
    await expect(page.locator(".ProseMirror")).toBeVisible();
  });

  test("ignores a message whose payload is the wrong shape", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Original"), pageId: "p1" });
    // `doc` missing entirely.
    await sendToEditor(page, "load", { pageId: "p2" });
    await page.waitForTimeout(200);
    await expect(page.locator(".ProseMirror")).toContainText("Original");
  });
});

function docOf(...content: object[]): string {
  return JSON.stringify({ content, type: "doc" });
}

function line(text: string): object {
  return { content: text ? [{ text, type: "text" }] : [], type: "paragraph" };
}

function tasks(...items: string[]): object {
  const content = items.map((text) => ({
    attrs: { checked: false },
    content: [line(text)],
    type: "taskItem",
  }));

  return { content, type: "taskList" };
}

/** The editor learns where a click or an arrow key put the caret a moment after it happens. */
async function caretAt(page: Page, position: number): Promise<void> {
  await expect
    .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["caret"])
    .toBe(position);
}

async function latestDoc(page: Page): Promise<string> {
  await page.waitForTimeout(DEBOUNCE_SETTLE_MS);

  return (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"] as string;
}

test.describe("writing", () => {
  test("ticking a task while reading doesn't take the keyboard, and undo unticks it", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docOf(tasks("Milk", "Eggs")), pageId: "p1" });
    await clearMessages(page);

    await page.getByRole("checkbox").nth(1).click();

    await expect(page.locator("li").nth(1)).toHaveAttribute("data-checked", "true");
    expect(await latestDoc(page)).toContain('"checked":true');
    expect(await messagesOfType(page, "focusChanged")).toHaveLength(0);
    await page.locator("li p").first().click();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByRole("checkbox").nth(1)).not.toBeChecked();
  });

  test("ticking a nested task leaves the one above it alone", async ({ page }) => {
    const parent = {
      attrs: { checked: false },
      content: [line("Shop"), tasks("Milk")],
      type: "taskItem",
    };
    await sendToEditor(page, "load", {
      doc: docOf({ content: [parent], type: "taskList" }),
      pageId: "p1",
    });

    await page.getByRole("checkbox").nth(1).click();

    await expect(page.getByRole("checkbox").nth(1)).toBeChecked();
    await expect(page.getByRole("checkbox").nth(0)).not.toBeChecked();
  });

  for (const nodeType of ["bulletList", "orderedList", "taskList", "blockquote"]) {
    test(`the toolbar hears that the caret is in a ${nodeType}`, async ({ page }) => {
      await sendToEditor(page, "load", { doc: docWithText("Milk"), pageId: "p1" });
      await page.locator(".ProseMirror p").click();

      await sendToEditor(page, "toggleBlock", { headingLevel: 0, nodeType });

      const latest = (await messagesOfType(page, "selectionChanged")).at(-1);
      expect(latest?.payload["nodeType"]).toBe(nodeType);
    });
  }

  test("indents a list item under the one above, and back out", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docOf(tasks("Milk", "Eggs")), pageId: "p1" });
    await page.locator("li p").nth(1).click();

    await sendToEditor(page, "indent", { outdent: false });
    await expect(page.locator("li li p")).toHaveText("Eggs");

    await sendToEditor(page, "indent", { outdent: true });
    await expect(page.locator("li li")).toHaveCount(0);
    await expect(page.locator("li")).toHaveCount(2);
  });

  test("indents a plain line as the desktop's Tab does", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Milk"), pageId: "p1" });
    await page.locator(".ProseMirror p").click();

    await sendToEditor(page, "indent", { outdent: false });

    expect(await latestDoc(page)).toContain('"indent":1');
  });

  test("keeps a third of the screen clear under the line being typed", async ({ page }) => {
    await page.setViewportSize({ height: 378, width: 402 });
    await sendToEditor(page, "load", { doc: docWithText("Start"), pageId: "p1" });
    await page.locator(".ProseMirror p").click();

    for (let count = 0; count < 20; count += 1) await page.keyboard.press("Enter");
    await page.keyboard.type("The end");

    const last = (await page.locator(".ProseMirror p").last().boundingBox())!;
    expect(last.y + last.height).toBeLessThanOrEqual(378 * (2 / 3) + 8);
    expect(last.y).toBeGreaterThan(0);
  });

  test("the keyboard arriving moves the page only to clear the line with the caret", async ({
    page,
  }) => {
    await page.setViewportSize({ height: 600, width: 402 });
    const lines = Array.from({ length: 40 }, () => line("Line"));
    const endOf = (index: number) => index * "Line".length + index * 2 + 1 + "Line".length;
    await sendToEditor(page, "load", { doc: docOf(...lines), pageId: "p1" });

    await page.locator(".ProseMirror p").nth(2).click();
    await caretAt(page, endOf(2));
    await page.setViewportSize({ height: 300, width: 402 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    await page.setViewportSize({ height: 600, width: 402 });
    const low = page.locator(".ProseMirror p").nth(12);
    await low.click();
    await caretAt(page, endOf(12));
    await page.setViewportSize({ height: 300, width: 402 });

    await expect(low).toBeInViewport({ ratio: 0.8 });
  });

  test("a tap far below a short page's text writes at its end", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText("Start"), pageId: "p1" });
    const { height, width } = page.viewportSize()!;

    await page.mouse.click(width / 2, height - 10);
    await page.keyboard.type(" here");

    await expect(page.locator(".ProseMirror p")).toHaveText("Start here");
    const canScroll = await page.evaluate(
      () => document.documentElement.scrollHeight > window.innerHeight
    );
    expect(canScroll).toBe(false);
  });

  test("typing after an inserted photo goes on under it", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docOf(line("Before"), line("After")), pageId: "p1" });
    await page.locator(".ProseMirror p").first().click();
    await caretAt(page, 1 + "Before".length);

    await sendToEditor(page, "insertImage", { assetPath: "assets/inserted.png" });
    await page.keyboard.type("Caption");

    await expect(page.locator(".ProseMirror img")).toHaveCount(1);
    expect(await latestDoc(page)).toContain("Caption");
    const order = await linesOf(page);
    expect(order.slice(0, 4)).toEqual(["Before", "photo", "Caption", "After"]);
  });

  test("a photo is the first thing on an empty page, with a line to type on under it", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docOf(line("")), pageId: "p1" });
    await page.locator(".ProseMirror").click();

    await sendToEditor(page, "insertImage", { assetPath: "assets/inserted.png" });
    await page.keyboard.type("Caption");

    const order = await linesOf(page);
    expect(order.slice(0, 2)).toEqual(["photo", "Caption"]);
  });

  test("a photo inserted inside a line splits it, and typing goes on in the second half", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docWithText("Before"), pageId: "p1" });
    await page.locator(".ProseMirror p").click();
    for (let count = 0; count < 3; count += 1) await page.keyboard.press("ArrowLeft");
    await caretAt(page, 1 + "Bef".length);

    await sendToEditor(page, "insertImage", { assetPath: "assets/inserted.png" });
    await page.keyboard.type("X");

    const order = await linesOf(page);
    expect(order.slice(0, 3)).toEqual(["Bef", "photo", "Xore"]);
  });
});

test.describe("photos pasted or dropped into the page", () => {
  /** Paste HTML whose one image has the kind of address WebKit gives a pasted photo. */
  async function pastePhoto(page: Page): Promise<string> {
    return page.locator(".ProseMirror").evaluate((body) => {
      const url = URL.createObjectURL(new Blob(["photo bytes"], { type: "image/png" }));
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/html", `<p>Harbour</p><img src="${url}" alt="Harbour">`);
      body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
      return url;
    });
  }

  test.beforeEach(async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await page.locator(".ProseMirror").click();
  });

  test("the host is given the photo, and the document points at the file it stored", async ({
    page,
  }) => {
    const url = await pastePhoto(page);

    await expect.poll(async () => (await messagesOfType(page, "photoAdded")).length).toBe(1);
    const [added] = await messagesOfType(page, "photoAdded");
    expect(added?.payload["url"]).toBe(url);
    expect(atob(added?.payload["data"] as string)).toBe("photo bytes");

    await sendToEditor(page, "photoStored", { assetPath: "assets/stored.png", url });

    const doc = await latestDoc(page);
    expect(doc).toContain('"src":"assets/stored.png"');
    expect(doc).toContain('"data-asset-path":"assets/stored.png"');
    expect(doc).not.toContain("blob:");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".ProseMirror img"), "one undo takes the paste back").toHaveCount(0);
  });

  test("typing after pasting a photo alone goes on under it", async ({ page }) => {
    const url = await page.locator(".ProseMirror").evaluate((body) => {
      const photo = URL.createObjectURL(new Blob(["photo bytes"], { type: "image/png" }));
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/html", `<img src="${photo}">`);
      body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
      return photo;
    });
    await sendToEditor(page, "photoStored", { assetPath: "assets/stored.png", url });

    await page.keyboard.type("Caption");

    const doc = await latestDoc(page);
    expect(doc).toContain("assets/stored.png");
    expect(doc).toContain("Caption");
  });

  test("a photo the host couldn't store comes back out, and the words stay", async ({ page }) => {
    const url = await pastePhoto(page);
    await expect.poll(async () => (await messagesOfType(page, "photoAdded")).length).toBe(1);

    await sendToEditor(page, "photoStored", { assetPath: "", url });

    await expect(page.locator(".ProseMirror img")).toHaveCount(0);
    await expect(page.locator(".ProseMirror")).toContainText("Harbour");
  });
});

test.describe("Markdown copied with HTML beside it", () => {
  const MARKDOWN = "## Plan\n\n- **first** step\n- second step";

  async function paste(page: Page, html: string) {
    await page.locator(".ProseMirror").evaluate(
      (body, { html, text }) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/html", html);
        clipboardData.setData("text/plain", text);
        body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
      },
      { html, text: MARKDOWN }
    );
  }

  test("pastes as a heading, a list and bold, and is sent to be saved that way", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await page.locator(".ProseMirror").click();

    await paste(page, "<div>## Plan</div><div>- **first** step</div><div>- second step</div>");

    await expect(page.locator(".ProseMirror h2")).toHaveText("Plan");
    await expect(page.locator(".ProseMirror li")).toHaveText(["first step", "second step"]);
    await expect(page.locator(".ProseMirror strong")).toHaveText("first");
    expect(await latestDoc(page)).not.toContain("**");
  });

  test("keeps a photo that came with it", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
    await page.locator(".ProseMirror").click();
    const url = await page.evaluate(() =>
      URL.createObjectURL(new Blob(["photo bytes"], { type: "image/png" }))
    );

    await paste(page, `<p>Plan</p><img src="${url}">`);

    await expect.poll(async () => (await messagesOfType(page, "photoAdded")).length).toBe(1);
  });
});

test("a pasted link isn't stored as underlined, and a writer's own underline is", async ({
  page,
}) => {
  await sendToEditor(page, "load", { doc: docWithText(""), pageId: "p1" });
  await page.locator(".ProseMirror").click();

  await page.locator(".ProseMirror").evaluate((body) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      '<p><a href="https://example.com/"><span style="text-decoration: underline">site</span></a> <u>mine</u></p>'
    );
    body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
  });

  await expect(page.locator(".ProseMirror a")).toHaveText("site");
  await expect(page.locator(".ProseMirror u")).toHaveText("mine");
});

test.describe("a page opened from a search", () => {
  function docOfLines(lines: string[]): string {
    return JSON.stringify({
      content: lines.map((text) => ({ content: [{ text, type: "text" }], type: "paragraph" })),
      type: "doc",
    });
  }

  const LONG_PAGE = Array.from({ length: 200 }, (_, i) =>
    i === 120 || i === 160 ? `The coupon on line ${i}` : `Line ${i}`
  );

  async function lastResult(page: Page) {
    return (await messagesOfType(page, "findResult")).at(-1)?.payload;
  }

  test("is scrolled to the first match, which flashes, and steps round the rest", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docOfLines(LONG_PAGE), pageId: "p1" });
    await sendToEditor(page, "find", { words: "coupon" });

    await expect.poll(() => lastResult(page)).toEqual({ current: 1, total: 2, words: "coupon" });
    const active = page.locator(".find-match-active");
    await expect(active).toBeInViewport();
    await expect(active).toHaveClass(/find-match-flash/);
    await expect(page.locator("p", { has: active })).toHaveText("The coupon on line 120");

    await sendToEditor(page, "stepFind", { back: false });
    expect(await lastResult(page)).toEqual({ current: 2, total: 2, words: "coupon" });
    await expect(active).toBeInViewport();
    await expect(active).not.toHaveClass(/find-match-flash/);

    await sendToEditor(page, "stepFind", { back: false });
    expect(await lastResult(page)).toEqual({ current: 1, total: 2, words: "coupon" });
    await sendToEditor(page, "stepFind", { back: true });
    expect(await lastResult(page)).toEqual({ current: 2, total: 2, words: "coupon" });
  });

  test("looks for the first word it holds when the words are apart", async ({ page }) => {
    await sendToEditor(page, "load", { doc: docOfLines(["Buy milk", "At home"]), pageId: "p1" });
    await sendToEditor(page, "find", { words: "parcel home" });

    await expect.poll(() => lastResult(page)).toEqual({ current: 1, total: 1, words: "home" });
  });

  test("counts again as the page changes, and is left as it was when find closes", async ({
    page,
  }) => {
    await sendToEditor(page, "load", { doc: docOfLines(["a fox"]), pageId: "p1" });
    const plain = await page.locator(".ProseMirror").innerHTML();
    await sendToEditor(page, "find", { words: "fox" });
    await expect.poll(() => lastResult(page)).toMatchObject({ total: 1 });

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: docOfLines(["a fox", "another fox"]),
      pageId: "p1",
    });
    expect(await lastResult(page)).toMatchObject({ current: 1, total: 2 });

    await sendToEditor(page, "reload", {
      changesSeen: 0,
      doc: docOfLines(["a fox"]),
      pageId: "p1",
    });
    await sendToEditor(page, "closeFind", {});
    expect(await page.locator(".ProseMirror").innerHTML()).toBe(plain);
    expect(await messagesOfType(page, "docChanged")).toEqual([]);
  });
});

test.describe("a long page", () => {
  const LINES = 5_000;
  /** Enough text that Enter splits the line without WebKit. */
  const LINE = "words on a long page ".repeat(6).trim();
  const BLOCKS = LINES + 1;

  const LONG_PAGE = JSON.stringify({
    content: [
      {
        content: [
          {
            attrs: { checked: false },
            content: [{ content: [{ text: "Pack", type: "text" }], type: "paragraph" }],
            type: "taskItem",
          },
        ],
        type: "taskList",
      },
      ...Array.from({ length: LINES }, (_, i) => ({
        content: [{ text: i === LINES - 1 ? "The last coupon" : LINE, type: "text" }],
        type: "paragraph",
      })),
    ],
    type: "doc",
  });

  /** Opens the page and acts on it at once, before the rest can be drawn. Returns the blocks drawn after. */
  function openThen(page: Page, act: "find" | "focus" | "nothing" | "tick"): Promise<number> {
    return page.evaluate(
      ({ act, doc }) => {
        const receive = (type: string, payload: object) =>
          window.pikosEditor!.receive({ payload, type, v: 1 });
        const body = document.querySelector<HTMLElement>(".ProseMirror")!;

        receive("load", { doc, pageId: "p1" });
        if (act === "find") receive("find", { words: "coupon" });
        if (act === "focus") body.focus();
        if (act === "tick") body.querySelector<HTMLInputElement>("input[type=checkbox]")!.click();

        return body.childElementCount;
      },
      { act, doc: LONG_PAGE }
    );
  }

  /** Document positions: the end of the ticked line's text, and the start of the first line under it. */
  const END_OF_TASK = 7;
  const FIRST_LINE = 11;

  /** ProseMirror hears of a click's caret a moment after the browser moves it. */
  async function untilCaretIsAt(page: Page, position: number): Promise<void> {
    await expect
      .poll(async () => (await messagesOfType(page, "selectionChanged")).at(-1)?.payload["caret"])
      .toBe(position);
  }

  async function blocksSent(page: Page): Promise<number> {
    const doc = (await messagesOfType(page, "docChanged")).at(-1)?.payload["doc"];
    return doc ? (JSON.parse(doc as string) as { content: unknown[] }).content.length : 0;
  }

  test("shows its first screen at once and the rest after, and is counted once it's whole", async ({
    page,
  }) => {
    await clearMessages(page);

    const drawnAtOnce = await openThen(page, "nothing");
    expect(drawnAtOnce).toBeGreaterThan(20);
    expect(drawnAtOnce).toBeLessThan(BLOCKS / 10);

    await expect
      .poll(async () => (await messagesOfType(page, "wordCount")).map((m) => m.payload["words"]))
      .toEqual([1 + (LINES - 1) * 30 + 3]);
    await expect(page.locator(".ProseMirror > *")).toHaveCount(BLOCKS);
    expect(await messagesOfType(page, "docChanged")).toEqual([]);
  });

  test("is whole before the caret arrives", async ({ page }) => {
    expect(await openThen(page, "focus")).toBe(BLOCKS);
  });

  test("a box ticked before the rest is drawn saves the whole page", async ({ page }) => {
    await openThen(page, "tick");

    await expect.poll(() => blocksSent(page), { timeout: 10_000 }).toBe(BLOCKS);
  });

  test("a search opens it at a word past the first screen", async ({ page }) => {
    await openThen(page, "find");

    await expect(page.locator(".find-match-active")).toBeInViewport();
  });

  test("Enter splits the line at the caret, and adds an item to a list", async ({ page }) => {
    await openThen(page, "focus");
    const paragraphs = page.locator(".ProseMirror > p");

    await paragraphs.first().click({ position: { x: 1, y: 5 } });
    await page.keyboard.press("ArrowRight");
    await untilCaretIsAt(page, FIRST_LINE + 1);
    await page.keyboard.press("Enter");
    await page.keyboard.type("x");
    await expect(paragraphs.first()).toHaveText("w");
    await expect(paragraphs.nth(1)).toHaveText(`x${LINE.slice(1)}`);

    await page.locator(".ProseMirror li p").click();
    await untilCaretIsAt(page, END_OF_TASK);
    await page.keyboard.press("Enter");
    await page.keyboard.type("Charger");
    await expect(page.locator(".ProseMirror li p")).toHaveText(["Pack", "Charger"]);
    await expect(page.locator(".ProseMirror > *")).toHaveCount(BLOCKS + 1);
  });

  test("Return on a keyboard about to write a capital, which reports Shift, splits the line once", async ({
    page,
  }) => {
    await openThen(page, "focus");
    await page
      .locator(".ProseMirror > p")
      .first()
      .click({ position: { x: 1, y: 5 } });
    await untilCaretIsAt(page, FIRST_LINE);

    await page.locator(".ProseMirror").evaluate((body) => {
      const enter = { bubbles: true, cancelable: true, key: "Enter", shiftKey: true };
      const isLeftToWebKit = body.dispatchEvent(new KeyboardEvent("keydown", enter));
      if (!isLeftToWebKit) return;

      body.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertParagraph",
        })
      );
    });

    await expect(page.locator(".ProseMirror > *")).toHaveCount(BLOCKS + 1);
    await expect(page.locator(".ProseMirror > p").nth(1)).toHaveText(LINE);
  });

  test("Shift+Enter breaks the line and stays in it", async ({ page }) => {
    await openThen(page, "focus");
    const line = page.locator(".ProseMirror li p");

    await line.click();
    await untilCaretIsAt(page, END_OF_TASK);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Charger");

    await expect(line).toHaveCount(1);
    await expect(line.locator("br")).toHaveCount(1);
    await expect(line).toHaveText("PackCharger");
  });
});
