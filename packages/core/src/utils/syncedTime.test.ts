import { describe, expect, it } from "vitest";

import { formatLocalISO } from "./dates";
import { resolveSyncedInstant, viewerEnd, viewerStart, viewerWallClock } from "./syncedTime";

/** The wall clock an instant shows in the zone the suite runs in, which is the viewer's. */
const inViewerZone = (instant: string) => formatLocalISO(new Date(instant));

describe("resolveSyncedInstant", () => {
  it("resolves a PT wall-clock to its absolute instant (shifts +7h for a UTC viewer)", () => {
    const instant = resolveSyncedInstant("2026-06-15T15:00:00", "America/Los_Angeles");
    expect(instant.toISOString()).toBe("2026-06-15T22:00:00.000Z");
  });

  it("does not shift when the source zone matches the viewer (UTC test runner)", () => {
    const instant = resolveSyncedInstant("2026-06-15T15:00:00", "UTC");
    expect(instant.toISOString()).toBe("2026-06-15T15:00:00.000Z");
  });

  it("applies the correct per-occurrence DST offset", () => {
    expect(resolveSyncedInstant("2026-01-15T12:00:00", "America/New_York").toISOString()).toBe(
      "2026-01-15T17:00:00.000Z"
    );
    expect(resolveSyncedInstant("2026-07-15T12:00:00", "America/New_York").toISOString()).toBe(
      "2026-07-15T16:00:00.000Z"
    );
  });
});

describe("viewerWallClock", () => {
  it("re-expresses a timed zoned occurrence in the viewer's zone", () => {
    expect(viewerWallClock("2026-06-15T15:00:00", "America/Los_Angeles")).toBe(
      inViewerZone("2026-06-15T22:00:00Z")
    );
  });

  it("keeps an all-day occurrence's date untouched", () => {
    expect(viewerWallClock("2026-06-15", "America/Los_Angeles")).toBe("2026-06-15");
  });

  it("keeps a floating (no-zone) occurrence's wall-clock untouched", () => {
    expect(viewerWallClock("2026-06-15T15:00:00", null)).toBe("2026-06-15T15:00:00");
    expect(viewerWallClock("2026-06-15T15:00:00", undefined)).toBe("2026-06-15T15:00:00");
  });
});

describe("viewerStart / viewerEnd", () => {
  it("floats a native page that was authored in another zone", () => {
    const page = {
      scheduledEnd: "2026-06-15T10:00:00",
      scheduledStart: "2026-06-15T09:00:00",
      scheduleLocked: false,
      timezone: "America/Los_Angeles",
    };
    expect(viewerStart(page)).toBe("2026-06-15T09:00:00");
    expect(viewerEnd(page)).toBe("2026-06-15T10:00:00");
  });

  it("re-expresses a synced meeting in the viewer's zone", () => {
    const page = {
      scheduledEnd: "2026-06-15T16:00:00",
      scheduledStart: "2026-06-15T15:00:00",
      scheduleLocked: true,
      timezone: "America/Los_Angeles",
    };
    expect(viewerStart(page)).toBe(inViewerZone("2026-06-15T22:00:00Z"));
    expect(viewerEnd(page)).toBe(inViewerZone("2026-06-15T23:00:00Z"));
  });

  it("floats a detached page, which unlocks and keeps a device-zone wall-clock", () => {
    expect(
      viewerStart({
        scheduledStart: "2026-06-15T15:00:00",
        scheduleLocked: false,
        timezone: null,
      })
    ).toBe("2026-06-15T15:00:00");
  });

  it("answers null for a page with no schedule", () => {
    expect(viewerStart({ scheduleLocked: false })).toBeNull();
    expect(viewerEnd({ scheduledStart: "2026-06-15T09:00:00", scheduleLocked: false })).toBeNull();
  });
});
