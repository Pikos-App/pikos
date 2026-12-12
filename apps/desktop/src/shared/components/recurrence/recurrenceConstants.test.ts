import { parseRrule } from "@pikos/core";
import { describe, expect, it } from "vitest";

import { computePresets, presetRrule } from "./recurrenceConstants";

const [daily, , weekly] = computePresets(new Date(2026, 7, 10));

describe("presetRrule", () => {
  it("writes the preset's pattern over another one, keeping a count", () => {
    const next = presetRrule(daily!, parseRrule("FREQ=WEEKLY;BYDAY=MO;COUNT=5"));

    expect(parseRrule(next!)).toMatchObject({ count: 5, freq: "DAILY", interval: 1 });
  });

  it("keeps an end date", () => {
    const next = presetRrule(weekly!, parseRrule("FREQ=DAILY;UNTIL=20261231"));

    expect(parseRrule(next!)).toMatchObject({
      byweekday: [0],
      freq: "WEEKLY",
      until: "2026-12-31",
    });
  });

  it("writes nothing when the rule already has the preset's pattern", () => {
    expect(presetRrule(daily!, parseRrule("FREQ=DAILY;COUNT=3"))).toBeNull();
  });

  it("starts a rule on a page that has none", () => {
    expect(parseRrule(presetRrule(daily!, null)!)).toMatchObject({ freq: "DAILY" });
  });
});
