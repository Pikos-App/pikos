import type { Folder, Page } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, waitFor } from "@testing-library/react";
import { format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useActiveSortMode } from "@/features/pages/hooks/useActiveSortMode";
import { useCalendarDnD } from "@/shared/context/CalendarDnDContext";
import { useSelection } from "@/shared/context/SelectionContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useCachedViews } from "@/shared/viewCache/useCachedView";
import { renderHookWithProviders } from "@/test/renderWithProviders";
import { usePagesNow } from "@/test/usePagesNow";

import { useThreePanelDnD } from "./useThreePanelDnD";

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function useShownList(viewId: string): string[] {
  const lists = useCachedViews(viewId, useActiveSortMode(), []);
  return lists?.views[0]?.pages.map((p) => p.id) ?? [];
}

function setup() {
  return renderHookWithProviders(() => {
    const ui = useUI();
    const selection = useSelection();
    const workspace = useWorkspace();
    const pages = usePagesNow();
    const calendarDnD = useCalendarDnD();
    const dnd = useThreePanelDnD();
    const shownIds = useShownList(ui.activeViewId);
    return { calendarDnD, dnd, pages, selection, shownIds, ui, workspace };
  });
}

async function init(hook: ReturnType<typeof setup>) {
  await act(async () => {
    await hook.result.current.workspace.selectWorkspace();
  });
}

async function waitForShown(hook: ReturnType<typeof setup>, ids: string[]) {
  await waitFor(() => {
    expect(hook.result.current.shownIds).toEqual(ids);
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

async function markSynced(hook: ReturnType<typeof setup>, pageId: string): Promise<void> {
  await act(async () => {
    const storage = hook.result.current.workspace.storage as MockStorageAdapter;
    storage.markPageSynced(pageId, { state: "active" });
    await hook.result.current.workspace.reload();
  });
  await waitFor(() => {
    expect(hook.result.current.pages.pages.find((p) => p.id === pageId)?.scheduleLocked).toBe(true);
  });
}

/** Page writes are queued behind a promise chain, so a no-op assertion made straight
 *  after a drag-end passes whether or not the write was skipped. Drain first. */
async function flushWrites() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Stand in for WeekGrid: register a drop-slot resolver, then move the cursor over it.
 *  The hook reads the slot off its own mousemove listener, not off the drag-end event. */
const CALENDAR_SLOT = "2026-08-10T09:00:00";
function dragOverCalendar(hook: ReturnType<typeof setup>) {
  act(() =>
    hook.result.current.calendarDnD.registerExternalDragUpdater(() => ({ start: CALENDAR_SLOT }))
  );
  act(() => {
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 500, clientY: 300 }));
  });
}

async function makeFolder(hook: ReturnType<typeof setup>, name: string): Promise<Folder> {
  let folder!: Folder;
  await act(async () => {
    folder = await hook.result.current.pages.createFolder({ name });
  });
  return folder;
}

function startEvent(id: string, type: "page" | "folder") {
  return {
    active: { data: { current: { type } }, id },
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragStart"]>[0];
}

function endEventOnPage(activeId: string, overId: string) {
  return {
    active: { data: { current: { type: "page" } }, id: activeId },
    over: { data: { current: { type: "page" } }, id: overId },
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragEnd"]>[0];
}

function endEventOnFolder(activeId: string, overId: string, folderId: string | null) {
  return {
    active: { data: { current: { type: "page" } }, id: activeId },
    over: { data: { current: { folderId, type: "folder" } }, id: overId },
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragEnd"]>[0];
}

/** Calendar drops are decided by the tracked slot, not by `over` — hence the null. */
function endEventOnCalendar(activeId: string) {
  return {
    active: { data: { current: { type: "page" } }, id: activeId },
    over: null,
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragEnd"]>[0];
}

function endEventOnTodayView(activeId: string) {
  return {
    active: { data: { current: { type: "page" } }, id: activeId },
    over: { data: { current: { type: "view-today" } }, id: "today-drop" },
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragEnd"]>[0];
}

function endEventFolderToFolder(activeId: string, overId: string) {
  return {
    active: { data: { current: { type: "folder" } }, id: activeId },
    over: { data: { current: { type: "folder" } }, id: overId },
  } as unknown as Parameters<ReturnType<typeof useThreePanelDnD>["handleDragEnd"]>[0];
}

describe("useThreePanelDnD — handleDragStart", () => {
  it("page drag start populates activePageData and a single-id draggedPageIds", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "P" });

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));

    expect(hook.result.current.dnd.activePageData?.id).toBe(page.id);
    expect(hook.result.current.dnd.draggedPageCount).toBe(1);
  });

  it("folder drag start populates activeFolderData (and clears any drag selection)", async () => {
    const hook = setup();
    await init(hook);
    const f = await makeFolder(hook, "Work");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(f.id, "folder")));

    expect(hook.result.current.dnd.activeFolderData?.id).toBe(f.id);
    expect(hook.result.current.dnd.draggedPageCount).toBe(0);
  });

  it("page drag of a selected item picks up all selected ids in visible order", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });
    const c = await makePage(hook, { folderId: null, title: "C" });

    act(() => {
      hook.result.current.ui.setActiveViewId("inbox");
      hook.result.current.selection.togglePageSelection(b.id);
      hook.result.current.selection.togglePageSelection(c.id);
    });
    await waitForShown(hook, [a.id, b.id, c.id]);

    act(() => hook.result.current.dnd.handleDragStart(startEvent(b.id, "page")));

    expect(hook.result.current.dnd.draggedPageCount).toBe(2);
    void a;
  });

  it("page drag of an unselected item clears selection", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });

    act(() => {
      hook.result.current.selection.togglePageSelection(a.id);
    });
    expect(hook.result.current.selection.selectedPageIds.size).toBeGreaterThan(0);

    act(() => hook.result.current.dnd.handleDragStart(startEvent(b.id, "page")));

    expect(hook.result.current.selection.selectedPageIds.size).toBe(0);
    expect(hook.result.current.dnd.draggedPageCount).toBe(1);
  });
});

describe("useThreePanelDnD — handleDragEnd: list reorder", () => {
  it("page→page in manual mode reorders the visible list", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });
    const c = await makePage(hook, { folderId: null, title: "C" });

    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    await waitForShown(hook, [a.id, b.id, c.id]);
    const moveSpy = vi.spyOn(MockStorageAdapter.prototype, "movePages");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnPage(a.id, c.id)));

    await waitFor(() => {
      expect(moveSpy).toHaveBeenCalledWith([a.id], { after: c.id, before: null });
    });
    await waitForShown(hook, [b.id, c.id, a.id]);
  });

  it("page→page is a no-op when the active view is 'today'", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });

    act(() => hook.result.current.ui.setActiveViewId("today"));
    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderPages");
    const moveSpy = vi.spyOn(MockStorageAdapter.prototype, "movePages");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnPage(a.id, b.id)));

    expect(reorderSpy).not.toHaveBeenCalled();
    expect(moveSpy).not.toHaveBeenCalled();
  });

  it("page→page is a no-op when the active view's sort mode is not manual", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });

    act(() => {
      hook.result.current.ui.setActiveViewId("inbox");
      hook.result.current.ui.setSortMode("inbox", "title");
    });
    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderPages");
    const moveSpy = vi.spyOn(MockStorageAdapter.prototype, "movePages");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnPage(a.id, b.id)));

    expect(reorderSpy).not.toHaveBeenCalled();
    expect(moveSpy).not.toHaveBeenCalled();
  });

  it("active.id === over.id is a no-op", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });

    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderPages");
    const moveSpy = vi.spyOn(MockStorageAdapter.prototype, "movePages");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnPage(a.id, a.id)));

    expect(reorderSpy).not.toHaveBeenCalled();
    expect(moveSpy).not.toHaveBeenCalled();
  });
});

describe("useThreePanelDnD — handleDragEnd: page → folder", () => {
  it("moves the dragged page to the target folder", async () => {
    const hook = setup();
    await init(hook);
    const work = await makeFolder(hook, "Work");
    const page = await makePage(hook, { folderId: null, title: "P" });
    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() =>
      hook.result.current.dnd.handleDragEnd(endEventOnFolder(page.id, "folder-droppable", work.id))
    );

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.folderId).toBe(work.id);
    });
  });

  it("page → 'Inbox' droppable (folderId null) moves to inbox", async () => {
    const hook = setup();
    await init(hook);
    const work = await makeFolder(hook, "Work");
    const page = await makePage(hook, { folderId: work.id, title: "P" });
    act(() => hook.result.current.ui.setActiveViewId(work.id));

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() =>
      hook.result.current.dnd.handleDragEnd(endEventOnFolder(page.id, "inbox-droppable", null))
    );

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.folderId).toBeNull();
    });
  });
});

describe("useThreePanelDnD — handleDragEnd: page → Today view", () => {
  it("replaces the page's schedule with an all-day occurrence for today", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "P" });
    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnTodayView(page.id)));

    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

    await waitFor(() => {
      const updated = hook.result.current.pages.pages.find((p) => p.id === page.id);
      expect(updated?.scheduledStart).toBe(todayStr);
      expect(updated?.scheduledEnd).toBeNull();
    });
  });

  it("replaces the schedule of all selected pages with today", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });

    act(() => {
      hook.result.current.ui.setActiveViewId("inbox");
      hook.result.current.selection.togglePageSelection(a.id);
      hook.result.current.selection.togglePageSelection(b.id);
    });
    await waitForShown(hook, [a.id, b.id]);

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnTodayView(a.id)));

    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

    await waitFor(() => {
      const updatedA = hook.result.current.pages.pages.find((p) => p.id === a.id);
      const updatedB = hook.result.current.pages.pages.find((p) => p.id === b.id);
      expect(updatedA?.scheduledStart).toBe(todayStr);
      expect(updatedB?.scheduledStart).toBe(todayStr);
    });
  });
});

describe("useThreePanelDnD — handleDragEnd: page → all-day strip", () => {
  it("a several-day all-day page keeps its length on the day it lands", async () => {
    const hook = setup();
    await init(hook);
    const trip = await makeFolder(hook, "Trip");
    const page = await makePage(hook, { folderId: trip.id, title: "Conference" });
    await act(async () => {
      await hook.result.current.pages.scheduleOnce(page.id, "2026-08-03", "2026-08-05");
    });
    act(() => hook.result.current.ui.setActiveViewId(trip.id));
    await waitForShown(hook, [page.id]);

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() =>
      hook.result.current.calendarDnD.registerExternalDragUpdater(() => ({ start: "2026-08-10" }))
    );
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 500, clientY: 100 }));
    });
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnCalendar(page.id)));

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)).toMatchObject({
        scheduledEnd: "2026-08-12",
        scheduledStart: "2026-08-10",
      });
    });
  });
});

describe("useThreePanelDnD — handleDragEnd: page → a month day", () => {
  async function dropOnMonthDay(hook: ReturnType<typeof setup>, pageId: string, day: string) {
    act(() => hook.result.current.dnd.handleDragStart(startEvent(pageId, "page")));
    act(() => hook.result.current.calendarDnD.registerExternalDragUpdater(() => ({ day })));
    act(() => {
      window.dispatchEvent(new MouseEvent("mousemove", { clientX: 500, clientY: 300 }));
    });
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnCalendar(pageId)));
    await flushWrites();
  }

  it("a timed page keeps its time and length on the day it lands", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "Dentist" });
    await act(async () => {
      await hook.result.current.pages.scheduleOnce(
        page.id,
        "2026-08-03T09:00:00",
        "2026-08-03T10:30:00"
      );
    });
    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    await dropOnMonthDay(hook, page.id, "2026-08-12");

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)).toMatchObject({
        scheduledEnd: "2026-08-12T10:30:00",
        scheduledStart: "2026-08-12T09:00:00",
      });
    });
  });

  it("several pages each keep their own time on the day, with no stagger", async () => {
    const hook = setup();
    await init(hook);
    const a = await makePage(hook, { folderId: null, title: "A" });
    const b = await makePage(hook, { folderId: null, title: "B" });
    await act(async () => {
      await hook.result.current.pages.scheduleOnce(a.id, "2026-08-03T09:00:00");
      await hook.result.current.pages.scheduleOnce(b.id, "2026-08-04", "2026-08-06");
    });
    act(() => {
      hook.result.current.ui.setActiveViewId("inbox");
      hook.result.current.selection.togglePageSelection(a.id);
      hook.result.current.selection.togglePageSelection(b.id);
    });

    await dropOnMonthDay(hook, a.id, "2026-08-20");

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === a.id)).toMatchObject({
        scheduledStart: "2026-08-20T09:00:00",
      });
      expect(hook.result.current.pages.pages.find((p) => p.id === b.id)).toMatchObject({
        scheduledEnd: "2026-08-22",
        scheduledStart: "2026-08-20",
      });
    });
  });

  it("an undated page lands all-day on the day", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "Call mum" });
    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    await dropOnMonthDay(hook, page.id, "2026-08-12");

    await waitFor(() => {
      const moved = hook.result.current.pages.pages.find((p) => p.id === page.id);
      expect(moved?.scheduledStart).toBe("2026-08-12");
      expect(moved?.scheduledEnd ?? null).toBeNull();
    });
  });
});

describe("useThreePanelDnD — schedule-locked (synced) pages", () => {
  // Positive control for the locked case below: without it, a broken mousemove
  // harness would make "never writes a schedule" pass for the wrong reason.
  it("a calendar drop on a native page schedules it at the tracked slot", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "Write spec" });
    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    const createSpy = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    dragOverCalendar(hook);
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnCalendar(page.id)));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({ pageId: page.id, scheduledStart: CALENDAR_SLOT })
      );
    });
  });

  it("a calendar drop on a locked page never writes a schedule", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "Standup" });
    await markSynced(hook, page.id);
    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    const createSpy = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    dragOverCalendar(hook);
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnCalendar(page.id)));
    await flushWrites();

    expect(createSpy).not.toHaveBeenCalled();
  });

  it("a Today-nav drop on a locked page never writes a schedule", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "Standup" });
    await markSynced(hook, page.id);
    act(() => hook.result.current.ui.setActiveViewId("inbox"));
    const createSpy = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnTodayView(page.id)));
    await flushWrites();

    expect(createSpy).not.toHaveBeenCalled();
  });

  it("a folder drop on a locked page leaves it in its calendar folder", async () => {
    const hook = setup();
    await init(hook);
    const work = await makeFolder(hook, "Work");
    const page = await makePage(hook, { folderId: null, title: "Standup" });
    await markSynced(hook, page.id);
    act(() => hook.result.current.ui.setActiveViewId("inbox"));

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    act(() =>
      hook.result.current.dnd.handleDragEnd(endEventOnFolder(page.id, "folder-droppable", work.id))
    );

    await waitFor(() => {
      expect(hook.result.current.pages.pages.find((p) => p.id === page.id)?.folderId).toBeNull();
    });
  });

  it("a multi-drag schedules the unlocked pages and skips the locked one", async () => {
    const hook = setup();
    await init(hook);
    const locked = await makePage(hook, { folderId: null, title: "Standup" });
    const free = await makePage(hook, { folderId: null, title: "Write spec" });
    await markSynced(hook, locked.id);

    act(() => {
      hook.result.current.ui.setActiveViewId("inbox");
      hook.result.current.selection.togglePageSelection(locked.id);
      hook.result.current.selection.togglePageSelection(free.id);
    });
    const createSpy = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(free.id, "page")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventOnTodayView(free.id)));

    const todayStr = format(new Date(), "yyyy-MM-dd");
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({ pageId: free.id, scheduledStart: todayStr })
      );
    });
    expect(createSpy).toHaveBeenCalledTimes(1);
  });
});

describe("useThreePanelDnD — handleDragEnd: folder → folder", () => {
  it("reorders folders via reorderFolders", async () => {
    const hook = setup();
    await init(hook);
    const a = await makeFolder(hook, "A");
    const b = await makeFolder(hook, "B");
    const c = await makeFolder(hook, "C");

    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderFolders");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "folder")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventFolderToFolder(a.id, c.id)));

    await waitFor(() => {
      expect(reorderSpy).toHaveBeenCalledWith([b.id, c.id, a.id]);
    });
  });

  it("folder → same folder: no reorder call", async () => {
    const hook = setup();
    await init(hook);
    const a = await makeFolder(hook, "A");

    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderFolders");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(a.id, "folder")));
    act(() => hook.result.current.dnd.handleDragEnd(endEventFolderToFolder(a.id, a.id)));

    expect(reorderSpy).not.toHaveBeenCalled();
  });
});

describe("useThreePanelDnD — handleDragCancel", () => {
  it("clears active drag state without writing", async () => {
    const hook = setup();
    await init(hook);
    const page = await makePage(hook, { folderId: null, title: "P" });
    const reorderSpy = vi.spyOn(MockStorageAdapter.prototype, "reorderPages");
    const moveSpy = vi.spyOn(MockStorageAdapter.prototype, "movePages");

    act(() => hook.result.current.dnd.handleDragStart(startEvent(page.id, "page")));
    expect(hook.result.current.dnd.activePageData?.id).toBe(page.id);

    act(() => hook.result.current.dnd.handleDragCancel());
    expect(hook.result.current.dnd.activePageData).toBeNull();
    expect(hook.result.current.dnd.draggedPageCount).toBe(0);
    expect(reorderSpy).not.toHaveBeenCalled();
    expect(moveSpy).not.toHaveBeenCalled();
  });
});
