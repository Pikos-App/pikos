import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../..");

/** Where the popover's shadow may be named: the token's definition and the one surface. */
const SHADOW_OWNERS = new Set(["app.css", "shared/components/floatingPanel.ts"]);

function sourceFiles(): string[] {
  return readdirSync(SRC, { encoding: "utf8", recursive: true }).filter(
    (path) => /\.(tsx?|css)$/.test(path) && !path.includes(".test.")
  );
}

/** A floating surface drawn its own way: the web's stock shadows, a black scrim, or a shadow
 *  hard-coded in a stylesheet. */
function ownFloatingRecipes(source: string): string[] {
  return (
    source.match(/\bshadow-(?:md|lg|xl|2xl)\b|\bbg-black\/\d+|box-shadow:[^;]*oklch\(0 0 0/g) ?? []
  );
}

describe("everything that floats draws on the one surface", () => {
  it("finds a stock shadow, a scrim and a hard-coded shadow, and passes the tokens", () => {
    const source = [
      `"rounded-lg shadow-lg" "bg-black/50" "shadow-(--shadow-app-popover)" "shadow-xs"`,
      `.bar { box-shadow: 0 4px 6px oklch(0 0 0 / 0.3); }`,
      `.match { box-shadow: 0 0 0 1px oklch(0.75 0.15 85 / 0.7); }`,
    ].join("\n");

    expect(ownFloatingRecipes(source)).toEqual([
      "shadow-lg",
      "bg-black/50",
      "box-shadow: 0 4px 6px oklch(0 0 0",
    ]);
  });

  it("draws no floating surface its own way", () => {
    const offenders = sourceFiles().flatMap((path) =>
      ownFloatingRecipes(readFileSync(join(SRC, path), "utf8")).map((match) => `${path}: ${match}`)
    );

    expect(offenders).toEqual([]);
  });

  it("names the popover's shadow only in floatingPanel.ts", () => {
    const offenders = sourceFiles().filter(
      (path) =>
        !SHADOW_OWNERS.has(path) &&
        readFileSync(join(SRC, path), "utf8").includes("--shadow-app-popover")
    );

    expect(offenders).toEqual([]);
  });
});
