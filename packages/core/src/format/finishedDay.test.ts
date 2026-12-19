import { afterEach, describe, expect, it } from "vitest";

import { finishedDayLines } from "./finishedDay";
import { setClockIs24Hour } from "./formatTime";

afterEach(() => setClockIs24Hour(false));

describe("finishedDayLines", () => {
  it("counts the day's pages, one page in the singular", () => {
    expect(finishedDayLines(1, null).finished).toBe("You finished 1 page.");
    expect(finishedDayLines(6, null).finished).toBe("You finished 6 pages.");
  });

  it("says nothing of tomorrow when tomorrow is empty", () => {
    expect(finishedDayLines(2, null).tomorrow).toBeNull();
    expect(
      finishedDayLines(2, { start: "2026-09-16T09:30:00", title: "x", total: 0 }).tomorrow
    ).toBeNull();
  });

  it("names tomorrow's first page with its time, and how many follow it", () => {
    const first = { start: "2026-09-16T09:30:00", title: "Daily standup" };

    expect(finishedDayLines(6, { ...first, total: 4 }).tomorrow).toBe(
      "Tomorrow starts with Daily standup at 9:30am, and 3 more."
    );
    expect(finishedDayLines(6, { ...first, total: 1 }).tomorrow).toBe(
      "Tomorrow starts with Daily standup at 9:30am."
    );
  });

  it("gives an all-day first page no time, and an untitled one a name", () => {
    expect(finishedDayLines(1, { start: "2026-09-16", title: "", total: 2 }).tomorrow).toBe(
      "Tomorrow starts with Untitled, and 1 more."
    );
  });

  it("writes the time in the device's clock", () => {
    setClockIs24Hour(true);

    expect(
      finishedDayLines(1, { start: "2026-09-16T14:05:00", title: "Review", total: 1 }).tomorrow
    ).toBe("Tomorrow starts with Review at 14:05.");
  });
});
