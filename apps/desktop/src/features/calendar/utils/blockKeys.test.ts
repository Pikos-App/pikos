import type { PageSummary } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { blockKeys, occurrenceKeys } from "./blockKeys";

function makePage(over: Partial<PageSummary> & { id: string }): PageSummary {
  return {
    createdAt: "2026-01-01T00:00:00",
    detachIsReversible: false,
    folderId: null,
    isRecurring: false,
    priority: 0,
    scheduledEnd: "2026-03-02T10:30:00",
    scheduledStart: "2026-03-02T10:00:00",
    scheduleLocked: false,
    sortOrder: 0,
    status: "not_started",
    tags: [],
    title: "Standup",
    updatedAt: "2026-01-01T00:00:00",
    ...over,
  };
}

const keysOf = (shown: PageSummary[], all: PageSummary[] = shown) =>
  blockKeys(
    shown.map((page) => ({ page })),
    occurrenceKeys(all)
  );

describe("blockKeys", () => {
  it("gives a ticked head's done copy the key the head had", () => {
    const head = makePage({ id: "s", isRecurring: true });
    const before = keysOf([head]);

    const advanced = makePage({
      completedOccurrences: { "2026-03-02": "c1" },
      id: "s",
      isRecurring: true,
      scheduledStart: "2026-03-03T10:00:00",
    });
    const clone = makePage({ id: "c1", status: "done" });

    expect(keysOf([clone], [clone, advanced])).toEqual(before);
  });

  it("gives a calendar series' ticked occurrence's done copy the occurrence's key", () => {
    const synced = { isRecurring: true, syncState: "active" } as const;
    const virtual = { ...makePage({ id: "s", ...synced }), originalDate: "2026-03-02" };
    const before = keysOf([virtual as PageSummary]);

    const head = makePage({
      completedOccurrences: { "2026-03-02T10:00:00": "c1" },
      id: "s",
      ...synced,
      scheduledStart: "2026-02-01T10:00:00",
    });
    const clone = makePage({ id: "c1", status: "done" });

    expect(keysOf([clone], [clone, head])).toEqual(before);
  });

  it("keys a plain page by its id", () => {
    expect(keysOf([makePage({ id: "p" })])).toEqual(["p"]);
  });

  it("leaves a done copy its own id when its head is drawn the same day", () => {
    const head = makePage({
      completedOccurrences: { "2026-03-02": "c1" },
      id: "s",
      isRecurring: true,
      scheduledStart: "2026-03-02T15:00:00",
    });
    const clone = makePage({ id: "c1", status: "done" });

    expect(keysOf([head, clone])).toEqual(["s", "c1"]);
    expect(keysOf([clone, head])).toEqual(["c1", "s"]);
  });
});
