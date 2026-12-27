// A detached synced all-day bar stays a real, editable page: it shows the broken-sync glyph
// but is not dimmed-as-done. Only a `done` status applies the done treatment, so "not done" is
// asserted as the absence of its class.

import type { AllDayBar as AllDayBarData, PageSummary } from "@pikos/core";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CalendarSettingsProvider } from "@/shared/context/CalendarSettingsContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CLOSED_BLOCK_CLASS } from "../utils/calendarColors";
import { AllDayBar } from "./AllDayBar";

// globals: false in vitest config → @testing-library's auto-cleanup never runs.
afterEach(cleanup);

function makePage(over: Partial<PageSummary>): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: "p1",
    isRecurring: false,
    priority: 0,
    scheduledEnd: null,
    scheduledStart: "2099-01-05",
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    syncState: "detached",
    tags: [],
    title: "Conference",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

function makeBar(page: PageSummary): AllDayBarData {
  return {
    continuesLeft: false,
    continuesRight: false,
    key: "k1",
    page,
    row: 0,
    span: 1,
    startCol: 0,
  };
}

function renderBar(page: PageSummary, onDragStart = vi.fn(), folderColor?: string) {
  // The bar sizes its contents from the calendar's own metrics, so it needs the
  // settings around it the way it has them in the app.
  renderWithProviders(
    <CalendarSettingsProvider>
      <AllDayBar
        bar={makeBar(page)}
        draggingPageId={null}
        folderColor={folderColor}
        onDoubleClick={vi.fn()}
        onDragStart={onDragStart}
        position={{}}
      />
    </CalendarSettingsProvider>
  );
  return onDragStart;
}

describe("AllDayBar — detached synced rendering", () => {
  it("shows the broken-sync glyph and is not struck through when not done", () => {
    renderBar(makePage({ status: "not_started", syncState: "detached" }));
    expect(screen.getByLabelText("Not synced with a calendar")).toBeInTheDocument();
    expect(screen.getByText("Conference")).toBeInTheDocument();
    const bar = screen.getByRole("button", { name: /^Conference, all day/ });
    expect(bar.className).not.toContain(CLOSED_BLOCK_CLASS);
  });

  it("is drawn at full strength, the same as a native page", () => {
    renderBar(makePage({ syncState: null }));
    const nativeClasses = screen.getByRole("button", { name: /^Conference, all day/ }).className;
    cleanup();

    renderBar(makePage({ syncState: "detached" }));
    const bar = screen.getByRole("button", { name: /^Conference, all day/ });

    expect(bar.className).toBe(nativeClasses);
  });

  it("applies the done treatment when the page is done", () => {
    renderBar(makePage({ status: "done", syncState: "detached" }));
    const bar = screen.getByRole("button", { name: /^Conference, all day/ });
    expect(bar.className).toContain(CLOSED_BLOCK_CLASS);
    expect(bar.className).not.toContain("line-through");
  });
});

describe("AllDayBar — accessible name", () => {
  it("says all day and the day", () => {
    renderBar(makePage({ syncState: null }));

    expect(
      screen.getByRole("button", { name: "Conference, all day, Monday January 5" })
    ).toBeInTheDocument();
  });

  it("names its first and last day when it spans several", () => {
    renderBar(makePage({ scheduledEnd: "2099-01-07", syncState: null }));

    expect(
      screen.getByRole("button", {
        name: "Conference, all day, Monday January 5 to Wednesday January 7",
      })
    ).toBeInTheDocument();
  });

  it("says done when the page is done", () => {
    renderBar(makePage({ status: "done", syncState: null }));

    expect(
      screen.getByRole("button", { name: "Conference, all day, Monday January 5, done" })
    ).toBeInTheDocument();
  });
});

// One bar of a recurring all-day series is an occurrence, not the series: the drag has to name
// which day moved, or the write lands on the head and drags every other occurrence with it.
describe("AllDayBar — occurrence identity on drag", () => {
  const dragPast = (bar: HTMLElement) => {
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0, isPrimary: true });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 0, isPrimary: true });
  };

  it("hands the occurrence's date to the drag", () => {
    // `originalDate` rides along on the rendered page the way the expansion adds
    // it — it is not part of `PageSummary` itself.
    const occurrence: PageSummary & { originalDate: string } = {
      ...makePage({ syncState: "detached" }),
      originalDate: "2099-01-05",
    };
    const onDragStart = renderBar(occurrence);

    dragPast(screen.getByRole("button", { name: /^Conference, all day/ }));

    expect(onDragStart).toHaveBeenCalledWith(
      expect.objectContaining({ originalDate: "2099-01-05", pageId: "p1" })
    );
  });

  it("omits it for a plain all-day page", () => {
    const onDragStart = renderBar(makePage({ syncState: null }));

    dragPast(screen.getByRole("button", { name: /^Conference, all day/ }));

    expect(onDragStart).toHaveBeenCalledWith({ folderColor: undefined, pageId: "p1" });
  });
});

// The chip paints itself in the folder's color, so a checkbox on the default neutral stroke
// sinks into its own fill.
describe("AllDayBar — a future occurrence of a repeating page", () => {
  it("draws the repeat icon in the checkbox's place, before the title, so the title keeps its room", () => {
    renderBar({ ...makePage({ syncState: null }), isVirtual: true } as PageSummary);

    const title = screen.getByText("Conference");
    const icon = screen.getByLabelText("Repeat");

    expect(document.querySelector(".task-checkbox")).toBeNull();
    expect(title.compareDocumentPosition(icon) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });

  it("draws no repeat icon on a repeating page's own bar, which keeps its checkbox", () => {
    renderBar(makePage({ isRecurring: true, syncState: null }));

    expect(document.querySelector(".task-checkbox")).not.toBeNull();
    expect(screen.queryByLabelText("Recurring")).toBeNull();
    expect(
      screen.getByRole("button", { name: /^Conference, all day, .*, repeats$/ })
    ).toBeVisible();
  });
});

describe("AllDayBar — the checkbox stays visible on a colored chip", () => {
  it("strokes the checkbox in the folder color", () => {
    renderBar(makePage({ status: "not_started", syncState: null }), vi.fn(), "rgb(255, 0, 0)");

    const box = document.querySelector(".task-checkbox");
    expect(box).toHaveStyle({ borderColor: "rgb(255, 0, 0)" });
  });

  it("falls back to the event color when the page has no folder", () => {
    renderBar(makePage({ status: "not_started", syncState: null }), vi.fn(), undefined);

    const box = document.querySelector(".task-checkbox");
    expect(box).toHaveAttribute("style", expect.stringContaining("border-color"));
  });
});
