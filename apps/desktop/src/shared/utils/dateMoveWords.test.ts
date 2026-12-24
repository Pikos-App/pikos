import { describe, expect, it } from "vitest";

import { type MovedDate, movedWords } from "./dateMoveWords";

const TODAY = "2026-09-14";

describe("movedWords", () => {
  it.each<[string, MovedDate, string]>([
    ["a new day", { from: "2026-09-14T09:00:00", start: "2026-09-15T09:00:00" }, "tomorrow"],
    ["a new time", { from: "2026-09-15T09:00:00", start: "2026-09-15T15:00:00" }, "3:00pm"],
    [
      "a new day and time",
      { from: "2026-09-14T09:00:00", start: "2026-09-15T15:00:00" },
      "tomorrow, 3:00pm",
    ],
    ["a first date with a time", { start: "2026-09-14T15:00:00" }, "today, 3:00pm"],
    ["a time dropped for all day", { from: "2026-09-14T09:00:00", start: "2026-09-14" }, "today"],
  ])("names %s", (_, move, place) => {
    expect(movedWords(move, TODAY)).toBe(`moved to ${place}`);
  });

  it.each<[string, MovedDate, string]>([
    [
      "a block's new end",
      { end: "2026-09-14T16:30:00", from: "2026-09-14T15:00:00", start: "2026-09-14T15:00:00" },
      "now ends at 4:30pm",
    ],
    [
      "an end on a later day",
      { end: "2026-09-15T01:00:00", from: "2026-09-14T15:00:00", start: "2026-09-14T15:00:00" },
      "now ends tomorrow, 1:00am",
    ],
    [
      "a range's new last day",
      { end: "2026-09-15", from: "2026-09-14", start: "2026-09-14" },
      "now ends tomorrow",
    ],
    ["a range cut to a day", { from: "2026-09-14", start: "2026-09-14" }, "now lasts one day"],
    [
      "a removed end time",
      { from: "2026-09-14T15:00:00", start: "2026-09-14T15:00:00" },
      "no longer has an end time",
    ],
  ])("says what changed for %s", (_, move, words) => {
    expect(movedWords(move, TODAY)).toBe(words);
  });

  it("names a further day by its weekday and date", () => {
    const words = movedWords({ from: "2026-09-14", start: "2026-09-18" }, TODAY);

    expect(words).toMatch(/Fri/);
    expect(words).toMatch(/18/);
  });
});
