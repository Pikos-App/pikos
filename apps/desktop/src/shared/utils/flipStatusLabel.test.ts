import { describe, expect, it } from "vitest";

import { flipStatusLabel } from "./flipStatusLabel";

describe("flipStatusLabel", () => {
  it("counts one page in the singular", () => {
    expect(flipStatusLabel(1, 0)).toBe("Completed 1 page");
    expect(flipStatusLabel(0, 1)).toBe("Reopened 1 page");
  });

  it("names both directions when a selection went both ways", () => {
    expect(flipStatusLabel(2, 1)).toBe("Completed 2 pages, reopened 1");
  });
});
