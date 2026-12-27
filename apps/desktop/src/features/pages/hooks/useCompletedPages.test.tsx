import type { Page, PageSummary } from "@pikos/core";
import { nowLocalISO } from "@pikos/core";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { usePages } from "@/shared/context/PagesContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useCompletedPages } from "./useCompletedPages";

async function setup(initialViewId = "inbox") {
  const hook = renderHookWithProviders(
    ({ viewId }: { viewId: string }) => ({
      completed: useCompletedPages(viewId),
      pages: usePages(),
      workspace: useWorkspace(),
    }),
    { initialProps: { viewId: initialViewId } }
  );
  await act(async () => {
    await hook.result.current.workspace.selectWorkspace();
  });
  return hook;
}

function fixtureDonePage(overrides: {
  id: string;
  folderId?: string | null;
  completedAt: string;
}): PageSummary {
  return {
    completedAt: overrides.completedAt,
    createdAt: overrides.completedAt,
    detachIsReversible: false,
    folderId: overrides.folderId ?? null,
    id: overrides.id,
    isRecurring: false,
    priority: 0,
    scheduleLocked: false,
    sortOrder: 0,
    status: "done",
    tags: [],
    title: `Fixture ${overrides.id}`,
    updatedAt: overrides.completedAt,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("useCompletedPages — calendar isolation", () => {
  it("a page merged with an old completedAt stays hidden from the derived list", async () => {
    const hook = await setup("inbox");

    await act(async () => {
      hook.result.current.pages.mergePages([
        fixtureDonePage({
          completedAt: "2025-06-01T10:00:00",
          folderId: null,
          id: "calendar-loaded",
        }),
      ]);
      await Promise.resolve();
    });

    expect(hook.result.current.completed.completedPages).toHaveLength(0);
  });
});

describe("useCompletedPages — session gate", () => {
  it("an optimistic status toggle surfaces the page without calling onExpand", async () => {
    const hook = await setup("inbox");

    let page!: Page;
    await act(async () => {
      page = await hook.result.current.pages.createPage({ title: "Quick win" });
    });

    await act(async () => {
      hook.result.current.pages.updatePage(page.id, {
        completedAt: nowLocalISO(),
        status: "done",
      });
      await Promise.resolve();
    });

    const result = hook.result.current.completed.completedPages;
    expect(result.map((p) => p.id)).toEqual([page.id]);
  });
});

describe("useCompletedPages — pagination", () => {
  it("onExpand surfaces historical completions that the session gate would exclude", async () => {
    const hook = await setup("inbox");
    const storage = hook.result.current.workspace.storage;
    if (!storage) throw new Error("storage should be available after selectWorkspace");

    let a!: Page, b!: Page;
    await act(async () => {
      a = await storage.createPage({
        content: "",
        folderId: null,
        priority: 0,
        status: "done",
        subtitle: null,
        tags: [],
        title: "Historical A",
      });
      await storage.updatePage(a.id, { completedAt: "2025-01-01T00:00:00" });
      b = await storage.createPage({
        content: "",
        folderId: null,
        priority: 0,
        status: "done",
        subtitle: null,
        tags: [],
        title: "Historical B",
      });
      await storage.updatePage(b.id, { completedAt: "2025-02-01T00:00:00" });
    });

    expect(hook.result.current.completed.completedPages).toHaveLength(0);

    await act(async () => {
      await hook.result.current.completed.onExpand();
    });

    const ids = hook.result.current.completed.completedPages.map((p) => p.id);
    expect(new Set(ids)).toEqual(new Set([a.id, b.id]));
  });

  it("loadMore appends the next batch to the first and stops offering more at the end", async () => {
    const hook = await setup("inbox");
    const storage = hook.result.current.workspace.storage;
    if (!storage) throw new Error("storage should be available after selectWorkspace");

    const created: string[] = [];
    await act(async () => {
      for (let i = 1; i <= 25; i++) {
        const page = await storage.createPage({
          content: "",
          folderId: null,
          priority: 0,
          status: "done",
          subtitle: null,
          tags: [],
          title: `Historical ${i}`,
        });
        await storage.updatePage(page.id, {
          completedAt: `2025-01-${String(i).padStart(2, "0")}T00:00:00`,
        });
        created.push(page.id);
      }
    });

    await act(async () => {
      await hook.result.current.completed.onExpand();
    });
    expect(hook.result.current.completed.completedPages).toHaveLength(20);
    expect(hook.result.current.completed.hasMore).toBe(true);

    await act(async () => {
      await hook.result.current.completed.loadMore();
    });
    const ids = hook.result.current.completed.completedPages.map((p) => p.id);
    expect(new Set(ids)).toEqual(new Set(created));
    expect(hook.result.current.completed.hasMore).toBe(false);
  });
});

describe("useCompletedPages — skipped pages", () => {
  it("lists a skipped page without counting it as done", async () => {
    const hook = await setup("inbox");
    const statuses = ["done", "skipped"] as const;

    await act(async () => {
      for (const status of statuses) {
        const page = await hook.result.current.pages.createPage({ folderId: null, title: status });
        hook.result.current.pages.updatePage(page.id, { completedAt: nowLocalISO(), status });
      }
    });

    const { completedPages, total } = hook.result.current.completed;
    expect(new Set(completedPages.map((p) => p.title))).toEqual(new Set(statuses));
    expect(total).toBe(1);
  });
});

describe("useCompletedPages — per-view isolation", () => {
  it("a page completed in folder A does not appear in folder B's Completed list", async () => {
    const hook = await setup("folder-a");

    let pageInA!: Page;
    await act(async () => {
      pageInA = await hook.result.current.pages.createPage({
        folderId: "folder-a",
        title: "A's page",
      });
    });

    await act(async () => {
      hook.result.current.pages.updatePage(pageInA.id, {
        completedAt: nowLocalISO(),
        status: "done",
      });
      await Promise.resolve();
    });

    expect(hook.result.current.completed.completedPages.map((p) => p.id)).toEqual([pageInA.id]);

    hook.rerender({ viewId: "folder-b" });

    expect(hook.result.current.completed.completedPages).toHaveLength(0);
  });
});
