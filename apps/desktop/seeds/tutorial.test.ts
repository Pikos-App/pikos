import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { linkTargets, parseInput } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { describe, expect, it, vi } from "vitest";

import { REPEATING_EXAMPLE, seedTutorial, TIMED_EXAMPLES } from "./tutorial";

interface StarterPages {
  folder: { color: string; name: string };
  pages: { date: string | null; lesson: string; tags: string[]; title: string }[];
}

const SHARED_PAGES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../packages/core/src/pages/starterPages.json"
);
const shared = JSON.parse(readFileSync(SHARED_PAGES, "utf8")) as StarterPages;

describe("seedTutorial", () => {
  it("plants the pages both apps share, in their order", async () => {
    const adapter = new MockStorageAdapter();
    const plantedFolderId = await seedTutorial(adapter);

    const folders = await adapter.listFolders();
    expect(plantedFolderId).toBe(folders[0]!.id);
    const pages = await adapter.listPages();

    expect(folders.map(({ color, name }) => ({ color, name }))).toEqual([shared.folder]);
    expect(pages.every((page) => page.folderId === folders[0]!.id)).toBe(true);
    const inListOrder = [...pages].sort((a, b) => a.sortOrder - b.sortOrder);
    expect(
      inListOrder.map((page) => ({
        date: page.scheduledStart ?? null,
        lesson: page.subtitle,
        tags: page.tags,
        title: page.title,
      }))
    ).toEqual(shared.pages);
  });

  it.each([
    [true, "Your pages stay on this device unless you turn on iCloud sync."],
    [false, "Your pages stay on this device."],
  ])("says where pages are kept when the build's iCloud sync is %s", async (hasSync, line) => {
    vi.stubGlobal("__PIKOS_ICLOUD_SYNC__", hasSync);
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);
    vi.unstubAllGlobals();

    const welcome = (await adapter.listPages()).find((page) => page.title === "Welcome to Pikos");
    expect((await adapter.getPage(welcome!.id))!.content).toContain(line);
  });

  it("links one page to the welcome page", async () => {
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);

    const pages = await adapter.listPages();
    const idOf = (title: string) => pages.find((page) => page.title === title)!.id;
    const linking = await adapter.getPage(idOf("Link this page to another"));

    expect(linkTargets(JSON.parse(linking!.content))).toEqual([idOf("Welcome to Pikos")]);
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
