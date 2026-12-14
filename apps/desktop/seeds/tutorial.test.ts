import { NLP_PRIORITY_MAP, parseInput } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { describe, expect, it } from "vitest";

import { HOW_IT_WORKS_QUICK_ADD, seedTutorial } from "./tutorial";

describe("seedTutorial", () => {
  it("creates the Start here folder with 3 pages", async () => {
    const adapter = new MockStorageAdapter();
    expect(await seedTutorial(adapter)).toBe(true);

    const folders = await adapter.listFolders();
    expect(folders.map((f) => f.name)).toEqual(["Start here"]);

    const pages = await adapter.listPages();
    expect(pages).toHaveLength(3);
    expect(pages.every((p) => p.folderId === folders[0]!.id)).toBe(true);
  });

  it("dates none of its pages, so none can turn overdue or remind", async () => {
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);

    const pages = await adapter.listPages();

    expect(pages.filter((p) => p.scheduledStart)).toEqual([]);
  });

  it("makes How it works the page its own Quick Add line creates", async () => {
    const adapter = new MockStorageAdapter();
    await seedTutorial(adapter);

    const parsed = parseInput(HOW_IT_WORKS_QUICK_ADD);
    const pages = await adapter.listPages();
    const howPage = pages.find((p) => p.title === "How it works")!;

    expect(parsed.type).toBe("single");
    const { input } = parsed as Extract<typeof parsed, { type: "single" }>;
    expect(input.title).toBe(howPage.title);
    expect(input.tags).toEqual(howPage.tags);
    expect(NLP_PRIORITY_MAP[input.priority!]).toBe(howPage.priority);
    expect(howPage.priority).not.toBe(0);
    expect(input.scheduledStart).toBe(howPage.scheduledStart);
    expect((await adapter.getPage(howPage.id))!.content).toContain(HOW_IT_WORKS_QUICK_ADD);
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

    expect(await seedTutorial(adapter)).toBe(false);

    const pages = await adapter.listPages();
    expect(pages.map((p) => p.title)).toEqual(["My own page"]);
    expect(await adapter.listFolders()).toEqual([]);
  });
});
