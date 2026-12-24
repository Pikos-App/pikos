import { afterEach, describe, expect, it } from "vitest";

import { finishedDayLines } from "./finishedDay";
import { setClockIs24Hour } from "./formatTime";
import { morningSummary } from "./morningSummary";

afterEach(() => setClockIs24Hour(false));

const TUESDAY = new Date(2026, 8, 15);
const STANDUP = { start: "2026-09-15T09:30:00", title: "Daily standup" };

describe("morningSummary", () => {
  it("names the day in full", () => {
    expect(morningSummary(TUESDAY, STANDUP, 7, 2)?.title).toBe("Tuesday, September 15");
  });

  it("names the first timed page, how many follow it, and what is overdue", () => {
    expect(morningSummary(TUESDAY, STANDUP, 7, 2)?.body).toBe(
      "Daily standup at 9:30am first, and 6 more. 2 overdue."
    );
    expect(morningSummary(TUESDAY, STANDUP, 7, 0)?.body).toBe(
      "Daily standup at 9:30am first, and 6 more."
    );
  });

  it("names a day's only page without calling it first", () => {
    expect(morningSummary(TUESDAY, STANDUP, 1, 0)?.body).toBe("Daily standup at 9:30am.");
  });

  it("counts the day's pages when none is timed", () => {
    expect(morningSummary(TUESDAY, null, 7, 2)?.body).toBe("7 pages today. 2 overdue.");
    expect(morningSummary(TUESDAY, null, 1, 0)?.body).toBe("1 page today.");
  });

  it("says only what is overdue on a day with nothing on it", () => {
    expect(morningSummary(TUESDAY, null, 0, 2)?.body).toBe("2 overdue.");
  });

  it("has nothing to say on an empty day with nothing overdue", () => {
    expect(morningSummary(TUESDAY, null, 0, 0)).toBeNull();
  });

  it("gives an untitled page a name, and writes the time in the device's clock", () => {
    setClockIs24Hour(true);

    expect(morningSummary(TUESDAY, { ...STANDUP, title: "" }, 2, 0)?.body).toBe(
      "Untitled at 09:30 first, and 1 more."
    );
  });

  it("names a page the way the finished day names tomorrow's first", () => {
    const morning = morningSummary(TUESDAY, STANDUP, 4, 0)?.body;
    const evening = finishedDayLines(1, { ...STANDUP, total: 4 }).tomorrow;

    expect(morning).toBe("Daily standup at 9:30am first, and 3 more.");
    expect(evening).toBe("Tomorrow starts with Daily standup at 9:30am, and 3 more.");
  });
});
