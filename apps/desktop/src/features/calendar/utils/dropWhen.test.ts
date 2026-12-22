import { describe, expect, it } from "vitest";

import { allDayDropWhenLabel } from "./dropWhen";

describe("an all-day drop's tag", () => {
  it("says all day on the all-day strip", () => {
    expect(allDayDropWhenLabel(new Date(2026, 8, 16))).toBe("Wed, all day");
  });
});
