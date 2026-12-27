import type { PageSummary } from "@pikos/core";
import { formatDateOnly } from "@pikos/core";
import { MockStorageAdapter } from "@pikos/core/testing";
import { act, waitFor } from "@testing-library/react";
import { addDays, startOfDay } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { subscribeNotices } from "@/shared/events/noticeBus";
import { renderHookWithProviders } from "@/test/renderWithProviders";
import { usePagesNow } from "@/test/usePagesNow";

import { usePageRowActions } from "./usePageRowActions";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

async function setup() {
  const hook = renderHookWithProviders(() => ({
    actions: usePageRowActions(),
    pages: usePagesNow(),
    undo: useUndoDelete(),
    workspace: useWorkspace(),
  }));
  await act(async () => {
    await hook.result.current.workspace.selectWorkspace();
  });

  return hook;
}

type Hook = Awaited<ReturnType<typeof setup>>;

function pageNow(hook: Hook, id: string): PageSummary {
  const page = hook.result.current.pages.pages.find((p) => p.id === id);
  if (!page) throw new Error(`page ${id} isn't loaded`);
  return page;
}

function pressUndo(hook: Hook, label: string) {
  const toast = hook.result.current.undo.toastItems.find((t) => t.label === label);
  if (!toast?.action) throw new Error(`no undo toast reads "${label}"`);
  act(() => toast.action?.onClick());
}

describe("usePageRowActions", () => {
  it("moves pages to a folder, and Undo puts each back in the folder it left", async () => {
    const hook = await setup();
    let ids!: { home: string; inboxPage: string; homePage: string; work: string };
    await act(async () => {
      const { pages } = hook.result.current;
      const home = await pages.createFolder({ name: "Home" });
      const work = await pages.createFolder({ name: "Work" });
      const inboxPage = await pages.createPage({ folderId: null, title: "A" });
      const homePage = await pages.createPage({ folderId: home.id, title: "B" });
      ids = { home: home.id, homePage: homePage.id, inboxPage: inboxPage.id, work: work.id };
    });

    act(() =>
      hook.result.current.actions.moveToFolder(
        [pageNow(hook, ids.inboxPage), pageNow(hook, ids.homePage)],
        ids.work
      )
    );
    await waitFor(() => expect(pageNow(hook, ids.homePage).folderId).toBe(ids.work));
    expect(pageNow(hook, ids.inboxPage).folderId).toBe(ids.work);
    pressUndo(hook, "Moved 2 pages to Work");

    await waitFor(() => expect(pageNow(hook, ids.homePage).folderId).toBe(ids.home));
    expect(pageNow(hook, ids.inboxPage).folderId ?? null).toBeNull();
  });

  // qa: LIST-23:3
  it("sets priority, and Undo gives each page back the priority it had", async () => {
    const hook = await setup();
    let ids!: { high: string; none: string };
    await act(async () => {
      const { pages } = hook.result.current;
      const high = await pages.createPage({ priority: 2, title: "A" });
      const none = await pages.createPage({ title: "B" });
      ids = { high: high.id, none: none.id };
    });

    act(() =>
      hook.result.current.actions.setPriority([pageNow(hook, ids.high), pageNow(hook, ids.none)], 1)
    );
    await waitFor(() => expect(pageNow(hook, ids.none).priority).toBe(1));
    pressUndo(hook, "Set 2 pages to Urgent priority");

    await waitFor(() => expect(pageNow(hook, ids.high).priority).toBe(2));
    expect(pageNow(hook, ids.none).priority).toBe(0);
  });

  it("sends pages to a day, and its notice names how many pages moved", async () => {
    const hook = await setup();
    let ids!: string[];
    await act(async () => {
      const { pages } = hook.result.current;
      const made = await Promise.all(["A", "B", "C"].map((title) => pages.createPage({ title })));
      ids = made.map((page) => page.id);
    });

    act(() =>
      hook.result.current.actions.sendToDay(
        ids.map((id) => pageNow(hook, id)),
        "send-tomorrow"
      )
    );

    await waitFor(() =>
      expect(hook.result.current.undo.toastItems.map((t) => t.label)).toContain(
        "Moved 3 pages to tomorrow"
      )
    );
  });

  it.each([
    ["earlier", 10],
    ["later", -1],
  ])("keeps how many days an all-day page spans when it's sent %s", async (_, startsIn) => {
    const hook = await setup();
    const today = startOfDay(new Date());
    const dayIn = (days: number) => formatDateOnly(addDays(today, days));
    let id!: string;
    await act(async () => {
      const { pages } = hook.result.current;
      const page = await pages.createPage({ title: "Trip" });
      await pages.scheduleOnce(page.id, dayIn(startsIn), dayIn(startsIn + 2));
      id = page.id;
    });

    act(() => hook.result.current.actions.sendToDay([pageNow(hook, id)], "send-tomorrow"));

    await waitFor(() => expect(pageNow(hook, id).scheduledStart).toBe(dayIn(1)));
    expect(pageNow(hook, id).scheduledEnd).toBe(dayIn(3));
  });

  it("clears a date, and Undo gives it back with its time and length", async () => {
    const hook = await setup();
    let id!: string;
    await act(async () => {
      const { pages } = hook.result.current;
      const page = await pages.createPage({ title: "Dentist" });
      await pages.scheduleOnce(page.id, "2099-03-04T09:00:00", "2099-03-04T10:00:00");
      id = page.id;
    });

    act(() => hook.result.current.actions.clearDates([pageNow(hook, id)]));
    await waitFor(() => expect(pageNow(hook, id).scheduledStart).toBeNull());
    pressUndo(hook, "“Dentist” no longer has a date");

    await waitFor(() => expect(pageNow(hook, id).scheduledStart).toBe("2099-03-04T09:00:00"));
    expect(pageNow(hook, id).scheduledEnd).toBe("2099-03-04T10:00:00");
  });

  async function twoRepeatingAndOneDated(hook: Hook): Promise<string[]> {
    const { pages } = hook.result.current;
    const start = "2099-03-04T09:00:00";
    const ids: string[] = [];
    await act(async () => {
      for (const title of ["Standup", "Walk", "Dentist"]) {
        const page = await pages.createPage({ title });
        await pages.scheduleOnce(page.id, start);
        ids.push(page.id);
      }
      for (const pageId of ids.slice(0, 2)) {
        await pages.createRecurrence({
          pageId,
          rrule: "FREQ=DAILY",
          scheduledStart: start,
          timezone: "America/New_York",
        });
      }
    });

    return ids;
  }

  it("gives every page its date and repeat back when Undo comes before the clearing is done", async () => {
    const hook = await setup();
    const ids = await twoRepeatingAndOneDated(hook);
    const repeat = vi.spyOn(MockStorageAdapter.prototype, "createRecurrenceRule");

    act(() => hook.result.current.actions.clearDates(ids.map((id) => pageNow(hook, id))));
    pressUndo(hook, "Cleared 3 dates");

    await waitFor(() => expect(repeat).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(hook.result.current.pages.recurrenceRules.map((r) => r.pageId)).toEqual(
        ids.slice(0, 2)
      )
    );
    expect(ids.map((id) => pageNow(hook, id).scheduledStart)).toEqual(
      ids.map(() => "2099-03-04T09:00:00")
    );
  });

  it("says so when Undo can't bring a repeat back", async () => {
    const hook = await setup();
    const [standup] = await twoRepeatingAndOneDated(hook);
    const notices: string[] = [];
    const stop = subscribeNotices((label) => notices.push(label));
    vi.spyOn(MockStorageAdapter.prototype, "createRecurrenceRule").mockRejectedValue(
      new Error("disk full")
    );

    act(() => hook.result.current.actions.clearDates([pageNow(hook, standup!)]));
    pressUndo(hook, "“Standup” no longer repeats or has a date");

    await waitFor(() =>
      expect(notices).toEqual([expect.stringContaining("bringing back a repeat")])
    );
    stop();
  });

  it("skips the open pages of a selection, and Undo opens those again and no others", async () => {
    const hook = await setup();
    let ids!: string[];
    await act(async () => {
      const { pages } = hook.result.current;
      const made = await Promise.all(["A", "B", "C"].map((title) => pages.createPage({ title })));
      ids = made.map((page) => page.id);
      await pages.setPagesStatus([ids[2]!], "done", "2099-01-01T09:00:00");
    });
    const statuses = () => ids.map((id) => pageNow(hook, id).status);

    await act(() => hook.result.current.actions.skipPages(ids.map((id) => pageNow(hook, id))));
    expect(statuses()).toEqual(["skipped", "skipped", "done"]);
    pressUndo(hook, "Skipped 2 pages");

    await waitFor(() => expect(statuses()).toEqual(["not_started", "not_started", "done"]));
  });
});
