import type { Page, PageSummary } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, waitFor } from "@testing-library/react";
import { format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderHookWithProviders } from "@/test/renderWithProviders";
import { usePagesNow } from "@/test/usePagesNow";

import { usePageList } from "./usePageList";

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function setup() {
  return renderHookWithProviders(() => {
    const ui = useUI();
    const undo = useUndoDelete();
    const workspace = useWorkspace();
    const pages = usePagesNow();
    const pageList = usePageList();
    return { pageList, pages, ui, undo, workspace };
  });
}

async function init(hook: ReturnType<typeof setup>) {
  await act(async () => {
    await hook.result.current.workspace.selectWorkspace();
  });
}

async function makePage(
  hook: ReturnType<typeof setup>,
  opts: { title: string; folderId?: string | null }
): Promise<Page> {
  let page!: Page;
  await act(async () => {
    page = await hook.result.current.pages.createPage(opts);
  });
  return page;
}

describe("usePageList — visible pages", () => {
  it("inbox view: includes folderless pages, excludes folder pages", async () => {
    const hook = setup();
    await init(hook);

    let folder!: { id: string };
    await act(async () => {
      folder = await hook.result.current.pages.createFolder({ name: "Work" });
    });

    const inbox1 = await makePage(hook, { folderId: null, title: "I1" });
    const inbox2 = await makePage(hook, { folderId: null, title: "I2" });
    await makePage(hook, { folderId: folder.id, title: "F1" });

    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    const ids = hook.result.current.pageList.visiblePages.map((p) => p.id).sort();
    expect(ids).toEqual([inbox1.id, inbox2.id].sort());
  });

  it("folder view: only that folder's pages", async () => {
    const hook = setup();
    await init(hook);

    let workFolder!: { id: string };
    let homeFolder!: { id: string };
    await act(async () => {
      workFolder = await hook.result.current.pages.createFolder({ name: "Work" });
      homeFolder = await hook.result.current.pages.createFolder({ name: "Home" });
    });

    const w = await makePage(hook, { folderId: workFolder.id, title: "W" });
    await makePage(hook, { folderId: homeFolder.id, title: "H" });
    await makePage(hook, { folderId: null, title: "I" });

    act(() => hook.result.current.ui.setActiveViewId(workFolder.id));

    await waitFor(() => {
      const ids = hook.result.current.pageList.visiblePages.map((p) => p.id);
      expect(ids).toEqual([w.id]);
    });
  });

  it("today view: skips the sortPages step (visible filter is applied as-is)", async () => {
    // Freeze the clock: `format(new Date(), ...)` and the `today` view's `localToday()` are read at
    // different moments, so a run across local midnight would flake. `shouldAdvanceTime` keeps real
    // setTimeouts in the render path firing; pure fake timers would deadlock waitFor.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    try {
      const hook = setup();
      await init(hook);

      const today = format(new Date(), "yyyy-MM-dd");

      const a = await makePage(hook, { folderId: null, title: "A" });
      const b = await makePage(hook, { folderId: null, title: "B" });
      await act(async () => {
        await hook.result.current.pages.scheduleOnce(b.id, today);
        await hook.result.current.pages.scheduleOnce(a.id, today);
      });

      act(() => hook.result.current.ui.setActiveViewId("today"));

      await waitFor(() => {
        expect(hook.result.current.pageList.visiblePages).toHaveLength(2);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("today view: shows nothing until the series heads are held, then the whole list", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    try {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- re-invoked with .call(this) below
      const real = MockStorageAdapter.prototype.listSeriesHeads;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.spyOn(MockStorageAdapter.prototype, "listSeriesHeads").mockImplementation(async function (
        this: MockStorageAdapter,
        ...args
      ) {
        await held;
        return real.apply(this, args);
      });
      const hook = setup();
      await init(hook);
      const a = await makePage(hook, { folderId: null, title: "A" });
      await act(async () => {
        await hook.result.current.pages.scheduleOnce(a.id, "2026-06-15");
      });
      act(() => hook.result.current.ui.setActiveViewId("today"));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      expect(hook.result.current.pageList.visiblePages).toHaveLength(0);

      await act(async () => {
        release();
        await held;
      });
      await waitFor(() => {
        expect(hook.result.current.pageList.visiblePages).toHaveLength(1);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // A synced head only advances when someone ticks it, and nobody ticks a
  // meeting — so without the swap this series shows as weeks overdue and its
  // occurrence for today reaches no list at all.
  async function seedLapsedSyncedSeries(hook: ReturnType<typeof setup>) {
    const page = await makePage(hook, { title: "Standup" });
    await act(async () => {
      await hook.result.current.pages.scheduleOnce(page.id, "2026-06-01T09:00:00");
      await hook.result.current.pages.createRecurrence({
        pageId: page.id,
        rrule: "FREQ=DAILY",
        scheduledStart: "2026-06-01T09:00:00",
        timezone: "America/New_York",
      });
    });
    await act(async () => {
      const storage = hook.result.current.workspace.storage as MockStorageAdapter;
      storage.markPageSynced(page.id, { state: "active", syncedSince: "2026-06-01" });
      await hook.result.current.workspace.reload();
    });
    act(() => hook.result.current.ui.setActiveViewId("today"));
    return page;
  }

  it("today view: a lapsed synced series lists at today's occurrence, not its head", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    try {
      const hook = setup();
      await init(hook);
      const page = await seedLapsedSyncedSeries(hook);

      await waitFor(() => {
        const row = hook.result.current.pageList.visiblePages.find((p) => p.id === page.id);
        expect(row?.scheduledStart).toBe("2026-06-15T09:00:00");
      });
      expect(hook.result.current.pageList.visiblePages).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("today view: ticking that row completes today, not the stale head date", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0));
    try {
      const hook = setup();
      await init(hook);
      const page = await seedLapsedSyncedSeries(hook);
      await waitFor(() => {
        const row = hook.result.current.pageList.visiblePages.find((p) => p.id === page.id);
        expect(row?.scheduledStart).toBe("2026-06-15T09:00:00");
      });

      await act(async () => {
        hook.result.current.pageList.handleToggleStatus(page.id, "not_started");
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        const series = hook.result.current.pages.pages.find((p) => p.id === page.id);
        expect(Object.keys(series?.completedOccurrences ?? {})).toEqual(["2026-06-15"]);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("filters out pages pending undo deletion", async () => {
    const hook = setup();
    await init(hook);

    const a = await makePage(hook, { folderId: null, title: "Keep" });
    const b = await makePage(hook, { folderId: null, title: "Remove" });

    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    expect(hook.result.current.pageList.visiblePages).toHaveLength(2);

    act(() => hook.result.current.pageList.handleDeleteRequest(b));

    expect(hook.result.current.pageList.visiblePages.map((p) => p.id)).toEqual([a.id]);
  });
});

describe("usePageList — handleToggleStatus", () => {
  it("non-recurring page → flips status to done with completedAt timestamp", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Plain" });

    act(() => hook.result.current.pageList.handleToggleStatus(page.id, "not_started"));

    await waitFor(() => {
      const updated = hook.result.current.pages.pages.find((p) => p.id === page.id);
      expect(updated?.status).toBe("done");
      expect(updated?.completedAt).toBeTruthy();
    });
  });

  it("done page → flips back to not_started, clears completedAt", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Plain" });

    act(() => hook.result.current.pageList.handleToggleStatus(page.id, "not_started"));
    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.status).toBe("done");
    });

    act(() => hook.result.current.pageList.handleToggleStatus(page.id, "done"));
    await waitFor(() => {
      const updated = hook.result.current.pages.pages.find((p) => p.id === page.id);
      expect(updated?.status).toBe("not_started");
      expect(updated?.completedAt).toBeNull();
    });
  });

  it("recurring page → routes through requestRecurringComplete instead of writing status", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Recurring" });

    await act(async () => {
      await hook.result.current.pages.scheduleOnce(page.id, "2099-01-05T09:00:00");
      await hook.result.current.pages.createRecurrence({
        pageId: page.id,
        rrule: "FREQ=WEEKLY;BYDAY=MO",
        scheduledStart: "2099-01-05T09:00:00",
        timezone: "America/New_York",
      });
    });

    await act(async () => {
      hook.result.current.pageList.handleToggleStatus(page.id, "not_started");
      await Promise.resolve();
      await Promise.resolve();
    });

    const updated = hook.result.current.pages.pages.find((p) => p.id === page.id);
    expect(updated?.status).toBe("not_started");
  });

  it("un-checking a done recurring head rewinds the last occurrence, not a plain flip", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Recurring" });

    await act(async () => {
      await hook.result.current.pages.scheduleOnce(page.id, "2099-01-05T09:00:00");
      await hook.result.current.pages.createRecurrence({
        pageId: page.id,
        rrule: "FREQ=WEEKLY;BYDAY=MO",
        scheduledStart: "2099-01-05T09:00:00",
        timezone: "America/New_York",
      });
    });
    await act(async () => {
      await hook.result.current.pages.completeRecurringPage(page.id);
    });

    const uncompleteSpy = vi.spyOn(MockStorageAdapter.prototype, "uncompleteRecurringOccurrence");

    await act(async () => {
      hook.result.current.pageList.handleToggleStatus(page.id, "done");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(uncompleteSpy).toHaveBeenCalledWith(
      expect.objectContaining({ occurrenceDate: "2099-01-05", pageId: page.id })
    );
  });
});

describe("usePageList — handlers", () => {
  it("handleRenameCommit writes the title and clears renamingId", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Old" });

    act(() => hook.result.current.pageList.setRenamingId(page.id));
    expect(hook.result.current.pageList.renamingId).toBe(page.id);

    act(() => hook.result.current.pageList.handleRenameCommit(page.id, "New"));

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.title).toBe("New");
    });
    expect(hook.result.current.pageList.renamingId).toBeNull();
  });

  it("handleRenameCancel clears renamingId without writing", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Original" });

    act(() => hook.result.current.pageList.setRenamingId(page.id));
    act(() => hook.result.current.pageList.handleRenameCancel());

    expect(hook.result.current.pageList.renamingId).toBeNull();
    expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.title).toBe("Original");
  });

  it("handleSelectPage(null) clears the active page", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "P" });

    act(() => hook.result.current.ui.setActivePage(page.id));
    expect(hook.result.current.pageList.activePage?.id).toBe(page.id);

    act(() => hook.result.current.pageList.handleSelectPage(null));
    expect(hook.result.current.pageList.activePage).toBeNull();
  });

  it("handleSelectPage(page) opens the page in the editor", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "P" });

    act(() => hook.result.current.pageList.handleSelectPage(page));

    expect(hook.result.current.ui.activePageId).toBe(page.id);
    expect(hook.result.current.ui.rightPanel).toBe("editor");
  });

  it("handleDeleteRequest queues an undo toast", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Bye" });

    act(() => hook.result.current.pageList.handleDeleteRequest(page));

    expect(hook.result.current.undo.toastItems.length).toBeGreaterThan(0);
  });

  it("handleRenameChange writes each keystroke's title and keeps the rename open", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Old" });

    act(() => hook.result.current.pageList.setRenamingId(page.id));
    act(() => hook.result.current.pageList.handleRenameChange(page.id, "Ne"));

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.title).toBe("Ne");
    });
    expect(hook.result.current.pageList.renamingId).toBe(page.id);
  });
});

describe("usePageList — requestDeleteMany", () => {
  async function repeating(hook: ReturnType<typeof setup>, title: string): Promise<PageSummary> {
    const page = await makePage(hook, { title });
    await act(async () => {
      await hook.result.current.pages.scheduleOnce(page.id, "2099-01-05T09:00:00");
      await hook.result.current.pages.createRecurrence({
        pageId: page.id,
        rrule: "FREQ=WEEKLY;BYDAY=MO",
        scheduledStart: "2099-01-05T09:00:00",
        timezone: "America/New_York",
      });
    });
    return hook.result.current.pages.pages.find((p) => p.id === page.id)!;
  }

  it("one repeating page asks which dates before deleting anything", async () => {
    const hook = setup();
    await init(hook);
    const page = await repeating(hook, "Weekly");

    act(() => hook.result.current.pageList.requestDeleteMany([page], 1));

    expect(hook.result.current.pageList.deletingSeries?.id).toBe(page.id);
    expect(hook.result.current.undo.toastItems).toHaveLength(0);
  });

  it("several pages, a repeating one among them, go to the trash together without asking", async () => {
    const hook = setup();
    await init(hook);
    const weekly = await repeating(hook, "Weekly");
    const plain = await makePage(hook, { title: "Plain" });

    act(() => hook.result.current.pageList.requestDeleteMany([weekly, plain], 2));

    expect(hook.result.current.pageList.deletingSeries).toBeNull();
    expect(hook.result.current.undo.toastItems).toHaveLength(1);
    expect(hook.result.current.undo.hiddenIds.has(weekly.id)).toBe(true);
    expect(hook.result.current.undo.hiddenIds.has(plain.id)).toBe(true);
  });

  it("one plain page goes straight to the trash", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { title: "Plain" });

    act(() => hook.result.current.pageList.requestDeleteMany([page], 1));

    expect(hook.result.current.pageList.deletingSeries).toBeNull();
    expect(hook.result.current.undo.hiddenIds.has(page.id)).toBe(true);
  });
});
