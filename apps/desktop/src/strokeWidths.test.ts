import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const STYLESHEET = readFileSync(join(__dirname, "app.css"), "utf8");

function iconStrokeWidths(source: string): string[] {
  return [...source.matchAll(/strokeWidth=\{([\d.]+)\}/g)].map(([, width = ""]) => width);
}

function restatedWidths(css: string): Set<string> {
  const widths = [...css.matchAll(/\.lucide\[stroke-width="([\d.]+)"\]/g)].map(([, w = ""]) => w);
  return new Set(["2", ...widths]);
}

describe("an icon keeps its stroke at a large text size", () => {
  it("reads each literal stroke width an icon is given", () => {
    expect(
      iconStrokeWidths(`<Check size={8} strokeWidth={2.5} /> <Plus strokeWidth={1} />`)
    ).toEqual(["2.5", "1"]);
  });

  it("finds every stroke width the source gives an icon restated in the stylesheet", () => {
    const restated = restatedWidths(STYLESHEET);
    const missing = readdirSync(__dirname, { encoding: "utf8", recursive: true })
      .filter((path) => path.endsWith(".tsx") && !path.includes(".test."))
      .flatMap((path) =>
        iconStrokeWidths(readFileSync(join(__dirname, path), "utf8"))
          .filter((width) => !restated.has(width))
          .map((width) => `${path}: strokeWidth={${width}}`)
      );

    expect(missing).toEqual([]);
  });
});
