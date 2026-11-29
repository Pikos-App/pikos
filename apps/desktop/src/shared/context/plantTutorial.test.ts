import { MockStorageAdapter } from "@pikos/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { subscribeNotices } from "@/shared/events/noticeBus";

import { plantTutorial, TUTORIAL_FAILED_NOTICE } from "./plantTutorial";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("plantTutorial", () => {
  it("returns the welcome page to open", async () => {
    const adapter = new MockStorageAdapter();

    const welcome = await plantTutorial(adapter);

    const page = await adapter.getPage(welcome!.pageId);
    expect(page?.title).toMatch(/Welcome to Pikos/);
    expect(page?.folderId).toBe(welcome!.folderId);
  });

  it("says so when the pages can't be added, and opens nothing", async () => {
    const adapter = new MockStorageAdapter();
    vi.spyOn(adapter, "createFolder").mockRejectedValue(new Error("disk full"));
    const notices: string[] = [];
    const unsubscribe = subscribeNotices((label) => notices.push(label));

    const welcome = await plantTutorial(adapter);
    unsubscribe();

    expect(welcome).toBeNull();
    expect(notices).toEqual([TUTORIAL_FAILED_NOTICE]);
  });
});
