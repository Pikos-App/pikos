// The grid, the label and the lists each decide separately whether a time is absolute, and
// nothing else stops them drifting apart. A native page carrying a source zone, which is the
// ordinary case, tells them apart.

import { describe, expect, it } from "vitest";

import { makePage } from "../calendar/calendar.testHelpers";
import { buildDayBlocks } from "../calendar/calendarLayout";
import { syncedScheduleLabel } from "../format/syncedScheduleLabel";
import { pinViewerZone } from "../test/pinViewerZone";
import { viewerStart } from "./syncedTime";

const DAY = new Date("2026-03-15T00:00:00Z");
const NOW = new Date("2026-03-15T09:00:00Z");

const SOURCE_WALL_CLOCK = "2026-03-15T15:00:00";
const CONVERTED_HOUR = 22;

const native = makePage({
  id: "native",
  scheduledStart: SOURCE_WALL_CLOCK,
  timezone: "America/Los_Angeles",
  title: "Take medication",
});

const synced = makePage({
  detachIsReversible: false,
  id: "synced",
  scheduledStart: SOURCE_WALL_CLOCK,
  scheduleLocked: true,
  timezone: "America/Los_Angeles",
  title: "Design review",
});

function gridHour(page: typeof native): number {
  const block = buildDayBlocks([page], DAY).find((b) => b.page.id === page.id);
  if (!block) throw new Error(`${page.id} rendered no block`);
  return block.startDate.getUTCHours();
}

describe("the three conversion paths agree", () => {
  pinViewerZone("UTC");

  it("floats a native page on every surface, though it carries a source zone", () => {
    expect(viewerStart(native)).toBe(SOURCE_WALL_CLOCK);
    expect(gridHour(native)).toBe(15);
    expect(syncedScheduleLabel(native, NOW)).toContain("3:00");
  });

  it("re-expresses a synced page in the viewer's zone on every surface", () => {
    expect(viewerStart(synced)).toBe("2026-03-15T22:00:00");
    expect(gridHour(synced)).toBe(CONVERTED_HOUR);
    expect(syncedScheduleLabel(synced, NOW)).toContain("10:00");
  });

  it("puts a native and a synced page at different times from the same stored string", () => {
    expect(viewerStart(native)).not.toBe(viewerStart(synced));
    expect(gridHour(native)).not.toBe(gridHour(synced));
    expect(syncedScheduleLabel(native, NOW)).not.toBe(syncedScheduleLabel(synced, NOW));
  });
});
