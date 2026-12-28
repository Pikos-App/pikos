import { MockStorageAdapter } from "@pikos/core/testing";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ImportBatchInput, ImportBatchItem } from "@/features/import/types";
import { useImportBatch } from "@/shared/context/ImportContext";
import { usePages } from "@/shared/context/PagesContext";
import { useViewCacheController, useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderHookWithProviders } from "@/test/renderWithProviders";

async function setup() {
  const hook = renderHookWithProviders(() => ({
    ...useWorkspace(),
    ...usePages(),
    ...useImportBatch(),
    viewCache: useViewCacheController()!,
  }));

  await act(async () => {
    await hook.result.current.selectWorkspace();
  });

  return { hook };
}

function item(overrides: Partial<ImportBatchItem> = {}): ImportBatchItem {
  return {
    completedAt: null,
    content: "<p>body</p>",
    createdAt: null,
    folderKey: null,
    id: crypto.randomUUID(),
    importPath: null,
    priority: 0,
    reminderMinutes: [],
    rrule: null,
    scheduledEnd: null,
    scheduledStart: null,
    sourceId: null,
    sourceParentId: null,
    status: "not_started",
    subtitle: null,
    tags: [],
    title: "Imported",
    updatedAt: null,
    ...overrides,
  };
}

function batch(overrides: Partial<ImportBatchInput> = {}): ImportBatchInput {
  return { folders: [], pages: [], source: "ticktick", ...overrides };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("importBatch", () => {
  it("creates new folders and pages, returning their IDs", async () => {
    const { hook } = await setup();

    let result!: Awaited<ReturnType<typeof hook.result.current.importBatch>>;
    await act(async () => {
      result = await hook.result.current.importBatch(
        batch({
          folders: [{ key: "f1", name: "Work" }],
          pages: [item({ folderKey: "f1", tags: ["errands"], title: "Task A" })],
        })
      );
    });

    expect(result.folderIds).toHaveLength(1);
    expect(result.pageIds).toHaveLength(1);
    const [imported] = await hook.result.current.viewCache.rows(result.pageIds);
    expect(imported?.title).toBe("Task A");
    expect(imported?.tags).toEqual(["errands"]);
  });

  it("keeps an imported page's completed and modified times", async () => {
    const { hook } = await setup();

    let result!: Awaited<ReturnType<typeof hook.result.current.importBatch>>;
    await act(async () => {
      result = await hook.result.current.importBatch(
        batch({
          pages: [
            item({
              completedAt: "2026-01-02T10:00:00.000Z",
              status: "done",
              updatedAt: "2026-01-03T11:00:00.000Z",
            }),
          ],
        })
      );
    });

    const imported = await hook.result.current.storage!.getPage(result.pageIds[0]!);
    expect(imported?.completedAt).toBe("2026-01-02T10:00:00.000Z");
    expect(imported?.updatedAt).toBe("2026-01-03T11:00:00.000Z");
  });

  it("reuses an existing folder by name instead of creating a duplicate", async () => {
    const { hook } = await setup();
    await act(async () => {
      await hook.result.current.createFolder({ name: "Work" });
    });
    const createFolder = vi.spyOn(MockStorageAdapter.prototype, "createFolder");

    let result!: Awaited<ReturnType<typeof hook.result.current.importBatch>>;
    await act(async () => {
      result = await hook.result.current.importBatch(
        batch({
          folders: [{ key: "f1", name: "Work" }],
          pages: [item({ folderKey: "f1" })],
        })
      );
    });

    expect(createFolder).not.toHaveBeenCalled();
    expect(result.folderIds).toHaveLength(0);
  });

  it("imports into a sibling folder when the name collides with a calendar", async () => {
    const { hook } = await setup();
    const adapter = hook.result.current.storage!;
    const account = await act(async () =>
      adapter.connectCaldavAccount({ baseUrl: "", password: "", username: "Mock" })
    );
    const calendar = account.calendars.find((c) => c.displayName === "Personal")!;
    const enabled = await act(async () => adapter.toggleSyncCalendar(calendar.id, true, null));
    await act(async () => {
      await hook.result.current.reload();
    });

    let result!: Awaited<ReturnType<typeof hook.result.current.importBatch>>;
    await act(async () => {
      result = await hook.result.current.importBatch(
        batch({
          folders: [{ key: "f1", name: "Personal" }],
          pages: [item({ folderKey: "f1", title: "A" }), item({ folderKey: "f1", title: "B" })],
        })
      );
    });

    expect(result.folderIds).toHaveLength(1);
    expect(result.folderIds[0]).not.toBe(enabled.folderId);
    const imported = await hook.result.current.viewCache.rows(result.pageIds);
    expect(imported.map((p) => p.folderId)).toEqual([result.folderIds[0], result.folderIds[0]]);
  });

  it("creates schedule, recurrence rule, and reminders for a recurring page", async () => {
    const { hook } = await setup();
    const createSchedule = vi.spyOn(MockStorageAdapter.prototype, "createPageSchedule");
    const createRule = vi.spyOn(MockStorageAdapter.prototype, "createRecurrenceRule");
    const createReminder = vi.spyOn(MockStorageAdapter.prototype, "createPageReminder");

    await act(async () => {
      await hook.result.current.importBatch(
        batch({
          pages: [
            item({
              reminderMinutes: [10, 30],
              rrule: "FREQ=DAILY",
              scheduledEnd: "2026-06-10T10:00:00.000Z",
              scheduledStart: "2026-06-10T09:00:00.000Z",
            }),
          ],
        })
      );
    });

    expect(createSchedule).toHaveBeenCalledOnce();
    expect(createRule).toHaveBeenCalledOnce();
    expect(createReminder).toHaveBeenCalledTimes(2);
  });

  it("links a child page to its parent via sourceParentId", async () => {
    const { hook } = await setup();
    const updatePage = vi.spyOn(MockStorageAdapter.prototype, "updatePage");

    let result!: Awaited<ReturnType<typeof hook.result.current.importBatch>>;
    await act(async () => {
      result = await hook.result.current.importBatch(
        batch({
          pages: [
            item({ sourceId: "src-parent", title: "Parent" }),
            item({ sourceParentId: "src-parent", title: "Child" }),
          ],
        })
      );
    });

    const [parentId, childId] = result.pageIds;
    expect(updatePage).toHaveBeenCalledOnce();
    expect(updatePage).toHaveBeenCalledWith(childId, { parentId });
  });
});

describe("last import result", () => {
  it("records the last import and clears it on demand", async () => {
    const { hook } = await setup();

    await act(async () => {
      await hook.result.current.importBatch(
        batch({
          folders: [{ key: "f1", name: "Work" }],
          pages: [item({ folderKey: "f1" }), item()],
        })
      );
    });

    expect(hook.result.current.lastImportResult).toMatchObject({
      folderCount: 1,
      hasInboxPages: true,
      pageCount: 2,
      source: "ticktick",
    });

    act(() => {
      hook.result.current.clearLastImport();
    });
    expect(hook.result.current.lastImportResult).toBeNull();
  });

  it("counts a folder that was already there, and leads to the one most pages went into", async () => {
    const { hook } = await setup();
    let work!: { id: string };
    await act(async () => {
      work = await hook.result.current.createFolder({ name: "Work" });
    });

    await act(async () => {
      await hook.result.current.importBatch(
        batch({
          folders: [
            { key: "home", name: "Home" },
            { key: "work", name: "Work" },
            { key: "empty", name: "Empty" },
          ],
          pages: [
            item({ folderKey: "home" }),
            item({ folderKey: "work" }),
            item({ folderKey: "work" }),
          ],
        })
      );
    });

    expect(hook.result.current.lastImportResult).toMatchObject({
      destination: { kind: "view", name: "Work", viewId: work.id },
      folderCount: 2,
      hasInboxPages: false,
    });
  });

  it("leads to this week when any page has a date, and to Inbox when nothing has a folder", async () => {
    const { hook } = await setup();
    const destinationOf = async (pages: ImportBatchItem[]) => {
      await act(async () => {
        await hook.result.current.importBatch(batch({ pages }));
      });
      return hook.result.current.lastImportResult?.destination;
    };

    expect(await destinationOf([item(), item({ scheduledStart: "2026-06-10" })])).toEqual({
      kind: "week",
    });
    expect(await destinationOf([item()])).toEqual({
      kind: "view",
      name: "Inbox",
      viewId: "inbox",
    });
  });

  it("soft-deletes every imported page and folder on undo", async () => {
    const { hook } = await setup();
    const deletePage = vi.spyOn(MockStorageAdapter.prototype, "softDeletePage");
    const deleteFolder = vi.spyOn(MockStorageAdapter.prototype, "softDeleteFolder");

    await act(async () => {
      await hook.result.current.importBatch(
        batch({ folders: [{ key: "f1", name: "Work" }], pages: [item(), item()] })
      );
    });
    await act(async () => {
      await hook.result.current.undoLastImport();
    });

    expect(deletePage).toHaveBeenCalledTimes(2);
    expect(deleteFolder).toHaveBeenCalledTimes(1);
    expect(hook.result.current.lastImportResult).toBeNull();
  });

  it("undo is a no-op when there is nothing to undo", async () => {
    const { hook } = await setup();
    const deletePage = vi.spyOn(MockStorageAdapter.prototype, "softDeletePage");

    await act(async () => {
      await hook.result.current.undoLastImport();
    });

    expect(deletePage).not.toHaveBeenCalled();
  });
});

describe("useImportBatch", () => {
  it("throws when used outside <ImportProvider>", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => useImportBatch())).toThrow(
      /useImportBatch must be used within <ImportProvider>/
    );
  });
});
