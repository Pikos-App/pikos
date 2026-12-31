import {
  formatDateOnly,
  linkTargets,
  parseInput,
  STARTER_FOLDER,
  STARTER_PAGES,
  type StarterPage,
} from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { addDays } from "date-fns";
import { describe, expect, it, vi } from "vitest";

import { REPEATING_EXAMPLE, seedTutorial, TIMED_EXAMPLES } from "./tutorial";

function startOf({ date }: StarterPage): string | null {
  if (!date) return null;
  return `${formatDateOnly(addDays(new Date(), date.day))}T${date.start}:00`;
}

function firstLineOf(content: string): string | undefined {
  const doc = JSON.parse(content) as { content: { content?: { text?: string }[] }[] };
  return doc.content[0]?.content?.[0]?.text;
}

describe("seedTutorial", () => {
  it("plants the pages both apps share, in their order", async () => {
    const adapter = new MockStorageAdapter();
    const plantedFolderId = await seedTutorial(adapter);

    const folders = await adapter.listFolders();
    expect(plantedFolderId).toBe(folders[0]!.id);
    const pages = await adapter.listPages();

    expect(folders.map(({ color, name }) => ({ color, name }))).toEqual([STARTER_FOLDER]);
    expect(pages.every((page) => page.folderId === folders[0]!.id)).toBe(true);
    const inListOrder = [...pages].sort((a, b) => a.sortOrder - b.sortOrder);
    const firstLines = await Promise.all(
      inListOrder.map(async ({ id }) => firstLineOf((await adapter.getPage(id))!.content))
    );
    expect(pages.every((page) => !page.subtitle)).toBe(true);
    expect(
      inListOrder.map((page, index) => ({
        date: page.scheduledStart ?? null,
        lesson: firstLines[index],
        tags: page.tags,
        title: page.title,
      }))
    ).toEqual(
      STARTER_PAGES.map((page) => ({
        date: startOf(page),
        lesson: page.lesson,
        tags: page.tags,
        title: page.title,
      }))
    );
  });

  it("puts some pages on tomorrow's calendar, none today, and none of them reminds", async () => {
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);

    const dated = (await adapter.listPages()).filter((page) => page.scheduledStart);
    const tomorrow = formatDateOnly(addDays(new Date(), 1));
    expect(dated.length).toBeGreaterThan(0);
    for (const page of dated) {
      expect(page.scheduledStart!.slice(0, 10)).toBe(tomorrow);
      const reminders = await adapter.listPageReminders(page.id);
      expect(reminders.map((r) => r.minutesBefore)).toEqual([-1]);
    }
  });

  it("links one page to the welcome page", async () => {
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);

    const pages = await adapter.listPages();
    const idOf = (title: string) => pages.find((page) => page.title === title)!.id;
    const linking = await adapter.getPage(idOf("Link this page to another"));

    expect(linkTargets(JSON.parse(linking!.content))).toEqual([idOf("Welcome to Pikos")]);
  });

  it.each([
    [true, "Your pages stay on this device unless you turn on iCloud sync."],
    [false, "Your pages stay on this device."],
  ])("says where pages are kept when the build's iCloud sync is %s", async (hasSync, line) => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", hasSync);
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);
    vi.unstubAllGlobals();

    const listed = (await adapter.listPages()).find((page) => page.title === "Welcome to Pikos");
    const welcome = await adapter.getPage(listed!.id);

    expect(welcome!.content).toContain(line);
  });

  it.each(TIMED_EXAMPLES)("gives “%s” a time when it's typed in", (line) => {
    const withTime = { scheduledStart: expect.stringMatching(/T\d\d:\d\d/) as string };

    expect(parseInput(line)).toMatchObject({ input: withTime, type: "single" });
  });

  it("makes the repeating example repeat when it's typed in", () => {
    expect(parseInput(REPEATING_EXAMPLE).type).toBe("recurring");
  });

  it("plants nothing in a workspace that already has pages", async () => {
    const adapter = new MockStorageAdapter();
    await adapter.createPage({
      content: "",
      folderId: null,
      priority: 0,
      status: "not_started",
      tags: [],
      title: "My own page",
    });

    expect(await seedTutorial(adapter)).toBeNull();

    const pages = await adapter.listPages();
    expect(pages.map((p) => p.title)).toEqual(["My own page"]);
    expect(await adapter.listFolders()).toEqual([]);
  });
});
