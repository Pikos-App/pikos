import { setClockIs24Hour } from "@pikos/core";
import { afterEach, describe, expect, it } from "vitest";

import { allDayDropWhenLabel, dropWhenLabel } from "./dropWhen";

afterEach(() => setClockIs24Hour(false));

describe("a drag's landing tag", () => {
  it("names the weekday and the start time", () => {
    expect(dropWhenLabel(new Date(2026, 8, 16, 15, 15))).toBe("Wed 3:15pm");
  });

  it("writes the time in the device's clock", () => {
    setClockIs24Hour(true);

    expect(dropWhenLabel(new Date(2026, 8, 16, 15, 15))).toBe("Wed 15:15");
  });

  it("says all day on the all-day strip", () => {
    expect(allDayDropWhenLabel(new Date(2026, 8, 16))).toBe("Wed, all day");
  });
});
