import { MockStorageAdapter } from "@pikos/core/testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import { subscribeNotices } from "@/shared/events/noticeBus";

import { plantTutorial, TUTORIAL_FAILED_NOTICE } from "./plantTutorial";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("plantTutorial", () => {
  it("says an empty workspace was empty, and one with pages wasn't", async () => {
    const adapter = new MockStorageAdapter();

    expect(await plantTutorial(adapter)).toBe(true);
    expect(await plantTutorial(adapter)).toBe(false);
  });

  it("says so when the pages can't be added, and still treats the workspace as new", async () => {
    const adapter = new MockStorageAdapter();
    vi.spyOn(adapter, "createFolder").mockRejectedValue(new Error("disk full"));
    const notices: string[] = [];
    const unsubscribe = subscribeNotices((label) => notices.push(label));

    const wasEmpty = await plantTutorial(adapter);
    unsubscribe();

    expect(wasEmpty).toBe(true);
    expect(notices).toEqual([TUTORIAL_FAILED_NOTICE]);
  });
});
