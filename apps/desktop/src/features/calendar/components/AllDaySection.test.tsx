import type { PageSummary } from "@pikos/core";
import { DEFAULT_METRICS } from "@pikos/core";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { addDays } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CalendarSettingsProvider } from "@/shared/context/CalendarSettingsContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import type { AllDayDropTarget } from "./AllDaySection";
import { AllDaySection } from "./AllDaySection";

afterEach(cleanup);

function allDayPage(i: number): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: `p${i}`,
    isRecurring: false,
    priority: 0,
    scheduledEnd: null,
    scheduledStart: "2099-01-05",
    scheduleLocked: false,
    sortOrder: i,
    status: "not_started",
    tags: [],
    title: `Event ${i}`,
    updatedAt: "2026-01-01T00:00:00",
  };
}

function renderStrip(
  pages: PageSummary[],
  height: number,
  drag: { draggingPageId?: string; dropTarget: AllDayDropTarget } | null = null
) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(new Date(2099, 0, 5), i));
  renderWithProviders(
    <CalendarSettingsProvider>
      <AllDaySection
        autoOpenPageId={null}
        createPreview={null}
        days={days}
        draggingPageId={drag?.draggingPageId ?? null}
        dropTarget={drag?.dropTarget ?? null}
        height={height}
        onAutoOpenConsumed={vi.fn()}
        onAutoOpenDismissed={vi.fn()}
        onChipDragStart={vi.fn()}
        onCreateDragStart={vi.fn()}
        onEdgeResizeStart={vi.fn()}
        onPageDoubleClick={vi.fn()}
        onResizeStart={vi.fn()}
        pages={pages}
      />
    </CalendarSettingsProvider>
  );
}

describe("AllDaySection", () => {
  it("draws the rows in view and reaches the rest by scrolling", () => {
    renderStrip(
      Array.from({ length: 60 }, (_, i) => allDayPage(i)),
      60
    );
    expect(screen.getByRole("button", { name: /^Event 0, all day/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Event 59, all day/ })).toBeNull();

    const strip = screen.getByRole("group", { name: "All-day events" });
    fireEvent.scroll(strip, { target: { scrollTop: 58 * DEFAULT_METRICS.allDayRowHeight } });

    expect(screen.getByRole("button", { name: /^Event 59, all day/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Event 0, all day/ })).toBeNull();
  });

  it("fades the last bars only while more are below", () => {
    renderStrip(
      Array.from({ length: 4 }, (_, i) => allDayPage(i)),
      60
    );
    const bars = screen.getByTestId("all-day-bars");
    expect(bars.style.maskImage).toContain("transparent 60px");

    const strip = screen.getByRole("group", { name: "All-day events" });
    fireEvent.scroll(strip, { target: { scrollTop: 32 } });

    expect(bars.style.maskImage).not.toContain("transparent 92px");
  });

  it("fades the first bars once they scroll under the day header", () => {
    renderStrip(
      Array.from({ length: 4 }, (_, i) => allDayPage(i)),
      60
    );
    const bars = screen.getByTestId("all-day-bars");
    expect(bars.style.maskImage).toMatch(/^linear-gradient\(black/);

    const strip = screen.getByRole("group", { name: "All-day events" });
    fireEvent.scroll(strip, { target: { scrollTop: 32 } });

    expect(bars.style.maskImage).toMatch(/^linear-gradient\(transparent 32px, black/);
  });

  it("draws the dragged page's chip, at its full length, on the day it would drop on", () => {
    const trip = { ...allDayPage(0), scheduledEnd: "2099-01-07", title: "Trip" };
    renderStrip([trip], 60, {
      draggingPageId: trip.id,
      dropTarget: { dayIndex: 3, folderColor: undefined, pageId: trip.id },
    });

    const preview = screen.getByTestId("all-day-drop-preview");
    expect(preview).toHaveTextContent(/^Trip$/);
    expect(preview.style.left).toMatch(/^42\.857\d*%$/);
    expect(preview.style.width).toMatch(/^calc\(42\.857\d*% - 2px\)$/);
    expect(preview.style.top).toBe(`${DEFAULT_METRICS.allDayTopPadding}px`);
  });

  it("shows only the title of a page dragged in from the list", () => {
    renderStrip([], 60, {
      dropTarget: { dayIndex: 3, folderColor: undefined, pageId: null, title: "Order the cake" },
    });

    expect(screen.getByTestId("all-day-drop-preview")).toHaveTextContent(/^Order the cake$/);
  });

  it("draws every bar at full strength when they all fit", () => {
    renderStrip([allDayPage(0), allDayPage(1)], 60);
    expect(screen.getByTestId("all-day-bars").style.maskImage).toBe("");
  });
});
