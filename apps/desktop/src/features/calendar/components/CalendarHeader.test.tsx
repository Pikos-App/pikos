import type { CalendarDayCount, CalendarViewMode } from "@pikos/core";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { getKeyValueStore } from "@/shared/kv";
import { renderWithProviders } from "@/test/renderWithProviders";

import { CalendarHeader } from "./CalendarHeader";

function renderHeader(
  now: string,
  referenceDate: string,
  {
    dayCount = 7,
    viewMode = "time",
    weekStart = 1,
  }: { dayCount?: CalendarDayCount; viewMode?: CalendarViewMode; weekStart?: 0 | 1 } = {}
) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(now));
  getKeyValueStore().setItem(STORAGE_KEYS.weekStart, JSON.stringify(weekStart));
  renderWithProviders(
    <TooltipProvider>
      <CalendarHeader
        dayCount={dayCount}
        onNextWeek={() => {}}
        onPrevWeek={() => {}}
        onToday={() => {}}
        onViewModeChange={() => {}}
        referenceDate={new Date(referenceDate)}
        viewMode={viewMode}
      />
    </TooltipProvider>
  );
}

function renderWeek(now: string, referenceDate: string) {
  renderHeader(now, referenceDate);
  return screen.getByRole("button", { name: "Jump to current week" });
}

describe("CalendarHeader's jump to the current week", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  // qa: CAL-12:2
  it("stays available from last week on the first day of this week", () => {
    expect(renderWeek("2026-10-05T09:00:00", "2026-09-28T12:00:00")).toBeEnabled();
  });

  it("is off on this week, from its first day to its last", () => {
    expect(renderWeek("2026-10-05T00:00:00", "2026-10-07T12:00:00")).toBeDisabled();
    cleanup();
    expect(renderWeek("2026-10-11T23:59:00", "2026-10-07T12:00:00")).toBeDisabled();
  });
});

describe("CalendarHeader's title", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("leads a week with its month, then the range of days without the year", () => {
    renderHeader("2026-09-15T09:00:00", "2026-09-15T12:00:00");
    expect(screen.getByRole("heading", { name: "Visible week" })).toHaveTextContent(
      /^September 2026 Sep \d+ – \d+$/
    );
  });

  it("names both months of a week that crosses into the next", () => {
    renderHeader("2026-09-30T09:00:00", "2026-09-30T12:00:00");
    expect(screen.getByRole("heading", { name: "Visible week" })).toHaveTextContent(
      /^September 2026 Sep \d+ – Oct \d+$/
    );
  });

  it("starts the range on the week's first day where the week starts on Sunday", () => {
    renderHeader("2026-09-15T09:00:00", "2026-09-15T12:00:00", { weekStart: 0 });
    expect(screen.getByRole("heading", { name: "Visible week" })).toHaveTextContent(
      "September 2026 Sep 13 – 19"
    );
  });

  it("names the one day in day view", () => {
    renderHeader("2026-09-15T09:00:00", "2026-09-15T12:00:00", { dayCount: 1, viewMode: "day" });
    expect(screen.getByRole("heading", { name: "Visible day" })).toHaveTextContent(
      "September 2026 Tue, Sep 15"
    );
    expect(screen.getByRole("button", { name: "Jump to today" })).toBeDisabled();
  });

  it("shows only the month in month view", () => {
    renderHeader("2026-09-15T09:00:00", "2026-09-15T12:00:00", { viewMode: "month" });
    expect(screen.getByRole("heading", { name: "Visible month" })).toHaveTextContent(
      /^September 2026$/
    );
  });
});

describe("CalendarHeader's span control", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("presses the segment for the view shown", () => {
    renderHeader("2026-09-15T09:00:00", "2026-09-15T12:00:00", { viewMode: "day" });
    expect(screen.getByRole("button", { name: "Day view" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByRole("button", { name: "Week view" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    expect(screen.getByRole("button", { name: "Month view" })).toHaveAttribute(
      "aria-pressed",
      "false"
    );
  });
});
