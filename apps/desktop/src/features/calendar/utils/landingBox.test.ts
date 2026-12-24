import { buildCollapseGeometry, DEFAULT_COLLAPSE_CONFIG, mapHourToY } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { landingBox } from "./landingBox";

const HOUR = 48;
const COMPACT = 20;
const geometry = buildCollapseGeometry(DEFAULT_COLLAPSE_CONFIG, HOUR);
const week = Array.from({ length: 7 }, (_, i) => new Date(2026, 8, 13 + i));

describe("where Quick Add's page lands on the week", () => {
  it("sits on its day, at its time, as tall as its time", () => {
    expect(
      landingBox("2026-09-17T13:00:00", "2026-09-17T14:00:00", week, geometry, COMPACT)
    ).toEqual({
      dayIndex: 4,
      height: mapHourToY(14, geometry) - mapHourToY(13, geometry),
      top: mapHourToY(13, geometry),
    });
  });

  it("is a compact block with no end", () => {
    expect(landingBox("2026-09-17T13:00:00", null, week, geometry, COMPACT)?.height).toBe(COMPACT);
  });

  it("is nothing for a day off the week or a day with no time", () => {
    expect(landingBox("2026-09-21T13:00:00", null, week, geometry, COMPACT)).toBeNull();
    expect(landingBox("2026-09-17", null, week, geometry, COMPACT)).toBeNull();
  });
});
