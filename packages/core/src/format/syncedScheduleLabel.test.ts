import { describe, expect, it } from "vitest";

import { pinViewerZone } from "../test/pinViewerZone";
import type { PageSummary } from "../types";
import { syncedScheduleLabel } from "./syncedScheduleLabel";

function makePage(overrides: Partial<PageSummary> = {}): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: "p1",
    isRecurring: false,
    priority: 0,
    scheduleLocked: true,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Standup",
    updatedAt: "2026-01-01T00:00:00",
    ...overrides,
  };
}

describe("syncedScheduleLabel", () => {
  const NOW = new Date("2026-04-21T12:00:00");

  it("returns null when the page has no schedule", () => {
    expect(syncedScheduleLabel(makePage(), NOW)).toBeNull();
  });

  it("labels an all-day synced event without shifting it", () => {
    const label = syncedScheduleLabel(
      makePage({ scheduledEnd: "2099-03-17", scheduledStart: "2099-03-15" }),
      NOW
    );
    expect(label).toBe("Mar 15, 2099 – Mar 17, 2099");
  });

  describe("for a viewer in UTC", () => {
    pinViewerZone("UTC");

    it("resolves a timed synced event into the viewer's zone", () => {
      // 09:00 Europe/Berlin, UTC+1 before the DST switch, reads as 08:00 in UTC.
      const label = syncedScheduleLabel(
        makePage({
          scheduledEnd: "2099-03-15T10:00:00",
          scheduledStart: "2099-03-15T09:00:00",
          timezone: "Europe/Berlin",
        }),
        NOW
      );
      expect(label).toBe("Sun, Mar 15 · 8:00am · 1h");
    });
  });

  it("falls back to the stored wall clock when no timezone is recorded", () => {
    const label = syncedScheduleLabel(makePage({ scheduledStart: "2099-03-15T09:00:00" }), NOW);
    expect(label).toBe("Sun, Mar 15 · 9:00am");
  });

  it("drops the past styling once a locked event is done", () => {
    const label = syncedScheduleLabel(
      makePage({ scheduledStart: "2020-01-02T09:00:00", status: "done" }),
      NOW
    );
    expect(label).toBe("Thu, Jan 2 · 9:00am");
  });
});
