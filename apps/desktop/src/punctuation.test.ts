import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname);
const MENU = join(__dirname, "../src-tauri/src/menu.rs");

/** Three dots closing a word inside a string or JSX text, where "…" is the one character. */
const THREE_DOTS = /[A-Za-z]\.{3}["'`<]/;

/** A Rust string literal holding an em dash, which the menu bar's words never carry. */
const EM_DASH_IN_STRING = /"[^"\n]*—[^"\n]*"/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true }).filter(
    (path) => /\.tsx?$/.test(path) && !path.includes(".test.")
  );
}

function matchingLines(source: string, pattern: RegExp): string[] {
  return source
    .split("\n")
    .filter((line) => pattern.test(line))
    .map((line) => line.trim());
}

describe("desktop copy keeps its punctuation", () => {
  it("finds three dots and an em dash in a string", () => {
    expect(matchingLines(`<p>Importing...</p>\nlabel: "Export…"`, THREE_DOTS)).toEqual([
      "<p>Importing...</p>",
    ]);
    expect(
      matchingLines(`.comments(Some("Notes — local"))\n// a — comment`, EM_DASH_IN_STRING)
    ).toEqual([`.comments(Some("Notes — local"))`]);
  });

  it("writes an ellipsis as one character in every desktop source file", () => {
    const offenders = sourceFiles(SRC).flatMap((path) =>
      matchingLines(readFileSync(join(SRC, path), "utf8"), THREE_DOTS).map(
        (line) => `${path}: ${line}`
      )
    );

    expect(offenders).toEqual([]);
  });

  it("puts no em dash in the menu bar's words", () => {
    expect(matchingLines(readFileSync(MENU, "utf8"), EM_DASH_IN_STRING)).toEqual([]);
  });
});
