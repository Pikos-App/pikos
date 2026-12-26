import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOTS = [join(__dirname), join(__dirname, "../../../packages/ui/src")];

/** The corners the Mac's design polish allows, in CSS px. A full pill or circle is not a radius. */
const RADII = new Set([0, 4, 6, 8, 12]);

/** A calendar chip's leading corners, where its folder's bar sits: a shade tighter than the 4 of
 *  its trailing ones, so the bar reads as an edge. Allowed on a leading side only. */
const BAR_EDGE_RADIUS = 3;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true })
    .filter((path) => /\.(tsx?|css)$/.test(path) && !path.includes(".test."))
    .map((path) => join(dir, path));
}

/** A rule's declarations with the selector they sit under; nested at-rules yield their inner rules. */
function cssRules(source: string): { body: string; selector: string }[] {
  return [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector = "", body = ""]) => ({
    body,
    selector: selector.trim(),
  }));
}

/** Only a link keeps the hand: chrome on the Mac takes the arrow. */
function pointerCursorsOutsideLinks(path: string, source: string): string[] {
  if (path.endsWith(".css")) {
    return cssRules(source)
      .filter(({ body, selector }) => /cursor:\s*pointer/.test(body) && !/link/.test(selector))
      .map(({ selector }) => selector);
  }

  return source.match(/\bcursor-pointer\b/g) ?? [];
}

function transitionsOfAll(source: string): string[] {
  return source.match(/\btransition-all\b|transition:\s*all\b/g) ?? [];
}

/** A curve in `transition-duration` makes the whole value invalid, so WebKit runs it in 0s. */
function durationsCarryingACurve(source: string): string[] {
  return (
    source.match(/\bduration-\[[^\]]*(?:--transition-|cubic-bezier|ease|linear|steps)[^\]]*\]/g) ??
    []
  );
}

/** The motion scale's lengths in ms; 0 is the instant step. */
const MOTION_LENGTHS = new Set([0, 150, 240, 320]);

function durationsOffTheScale(source: string): string[] {
  return [...source.matchAll(/\bduration-(?:\[(\d+)ms\]|(\d+)\b)/g)]
    .filter(([, bracketed, bare]) => !MOTION_LENGTHS.has(Number(bracketed ?? bare)))
    .map(([match]) => match);
}

function radiiOffTheSet(source: string): string[] {
  const named = source.match(/\brounded(?:-[trbl]{1,2}|-[se]{1,2})?-(?:xs|2xl|3xl|4xl)\b/g) ?? [];
  const pxValues = [
    ...source.matchAll(/\brounded(?:-[a-z]{1,2})?-\[([\d.]+)px\]/g),
    ...source.matchAll(/border-radius:\s*([\d.]+)px/g),
  ]
    .filter(([match, size]) => {
      const isBarEdge = /^rounded-[ls]-/.test(match) && Number(size) === BAR_EDGE_RADIUS;

      return !RADII.has(Number(size)) && !isBarEdge;
    })
    .map(([match]) => match);

  return [...named, ...pxValues];
}

function offenders(find: (path: string, source: string) => string[]): string[] {
  return ROOTS.flatMap(sourceFiles).flatMap((path) =>
    find(path, readFileSync(path, "utf8")).map((match) => `${path}: ${match}`)
  );
}

describe("the Mac app drops the web's habits", () => {
  it("finds a pointer cursor on chrome and passes one on a link", () => {
    const css = [
      `.bubble-toolbar-btn { color: red; cursor: pointer; }`,
      `@layer base { button { cursor: pointer; } }`,
      `.editor-content .page-link { cursor: pointer; }`,
      `.row { cursor: default; }`,
    ].join("\n");

    expect(pointerCursorsOutsideLinks("a.css", css)).toEqual([".bubble-toolbar-btn", "button"]);
    expect(pointerCursorsOutsideLinks("a.tsx", `className="flex cursor-pointer"`)).toHaveLength(1);
  });

  it("finds a transition of every property", () => {
    expect(transitionsOfAll(`"transition-all" transition: all 120ms; transition-colors`)).toEqual([
      "transition-all",
      "transition: all",
    ]);
  });

  it("finds a duration that carries a curve, which WebKit drops to 0s", () => {
    const source = [
      `duration-[var(--transition-fast)] duration-[120ms_ease] duration-(--motion-quick)`,
      `duration-[var(--motion-base)] duration-150`,
    ].join("\n");

    expect(durationsCarryingACurve(source)).toEqual([
      "duration-[var(--transition-fast)]",
      "duration-[120ms_ease]",
    ]);
  });

  it("finds a hard-coded duration off the motion scale", () => {
    const source = `duration-[120ms] duration-200 duration-150 duration-[240ms] duration-0 duration-(--motion-slow)`;

    expect(durationsOffTheScale(source)).toEqual(["duration-[120ms]", "duration-200"]);
  });

  it("finds a radius outside 4, 6, 8 and 12, but a 3 on a leading side", () => {
    const source = [
      `rounded-[5px] rounded-[6px] rounded-xs rounded-tl-2xl rounded-l-[3px] rounded-r-[3px]`,
      `border-radius: 2px; border-radius: 8px; border-radius: 50%;`,
      `rounded rounded-sm rounded-md rounded-lg rounded-xl rounded-full`,
    ].join("\n");

    expect(radiiOffTheSet(source)).toEqual([
      "rounded-xs",
      "rounded-tl-2xl",
      "rounded-[5px]",
      "rounded-r-[3px]",
      "border-radius: 2px",
    ]);
  });

  it("gives no chrome in a desktop or UI source file the pointing hand", () => {
    expect(offenders(pointerCursorsOutsideLinks)).toEqual([]);
  });

  it("transitions only named properties", () => {
    expect(offenders((_path, source) => transitionsOfAll(source))).toEqual([]);
  });

  it("gives every transition a duration WebKit can run", () => {
    expect(offenders((_path, source) => durationsCarryingACurve(source))).toEqual([]);
  });

  it("times transitions only on the motion scale", () => {
    expect(offenders((_path, source) => durationsOffTheScale(source))).toEqual([]);
  });

  it("rounds corners only by 4, 6, 8 or 12, or 3 where a folder's bar sits", () => {
    expect(offenders((_path, source) => radiiOffTheSet(source))).toEqual([]);
  });
});
