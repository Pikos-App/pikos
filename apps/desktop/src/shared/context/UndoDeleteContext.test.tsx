import { MockStorageAdapter } from "@pikos/core/testing";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { Keyboard } from "@/shared/keyboard/registry";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useUndoDelete } from "./UndoDeleteContext";

async function setup() {
  const hook = renderHookWithProviders(() => ({
    pages: usePages(),
    ui: useUI(),
    undo: useUndoDelete(),
    workspace: useWorkspace(),
  }));

  await act(async () => {
    await hook.result.current.workspace.selectWorkspace();
  });

  let pageId!: string;
  let folderId!: string;
  await act(async () => {
    const folder = await hook.result.current.pages.createFolder({ name: "Work" });
    folderId = folder.id;
    const page = await hook.result.current.pages.createPage({
      folderId: folder.id,
      title: "Test Page",
    });
    pageId = page.id;
  });

  return { folderId, hook, pageId };
}

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("requestDeletePage", () => {
  it("hides the page and creates a toast item with an Undo action", async () => {
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
    });

    expect(hook.result.current.undo.hiddenPageIds.has(pageId)).toBe(true);
    expect(hook.result.current.undo.hiddenIds.has(pageId)).toBe(true);
    const items = hook.result.current.undo.toastItems;
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(pageId);
    expect(items[0]!.label).toBe("Deleted “Test Page”");
    expect(items[0]!.action?.label).toBe("Undo");
    expect(typeof items[0]!.action?.onClick).toBe("function");
  });

  it("ignores duplicate delete requests for the same page", async () => {
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
    });

    expect(hook.result.current.undo.toastItems).toHaveLength(1);
  });

  it("falls back to “Untitled” when the page has no title", async () => {
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "" });
    });

    expect(hook.result.current.undo.toastItems[0]!.label).toBe("Deleted “Untitled”");
  });

  it("closes the editor when the active page is deleted", async () => {
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.ui.setActivePage(pageId);
    });
    expect(hook.result.current.ui.activePageId).toBe(pageId);

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
    });

    expect(hook.result.current.ui.activePageId).toBeNull();
  });

  it("leaves the active page alone when a different page is deleted", async () => {
    const { hook, pageId } = await setup();
    let otherId!: string;
    await act(async () => {
      const other = await hook.result.current.pages.createPage({ title: "Other" });
      otherId = other.id;
    });

    act(() => {
      hook.result.current.ui.setActivePage(pageId);
    });

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: otherId, title: "Other" });
    });

    expect(hook.result.current.ui.activePageId).toBe(pageId);
  });
});

describe("requestDeletePages", () => {
  async function setupTwo() {
    const ctx = await setup();
    let otherId!: string;
    await act(async () => {
      otherId = (await ctx.hook.result.current.pages.createPage({ title: "Other" })).id;
    });
    const pages = [
      { id: ctx.pageId, title: "Test Page" },
      { id: otherId, title: "Other" },
    ];

    return { ...ctx, otherId, pages };
  }

  it("shows one toast naming the count, whose Undo restores every page", async () => {
    const restoreSpy = vi.spyOn(MockStorageAdapter.prototype, "restorePage");
    const { hook, otherId, pageId, pages } = await setupTwo();

    act(() => hook.result.current.undo.requestDeletePages(pages));

    expect([...hook.result.current.undo.hiddenPageIds]).toEqual([pageId, otherId]);
    const items = hook.result.current.undo.toastItems;
    expect(items).toHaveLength(1);
    expect(items[0]!.label).toBe("Deleted 2 pages");

    act(() => items[0]!.action?.onClick());

    expect(hook.result.current.undo.hiddenPageIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith(pageId));
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith(otherId));
  });

  it("reads as a single delete when the selection holds one page", async () => {
    const { hook, pageId } = await setup();

    act(() => hook.result.current.undo.requestDeletePages([{ id: pageId, title: "Test Page" }]));

    expect(hook.result.current.undo.toastItems.map((t) => t.label)).toEqual([
      "Deleted “Test Page”",
    ]);
  });

  it("unhides every page when its toast times out", async () => {
    const { hook, pages } = await setupTwo();

    act(() => hook.result.current.undo.requestDeletePages(pages));
    act(() =>
      hook.result.current.undo.handleToastDismiss(hook.result.current.undo.toastItems[0]!.id)
    );

    expect(hook.result.current.undo.hiddenPageIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });
});

describe("requestDeleteFolder", () => {
  it("puts the folder back and says why when a page in it has words that aren't saved", async () => {
    const { folderId, hook, pageId } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;
    vi.spyOn(MockStorageAdapter.prototype, "updatePage").mockRejectedValue(new Error("disk full"));
    act(() => hook.result.current.pages.updatePage(pageId, { title: "Packing list" }));

    await act(async () => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(hook.result.current.undo.hiddenFolderIds.has(folderId)).toBe(false);
    expect(hook.result.current.undo.toastItems.map((t) => t.label)).toEqual([
      "“Work” wasn’t deleted, because a page in it has changes that aren’t saved.",
    ]);
  });

  it("hides the folder and creates a toast item with page count suffix", async () => {
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
    });

    expect(hook.result.current.undo.hiddenFolderIds.has(folderId)).toBe(true);
    const items = hook.result.current.undo.toastItems;
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(`folder:${folderId}`);
    expect(items[0]!.label).toBe("Deleted “Work” and its 1 page");
    expect(items[0]!.duration).toBe(16000);
    expect(items[0]!.action?.label).toBe("Undo");
  });

  it("pluralises page count suffix for multiple pages", async () => {
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 3);
    });

    expect(hook.result.current.undo.toastItems[0]!.label).toBe("Deleted “Work” and its 3 pages");
  });

  it("omits suffix when page count is 0", async () => {
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 0);
    });

    expect(hook.result.current.undo.toastItems[0]!.label).toBe("Deleted “Work”");
  });

  it("closes the editor when the active page lives in the deleted folder", async () => {
    const { folderId, hook, pageId } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.ui.setActivePage(pageId);
    });

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
    });

    expect(hook.result.current.ui.activePageId).toBeNull();
  });

  it("leaves the active page alone when it lives in a different folder", async () => {
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    let otherId!: string;
    await act(async () => {
      const otherFolder = await hook.result.current.pages.createFolder({ name: "Other" });
      const other = await hook.result.current.pages.createPage({
        folderId: otherFolder.id,
        title: "Other page",
      });
      otherId = other.id;
    });

    act(() => {
      hook.result.current.ui.setActivePage(otherId);
    });

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
    });

    expect(hook.result.current.ui.activePageId).toBe(otherId);
  });
});

describe("handleToastDismiss", () => {
  it("removes page from hidden set and toast items", async () => {
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
    });
    act(() => {
      hook.result.current.undo.handleToastDismiss(pageId);
    });

    expect(hook.result.current.undo.hiddenPageIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });

  it("removes folder from hidden set and toast items", async () => {
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
    });
    act(() => {
      hook.result.current.undo.handleToastDismiss(`folder:${folderId}`);
    });

    expect(hook.result.current.undo.hiddenFolderIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });
});

describe("undo action", () => {
  it("restores a page — removes from hidden set and calls restorePage", async () => {
    const restoreSpy = vi.spyOn(MockStorageAdapter.prototype, "restorePage");
    const { hook, pageId } = await setup();

    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
    });
    act(() => {
      hook.result.current.undo.toastItems[0]!.action?.onClick();
    });

    expect(hook.result.current.undo.hiddenPageIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith(pageId));
  });

  it("restores a folder — removes from hidden set and calls restoreFolder", async () => {
    const restoreSpy = vi.spyOn(MockStorageAdapter.prototype, "restoreFolder");
    const { folderId, hook } = await setup();
    const folder = hook.result.current.pages.folders.find((f) => f.id === folderId)!;

    act(() => {
      hook.result.current.undo.requestDeleteFolder(folder, 1);
    });
    act(() => {
      hook.result.current.undo.toastItems[0]!.action?.onClick();
    });

    expect(hook.result.current.undo.hiddenFolderIds.size).toBe(0);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith(folderId));
  });
});

describe("showNoticeWithAction", () => {
  it("runs its action and goes", async () => {
    const { hook } = await setup();
    const onClick = vi.fn();
    act(() => {
      hook.result.current.undo.showNoticeWithAction("Added to Work", { label: "View", onClick });
    });

    act(() => hook.result.current.undo.toastItems[0]!.action!.onClick());

    expect(onClick).toHaveBeenCalledOnce();
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });

  it("is passed over by Cmd+Z for the delete under it", async () => {
    const { hook, pageId } = await setup();
    const onClick = vi.fn();
    act(() => {
      hook.result.current.undo.requestDeletePage({ id: pageId, title: "Test Page" });
      hook.result.current.undo.showNoticeWithAction("Added to Work", { label: "View", onClick });
    });

    const isUndoOffered = () => Keyboard.listCommands().some((c) => c.label === "Undo delete");
    expect(isUndoOffered()).toBe(true);
    act(() => Keyboard.runCommand("Undo delete"));

    expect(onClick).not.toHaveBeenCalled();
    expect(hook.result.current.undo.toastItems.map((item) => item.label)).toEqual([
      "Added to Work",
    ]);
    expect(isUndoOffered()).toBe(false);
  });
});

describe("showNotice", () => {
  it("appends a toast item without an action", async () => {
    const { hook } = await setup();

    act(() => {
      hook.result.current.undo.showNotice("All data deleted.");
    });

    const items = hook.result.current.undo.toastItems;
    expect(items).toHaveLength(1);
    expect(items[0]!.label).toBe("All data deleted.");
    expect(items[0]!.action).toBeUndefined();
  });

  it("respects a per-notice duration override", async () => {
    const { hook } = await setup();

    act(() => {
      hook.result.current.undo.showNotice("Quick notice", 1500);
    });

    expect(hook.result.current.undo.toastItems[0]!.duration).toBe(1500);
  });

  it("dismiss removes the notice without touching hidden sets", async () => {
    const { hook } = await setup();

    act(() => {
      hook.result.current.undo.showNotice("All data deleted.");
    });
    const id = hook.result.current.undo.toastItems[0]!.id;

    act(() => {
      hook.result.current.undo.handleToastDismiss(id);
    });

    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });
});

describe("requestMoveUndo", () => {
  it("replaces its notice under the same id, keeping the first Undo for the same page", async () => {
    const { hook, pageId } = await setup();
    const firstUndo = vi.fn();
    const laterUndo = vi.fn();

    act(() => hook.result.current.undo.requestMoveUndo([pageId], "moved to Feb 1", firstUndo));
    const [first] = hook.result.current.undo.toastItems;
    act(() => hook.result.current.undo.requestMoveUndo([pageId], "moved to Feb 2", laterUndo));

    const items = hook.result.current.undo.toastItems;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: first?.id, label: "moved to Feb 2" });
    act(() => items[0]?.action?.onClick());
    expect(firstUndo).toHaveBeenCalledTimes(1);
    expect(laterUndo).not.toHaveBeenCalled();
  });

  it("keeps the id for another page's move, whose Undo is its own", async () => {
    const { hook, pageId } = await setup();
    const otherUndo = vi.fn();

    act(() => hook.result.current.undo.requestMoveUndo([pageId], "moved", vi.fn()));
    const [first] = hook.result.current.undo.toastItems;
    act(() => hook.result.current.undo.requestMoveUndo(["other"], "other moved", otherUndo));

    const [item] = hook.result.current.undo.toastItems;
    expect(item?.id).toBe(first?.id);
    act(() => item?.action?.onClick());
    expect(otherUndo).toHaveBeenCalledTimes(1);
  });
});
