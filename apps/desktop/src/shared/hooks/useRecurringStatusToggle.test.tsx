// The shared router that decides how a status toggle dispatches: un-check of a done clone first,
// then a recurring tick to the gap dialog, then a plain non-recurring update. A branch reorder
// here would silently mis-route a synced completion, so each arm is pinned.

import type { PageRecurrenceRule, PageStatus, PageSummary, PageUpdate } from "@pikos/core";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRecurringStatusToggle } from "./useRecurringStatusToggle";

const mocks = vi.hoisted(() => ({
  maybeUncompleteRecurringClone: vi.fn<(page: PageSummary, next: PageStatus) => boolean>(),
  recurrenceRules: [] as PageRecurrenceRule[],
  requestComplete: vi.fn(),
  requestSkip: vi.fn(),
  requestUndoableAction: vi.fn<(id: string, label: string, undo: () => void) => void>(),
  uncompleteRecurringOrFlip: vi.fn(),
  updatePage: vi.fn<(id: string, patch: PageUpdate) => void>(),
}));

vi.mock("@/shared/context/PagesContext", () => ({
  usePages: () => ({
    maybeUncompleteRecurringClone: mocks.maybeUncompleteRecurringClone,
    recurrenceRules: mocks.recurrenceRules,
    uncompleteRecurringOrFlip: mocks.uncompleteRecurringOrFlip,
    updatePage: mocks.updatePage,
  }),
}));

vi.mock("@/shared/context/RecurringGapDialogContext", () => ({
  useRecurringGapDialog: () => ({
    requestComplete: mocks.requestComplete,
    requestSkip: mocks.requestSkip,
  }),
}));

vi.mock("@/shared/context/UndoDeleteContext", () => ({
  useUndoDelete: () => ({ requestUndoableAction: mocks.requestUndoableAction }),
}));

const PAGE = { id: "p1" } as PageSummary;
const ruleFor = (pageId: string): PageRecurrenceRule => ({ pageId }) as PageRecurrenceRule;

function toggle(): (page: PageSummary, next: PageStatus) => void {
  return renderHook(() => useRecurringStatusToggle()).result.current;
}

describe("useRecurringStatusToggle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.maybeUncompleteRecurringClone.mockReturnValue(false);
    mocks.recurrenceRules = [];
  });

  it("routes a done toggle on a recurring series to the gap dialog", () => {
    mocks.recurrenceRules = [ruleFor("p1")];

    toggle()(PAGE, "done");

    expect(mocks.requestComplete).toHaveBeenCalledWith(PAGE);
    expect(mocks.uncompleteRecurringOrFlip).not.toHaveBeenCalled();
    expect(mocks.updatePage).not.toHaveBeenCalled();
  });

  it("routes a skip on a recurring series to the gap dialog, which owns its Undo", () => {
    mocks.recurrenceRules = [ruleFor("p1")];

    toggle()(PAGE, "skipped");

    expect(mocks.requestSkip).toHaveBeenCalledWith(PAGE);
    expect(mocks.requestComplete).not.toHaveBeenCalled();
    expect(mocks.updatePage).not.toHaveBeenCalled();
    expect(mocks.requestUndoableAction).not.toHaveBeenCalled();
  });

  it("skips a plain page at once, and Undo opens it again", () => {
    const open = { ...PAGE, status: "not_started", title: "Write proposal" } as PageSummary;

    toggle()(open, "skipped");

    const [, patch] = mocks.updatePage.mock.calls[0]!;
    expect(patch.status).toBe("skipped");
    expect(typeof patch.completedAt).toBe("string");
    const [, label, undo] = mocks.requestUndoableAction.mock.calls[0]!;
    expect(label).toBe("Skipped “Write proposal”");
    undo();
    expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", {
      completedAt: null,
      status: "not_started",
    });
  });

  it("routes an un-done toggle on a recurring series to uncompleteRecurringOrFlip", () => {
    mocks.recurrenceRules = [ruleFor("p1")];

    toggle()(PAGE, "not_started");

    expect(mocks.uncompleteRecurringOrFlip).toHaveBeenCalledWith("p1");
    expect(mocks.requestComplete).not.toHaveBeenCalled();
    expect(mocks.updatePage).not.toHaveBeenCalled();
  });

  it("routes a non-recurring page through a plain updatePage", () => {
    mocks.recurrenceRules = [ruleFor("other")];

    toggle()(PAGE, "done");

    expect(mocks.updatePage).toHaveBeenCalledTimes(1);
    const [id, patch] = mocks.updatePage.mock.calls[0]!;
    expect(id).toBe("p1");
    expect(patch.status).toBe("done");
    expect(typeof patch.completedAt).toBe("string");
    expect(mocks.requestComplete).not.toHaveBeenCalled();
    expect(mocks.uncompleteRecurringOrFlip).not.toHaveBeenCalled();
  });

  it("clears completedAt when a non-recurring page is un-done", () => {
    toggle()(PAGE, "not_started");

    expect(mocks.updatePage).toHaveBeenCalledWith("p1", {
      completedAt: null,
      status: "not_started",
    });
  });

  it("suppresses all fallthrough when the un-check handler takes it", () => {
    mocks.maybeUncompleteRecurringClone.mockReturnValue(true);
    mocks.recurrenceRules = [ruleFor("p1")];

    toggle()(PAGE, "not_started");

    expect(mocks.requestComplete).not.toHaveBeenCalled();
    expect(mocks.uncompleteRecurringOrFlip).not.toHaveBeenCalled();
    expect(mocks.updatePage).not.toHaveBeenCalled();
  });

  it("offers Undo for a plain tick, which puts back the status and time it had", () => {
    const done = { ...PAGE, completedAt: "2026-06-01T08:00:00", status: "done" } as PageSummary;

    toggle()(done, "not_started");

    const [, label, undo] = mocks.requestUndoableAction.mock.calls[0]!;
    expect(label).toBe("Reopened 1 page");
    undo();
    expect(mocks.updatePage).toHaveBeenLastCalledWith("p1", {
      completedAt: "2026-06-01T08:00:00",
      status: "done",
    });
  });

  it("leaves a recurring tick's Undo to the gap dialog", () => {
    mocks.recurrenceRules = [ruleFor("p1")];

    toggle()(PAGE, "done");

    expect(mocks.requestUndoableAction).not.toHaveBeenCalled();
  });
});
