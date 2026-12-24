import { describe, expect, it } from "vitest";

import { seriesMoveFromOccurrence } from "./seriesMoveFromOccurrence";

describe("seriesMoveFromOccurrence", () => {
  it("moves the head as many days as the date moved, at the new time", () => {
    expect(
      seriesMoveFromOccurrence(
        "2099-01-05T09:00:00",
        "2099-01-07",
        "2099-01-08T10:00:00",
        "2099-01-08T10:30:00"
      )
    ).toEqual({ end: "2099-01-06T10:30:00", start: "2099-01-06T10:00:00" });
  });

  it("keeps an end that runs past midnight on the day after the head", () => {
    expect(
      seriesMoveFromOccurrence(
        "2099-01-05T09:00:00",
        "2099-01-07",
        "2099-01-07T23:00:00",
        "2099-01-08T01:00:00"
      )
    ).toEqual({ end: "2099-01-06T01:00:00", start: "2099-01-05T23:00:00" });
  });

  it("makes the series all-day when the date is dropped on the all-day row", () => {
    expect(seriesMoveFromOccurrence("2099-01-05T09:00:00", "2099-01-07", "2099-01-07")).toEqual({
      start: "2099-01-05",
    });
  });

  it("gives an all-day series a time when the date is dropped on an hour", () => {
    expect(
      seriesMoveFromOccurrence(
        "2099-01-05",
        "2099-01-09",
        "2099-01-08T14:00:00",
        "2099-01-08T15:00:00"
      )
    ).toEqual({ end: "2099-01-04T15:00:00", start: "2099-01-04T14:00:00" });
  });

  it("counts days on the calendar across a clock change", () => {
    expect(
      seriesMoveFromOccurrence("2099-03-01T09:00:00", "2099-03-07", "2099-03-14T09:00:00")
    ).toEqual({ start: "2099-03-08T09:00:00" });
  });
});
