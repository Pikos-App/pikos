import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOTS = [join(__dirname), join(__dirname, "../../../packages/ui/src")];

/** The sizes the Mac's type scale names, in CSS px at 100% interface text. */
const SCALE = new Set([11, 12, 13, 14, 15, 18, 22, 28]);

/** Em sizes pass: they are relative to the editor's own text size setting. */
const PX_SIZE = [/font-size:\s*(?:calc\(\s*)?([\d.]+)px/, /--text-[\w]+:\s*calc\(\s*([\d.]+)px/];
const ALWAYS_OFF_SCALE = [
  /--text-[\w]+:\s*calc\(\s*[\d.]+rem/,
  /\btext-\[[\d.]+(?:px|rem|em)\]/,
  /\btext-[3-9]xl\b/,
  /\bfontSize:\s*[\d.]+/,
  // The shorthand tokens hold a bare px size, so text set with one ignores every text size setting.
  /\bfont:\s*var\(--text-\w/,
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true })
    .filter((path) => /\.(tsx?|css)$/.test(path) && !path.includes(".test."))
    .map((path) => join(dir, path));
}

function offScaleLines(source: string): string[] {
  return source
    .split("\n")
    .filter((line) => !line.includes("--line-height"))
    .filter((line) => {
      const pxSizes = PX_SIZE.map((pattern) => pattern.exec(line)?.[1]).filter(
        (size) => size !== undefined
      );
      const hasOffScalePx = pxSizes.some((size) => !SCALE.has(Number(size)));

      return hasOffScalePx || ALWAYS_OFF_SCALE.some((pattern) => pattern.test(line));
    })
    .map((line) => line.trim());
}

/**
 * String literals that pair a weighted `type-*` class with a plain weight utility. The type class
 * is defined later in the stylesheet, so its weight wins and the utility silently does nothing;
 * `font-medium!` is the form that applies.
 */
function overriddenWeights(source: string, weighted: Set<string>): string[] {
  return [...source.matchAll(/"[^"\n]*"|`[^`]*`/g)]
    .map(([literal]) => literal)
    .filter((literal) => {
      const names = literal.slice(1, -1).split(/\s+/);
      return (
        names.some((name) => weighted.has(name)) &&
        names.some((name) => /^font-(?:normal|medium|semibold|bold)$/.test(name))
      );
    });
}

describe("every desktop font size is a step of the type scale", () => {
  it("finds each way of setting a size off the scale", () => {
    const source = [
      `font-size: 10px;`,
      `font-size: calc(24px * var(--ui-text-scale, 1));`,
      `--text-xs: calc(0.75rem * var(--ui-text-scale, 1));`,
      `--text-3xs: calc(10px * var(--ui-text-scale, 1));`,
      `<span className="text-[10px]">`,
      `<h1 className="text-3xl">`,
      `style={{ fontSize: 16 }}`,
      `font: var(--text-ui-sm);`,
      `font-size: calc(13px * var(--ui-text-scale, 1));`,
      `--text-sm--line-height: calc(1.25rem * var(--ui-text-scale, 1));`,
      `font-size: 0.857em;`,
      `<span className="text-xs">`,
    ].join("\n");

    expect(offScaleLines(source)).toHaveLength(8);
  });

  it("uses only type utilities the stylesheet defines", () => {
    const defined = new Set(
      [
        ...readFileSync(join(__dirname, "app.css"), "utf8").matchAll(/^\s*\.(type-[\w-]+)\s*\{/gm),
      ].map((match) => match[1])
    );
    const undefinedUses = ROOTS.flatMap(sourceFiles)
      .filter((path) => path.endsWith(".tsx"))
      .flatMap((path) =>
        [...readFileSync(path, "utf8").matchAll(/className="([^"]*)"/g)]
          .flatMap(([, classes = ""]) => classes.split(/\s+/))
          .filter((name) => name.startsWith("type-") && !defined.has(name))
          .map((name) => `${path}: ${name}`)
      );

    expect(undefinedUses).toEqual([]);
  });

  it("sets no weight beside a type utility that the utility's own weight would override", () => {
    const sample = [
      `"type-body truncate font-medium"`,
      `"type-body truncate font-medium!"`,
      "`type-ui-sm ${x} font-semibold`",
      `"type-mono font-semibold"`,
    ].join("\n");
    expect(overriddenWeights(sample, new Set(["type-body", "type-ui-sm"]))).toEqual([
      `"type-body truncate font-medium"`,
      "`type-ui-sm ${x} font-semibold`",
    ]);

    const weighted = new Set(
      [
        ...readFileSync(join(__dirname, "app.css"), "utf8").matchAll(
          /^\s*\.(type-[\w-]+)\s*\{[^}]*font-weight/gm
        ),
      ].map((match) => match[1] ?? "")
    );
    const offenders = ROOTS.flatMap(sourceFiles)
      .filter((path) => /\.tsx?$/.test(path))
      .flatMap((path) =>
        overriddenWeights(readFileSync(path, "utf8"), weighted).map((s) => `${path}: ${s}`)
      );

    expect(offenders).toEqual([]);
  });

  it("sets no size the scale doesn't name in a desktop or UI source file", () => {
    const offenders = ROOTS.flatMap(sourceFiles).flatMap((path) =>
      offScaleLines(readFileSync(path, "utf8")).map((line) => `${path}: ${line}`)
    );

    expect(offenders).toEqual([]);
  });
});
