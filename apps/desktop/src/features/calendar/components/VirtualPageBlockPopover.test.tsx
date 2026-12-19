// VirtualPageBlockPopover — Date is the one editable row on a virtual occurrence,
// and a synced series' schedule is provider-owned. Drag and resize are already
// suppressed on a locked block, so an unguarded picker here is the only path that
// could reach `ensure_rule_row_unlocked` and surface a raw Conflict.

import type { Folder, PageRecurrenceRule, VirtualOccurrence } from "@pikos/core";
import { syncedScheduleLabel } from "@pikos/core";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { AppSettingsProvider } from "@/shared/context/AppSettingsContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { VirtualPageBlockPopover } from "./VirtualPageBlockPopover";

const mocks = vi.hoisted(() => ({
  folders: [] as Folder[],
  recurrenceRules: [] as PageRecurrenceRule[],
  rescheduleVirtualOccurrence: vi.fn(),
}));

vi.mock("@/shared/context/PagesContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/context/PagesContext")>()),
  usePages: () => ({
    folders: mocks.folders,
    recurrenceRules: mocks.recurrenceRules,
    rescheduleVirtualOccurrence: mocks.rescheduleVirtualOccurrence,
  }),
}));

// globals: false in vitest config → @testing-library's auto-cleanup never runs.
afterEach(cleanup);

function makeOccurrence(over: Partial<VirtualOccurrence>): VirtualOccurrence {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: "p1",
    isRecurring: false,
    isVirtual: true,
    originalDate: "2099-01-05",
    priority: 0,
    ruleId: "r1",
    scheduledEnd: "2099-01-05T10:00:00",
    scheduledStart: "2099-01-05T09:00:00",
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Standup",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

function renderPopover(page: VirtualOccurrence) {
  return renderWithProviders(
    <AppSettingsProvider>
      <TooltipProvider>
        <VirtualPageBlockPopover onClose={vi.fn()} onDelete={vi.fn()} page={page} />
      </TooltipProvider>
    </AppSettingsProvider>
  );
}

describe("VirtualPageBlockPopover — schedule lock", () => {
  beforeEach(() => {
    mocks.recurrenceRules = [
      {
        id: "r1",
        pageId: "p1",
        rrule: "FREQ=WEEKLY",
        scheduledStart: "2099-01-05T09:00:00",
      } as PageRecurrenceRule,
    ];
  });

  it("renders the synced schedule read-only on a locked series", () => {
    const page = makeOccurrence({
      detachIsReversible: false,
      scheduleLocked: true,
      syncState: "active",
      timezone: "Europe/Berlin",
    });
    renderPopover(page);

    const label = syncedScheduleLabel(page, new Date());
    expect(label).not.toBeNull();
    expect(screen.getByText(String(label))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Scheduled:/ })).not.toBeInTheDocument();
  });

  it("still offers the date picker on a native series", () => {
    renderPopover(makeOccurrence({}));

    expect(screen.getByRole("button", { name: /^Scheduled:/ })).toBeInTheDocument();
  });
});

describe("VirtualPageBlockPopover — completion", () => {
  beforeEach(() => {
    mocks.recurrenceRules = [
      {
        id: "r1",
        pageId: "p1",
        rrule: "FREQ=WEEKLY",
        scheduledStart: "2099-01-05T09:00:00",
      } as PageRecurrenceRule,
    ];
  });

  it("offers a status toggle on a synced-origin occurrence", () => {
    renderPopover(makeOccurrence({ scheduleLocked: true, syncState: "active" }));

    expect(screen.getByRole("button", { name: "Complete" })).toBeInTheDocument();
  });

  it("offers none on a native occurrence — those funnel to the head", () => {
    renderPopover(makeOccurrence({}));

    expect(screen.queryByRole("button", { name: "Complete" })).not.toBeInTheDocument();
  });

  it("names the dismissal local-only on an active mirror", () => {
    renderPopover(makeOccurrence({ scheduleLocked: true, syncState: "active" }));

    expect(screen.getByRole("button", { name: "Remove this date from Pikos" })).toBeInTheDocument();
  });

  it("offers a synced-origin date Complete this date", () => {
    renderPopover(makeOccurrence({ scheduleLocked: true, syncState: "active" }));

    expect(screen.getByRole("button", { name: "Complete this date" })).toBeInTheDocument();
  });

  it("offers a native date no Complete this date, since its tick funnels to the head", () => {
    renderPopover(makeOccurrence({}));

    expect(screen.queryByRole("button", { name: "Complete this date" })).not.toBeInTheDocument();
  });

  it("names a native date's delete for the date alone", () => {
    renderPopover(makeOccurrence({}));

    expect(screen.getByRole("button", { name: "Delete this date" })).toBeInTheDocument();
  });
});

describe("VirtualPageBlockPopover — folder", () => {
  beforeEach(() => {
    mocks.recurrenceRules = [];
    mocks.folders = [
      { color: "#3b82f6", id: "f1", isExternalCalendar: false, name: "Work" } as Folder,
      { color: "#3b82f6", id: "c1", isExternalCalendar: true, name: "Team" } as Folder,
    ];
  });

  afterEach(() => {
    mocks.folders = [];
  });

  it("marks a folder with its swatch, as the page's chip does", () => {
    renderPopover(makeOccurrence({ folderId: "f1" }));

    const row = screen.getByText("Work").parentElement!;
    expect(row.querySelector(".color-dot")).not.toBeNull();
  });

  it("marks a connected calendar with its glyph rather than a swatch", () => {
    renderPopover(makeOccurrence({ folderId: "c1", scheduleLocked: true, syncState: "active" }));

    const row = screen.getByText("Team").parentElement!;
    expect(row.querySelector(".color-dot")).toBeNull();
    expect(row.querySelector("svg")).not.toBeNull();
  });
});
