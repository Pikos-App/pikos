import { type Folder, formatPageDate } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { linkTargetDetail, linkTargetFinder } from "./usePageLinkTargets";

let adapter: MockStorageAdapter;

async function page(title: string, content = ""): Promise<string> {
  const created = await adapter.createPage({
    content,
    folderId: null,
    priority: 0,
    status: "not_started",
    tags: [],
    title,
  });
  return created.id;
}

function linkTo(id: string): string {
  return JSON.stringify({
    content: [
      { content: [{ attrs: { pageId: id, title: "" }, type: "pageLink" }], type: "paragraph" },
    ],
    type: "doc",
  });
}

beforeEach(() => {
  adapter = new MockStorageAdapter();
});

describe("the [[ picker's pages", () => {
  it("lists pages whose titles match, never one that only mentions the words, nor the open page", async () => {
    const open = await page("Plans for the week");
    const match = await page("Garden plans");
    await page(
      "Shopping",
      JSON.stringify({
        content: [{ content: [{ text: "plans", type: "text" }], type: "paragraph" }],
        type: "doc",
      })
    );

    const find = linkTargetFinder(adapter, (q, c) => adapter.searchPages(q, c), [], open);

    expect(await find("plans")).toEqual([{ detail: "", id: match, title: "Garden plans" }]);
  });

  it("offers recently opened pages before anything is typed", async () => {
    const recent = await page("Journal");
    await adapter.updatePage(recent, { lastOpenedAt: "2026-10-18T09:00:00" });

    const find = linkTargetFinder(adapter, (q, c) => adapter.searchPages(q, c), [], null);

    expect(await find("")).toEqual([{ detail: "", id: recent, title: "Journal" }]);
  });
});

describe("a match's second line", () => {
  const now = new Date(2026, 10, 29, 10, 0);
  const folders: Folder[] = [
    {
      createdAt: "2026-11-01T09:00:00",
      id: "f1",
      isExternalCalendar: false,
      name: "Garden",
      parentId: null,
      sortOrder: 0,
      updatedAt: "2026-11-01T09:00:00",
    },
  ];

  it("reads folder, date, priority and tags in that order", () => {
    const detail = linkTargetDetail(
      { folderId: "f1", priority: 2, start: "2026-12-03", tags: ["seeds", "spring"] },
      folders,
      now
    );

    expect(detail).toBe(
      `Garden · ${formatPageDate("2026-12-03", now).label} · High · #seeds #spring`
    );
  });

  it("shows only what the page has set", () => {
    expect(
      linkTargetDetail({ folderId: null, priority: 0, start: null, tags: [] }, folders, now)
    ).toBe("");
    expect(
      linkTargetDetail({ folderId: null, priority: 1, start: null, tags: [] }, folders, now)
    ).toBe("Urgent");
  });

  it("is carried by a search match from the page's own fields", async () => {
    const folder = await adapter.createFolder({ name: "Garden", parentId: null });
    const created = await adapter.createPage({
      content: "",
      folderId: folder.id,
      priority: 3,
      status: "not_started",
      tags: ["seeds"],
      title: "Garden plans",
    });

    const find = linkTargetFinder(
      adapter,
      (q, c) => adapter.searchPages(q, c),
      await adapter.listFolders(),
      null
    );

    expect(await find("garden")).toEqual([
      { detail: "Garden · Medium · #seeds", id: created.id, title: "Garden plans" },
    ]);
  });
});

describe("backlinks", () => {
  it("are the pages whose bodies link to a page, and follow an edit that removes the link", async () => {
    const target = await page("Plans");
    const source = await page("Journal", linkTo(target));

    expect((await adapter.listBacklinks(target)).map((p) => p.id)).toEqual([source]);

    await adapter.updatePage(source, { content: JSON.stringify({ content: [], type: "doc" }) });

    expect(await adapter.listBacklinks(target)).toEqual([]);
  });
});
