import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOTS = [join(__dirname), join(__dirname, "../../../packages/ui/src")];

const PALETTE_CLASS =
  /\b(?:text|bg|border|ring|fill|stroke|from|to|via|outline|decoration|divide|shadow)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/g;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true })
    .filter((path) => /\.tsx?$/.test(path) && !path.includes(".test."))
    .map((path) => join(dir, path));
}

function paletteClasses(source: string): string[] {
  return source.match(PALETTE_CLASS) ?? [];
}

describe("colour comes from the design tokens", () => {
  it("finds a raw Tailwind palette colour and passes a token", () => {
    const source = `"bg-amber-500/10 text-sky-700/90 dark:text-amber-400 text-due-soon bg-status-done bg-chart-3"`;

    expect(paletteClasses(source)).toEqual(["bg-amber-500", "text-sky-700", "text-amber-400"]);
  });

  it("uses no raw Tailwind palette colour in a desktop or UI source file", () => {
    const offenders = ROOTS.flatMap(sourceFiles).flatMap((path) =>
      paletteClasses(readFileSync(path, "utf8")).map((match) => `${path}: ${match}`)
    );

    expect(offenders).toEqual([]);
  });
});
