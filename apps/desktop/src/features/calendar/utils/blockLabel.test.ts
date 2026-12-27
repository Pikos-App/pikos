import type { PageRecurrenceRule, PageSummary, VirtualOccurrence } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { repeatsPhrase, timedBlockLabel } from "./blockLabel";

function makePage(over: Partial<PageSummary> = {}): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    id: "water",
    isRecurring: true,
    priority: 0,
    scheduledEnd: "2026-12-16T09:30:00",
    scheduledStart: "2026-12-16T09:00:00",
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Water the plants",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

function makeRule(over: Partial<PageRecurrenceRule> = {}): PageRecurrenceRule {
  return {
    createdAt: "2026-01-01T00:00:00",
    id: "rule-1",
    pageId: "water",
    rrule: "FREQ=DAILY",
    rruleExdates: [],
    scheduledStart: "2026-12-16T09:00:00",
    timezone: "UTC",
    ...over,
  };
}

describe("repeatsPhrase", () => {
  it("names a repeating page's cadence from its rule", () => {
    expect(repeatsPhrase(makePage(), [makeRule()])).toBe("repeats daily");
    expect(repeatsPhrase(makePage(), [makeRule({ rrule: "FREQ=WEEKLY;INTERVAL=2" })])).toBe(
      "repeats every 2 weeks"
    );
  });

  it("finds a future occurrence's rule by the rule it was expanded from", () => {
    const occurrence: VirtualOccurrence = {
      ...makePage({ id: "water::2026-12-17" }),
      isVirtual: true,
      originalDate: "2026-12-17",
      ruleId: "rule-2",
    };

    expect(
      repeatsPhrase(occurrence, [makeRule(), makeRule({ id: "rule-2", rrule: "FREQ=WEEKLY" })])
    ).toBe("repeats weekly");
  });

  it("still says it repeats when the rule hasn't loaded", () => {
    expect(repeatsPhrase(makePage(), [])).toBe("repeats");
  });

  it("says nothing for a page that doesn't repeat", () => {
    expect(repeatsPhrase(makePage({ isRecurring: false }), [makeRule()])).toBeNull();
  });
});

describe("timedBlockLabel", () => {
  it("says it repeats after its time and day, and before done", () => {
    const page = makePage({ status: "done" });

    expect(
      timedBlockLabel(page, new Date("2026-12-16T09:00:00"), "9–9:30am", "repeats daily")
    ).toBe("Water the plants, 9–9:30am, Wednesday December 16, repeats daily, done");
  });

  it("says a skipped page is skipped", () => {
    expect(
      timedBlockLabel(
        makePage({ status: "skipped" }),
        new Date("2026-12-16T09:00:00"),
        "9–9:30am",
        null
      )
    ).toBe("Water the plants, 9–9:30am, Wednesday December 16, skipped");
  });
});
