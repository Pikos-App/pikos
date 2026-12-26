import { describe, expect, it } from "vitest";

import { besideSide } from "./useBesideSide";

describe("the side a popover opens beside its anchor", () => {
  const width = 300;
  const gap = 8;

  it("opens right when the right has room", () => {
    expect(besideSide({ left: 100, right: 200 }, width, 1440, gap)).toBe("right");
  });

  it("opens left when only the left has room", () => {
    expect(besideSide({ left: 1000, right: 1200 }, width, 1440, gap)).toBe("left");
  });

  it("opens below when neither side has room, as at 200% text in a narrow window", () => {
    expect(besideSide({ left: 300, right: 900 }, 608, 1200, gap)).toBe("bottom");
  });

  it("keeps 8pt from the window's edge", () => {
    const rightEdge = 1440 - 8;

    expect(besideSide({ left: 900, right: rightEdge - gap - width }, width, 1440, gap)).toBe(
      "right"
    );
    expect(besideSide({ left: 900, right: rightEdge - gap - width + 1 }, width, 1440, gap)).toBe(
      "left"
    );
  });
});
