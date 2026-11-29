import { describe, expect, it } from "vitest";

import { stepPlacement } from "./useStepPage";

describe("stepPlacement", () => {
  const ids = ["a", "b", "c", "d"];

  it("lands a page moved up between the two pages above it", () => {
    expect(stepPlacement(ids, "c", -1)).toEqual({ after: "a", before: "b" });
  });

  it("lands a page moved down between the two pages below it", () => {
    expect(stepPlacement(ids, "b", 1)).toEqual({ after: "c", before: "d" });
  });

  it("moves to either end of the list", () => {
    expect(stepPlacement(ids, "b", -1)).toEqual({ after: null, before: "a" });
    expect(stepPlacement(ids, "c", 1)).toEqual({ after: "d", before: null });
  });

  it("refuses to move past either end, or a page the list doesn't hold", () => {
    expect(stepPlacement(ids, "a", -1)).toBeNull();
    expect(stepPlacement(ids, "d", 1)).toBeNull();
    expect(stepPlacement(ids, "z", 1)).toBeNull();
  });
});
