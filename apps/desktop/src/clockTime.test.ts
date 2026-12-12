import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname);

/** The week grid's hour lines, which `formatGridTime` exists for. */
const GRID_FILES = new Set(["features/calendar/components/TimeGutter.tsx"]);

/** Ways a clock time gets written by hand: a locale formatter given an hour, a date-fns
 *  12-hour pattern, an AM/PM literal, or the grid's formatter off the grid. */
const HAND_MADE_CLOCK = [
  /toLocaleTimeString/,
  /\bhour:\s*"(?:numeric|2-digit)"/,
  /"[^"\n]*\bh{1,2}:mm[^"\n]*"/,
  /["'](?:AM|PM)["']/,
  /\bformatGridTime(?:Parts)?\(/,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true }).filter(
    (path) => /\.tsx?$/.test(path) && !path.includes(".test.") && !GRID_FILES.has(path)
  );
}

function handMadeClockLines(source: string): string[] {
  return source
    .split("\n")
    .filter((line) => HAND_MADE_CLOCK.some((pattern) => pattern.test(line)))
    .map((line) => line.trim());
}

describe("desktop clock times go through formatClockTime", () => {
  it("finds each hand-made clock time", () => {
    const source = [
      `at.toLocaleTimeString()`,
      `at.toLocaleString(undefined, { hour: "numeric", minute: "2-digit" })`,
      `format(at, "h:mmaaa")`,
      `const period = h >= 12 ? "PM" : "AM";`,
      `formatGridTime(startDate)`,
      `format(d, "yyyy-MM-dd'T'HH:mm:ss")`,
      `formatClockTime(at.getHours(), at.getMinutes())`,
    ].join("\n");

    expect(handMadeClockLines(source)).toHaveLength(5);
  });

  it("writes no clock time by hand in a desktop source file", () => {
    const offenders = sourceFiles(SRC).flatMap((path) =>
      handMadeClockLines(readFileSync(join(SRC, path), "utf8")).map((line) => `${path}: ${line}`)
    );

    expect(offenders).toEqual([]);
  });
});
