import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const REPO = join(__dirname, "../../..");

/** Where the app's visible copy is written. Core's storage adapters are left out: their messages
 *  are internal conflicts that mirror the Rust writer's. */
const COPY_ROOTS = [
  { dir: join(__dirname), skip: [] as string[] },
  { dir: join(REPO, "packages/core/src"), skip: ["adapters/"] },
];

/** A contraction or possessive with a straight mark, or one written as an entity in JSX. The
 *  date-fns literal `'T'` is format syntax, not copy, so it is removed first. */
const STRAIGHT_APOSTROPHE = /[A-Za-z]'[A-Za-z]|s' |&apos;|&#39;/;

const TEXT_KINDS = new Set([
  ts.SyntaxKind.JsxText,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);

function sourceFiles(dir: string, skip: string[]): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true })
    .filter(
      (path) =>
        /\.tsx?$/.test(path) &&
        !path.includes(".test.") &&
        !path.endsWith(".d.ts") &&
        !skip.some((prefix) => path.startsWith(prefix))
    )
    .map((path) => join(dir, path));
}

/** A log line is for whoever reads the log, not copy. */
function isInLogCall(node: ts.Node): boolean {
  for (let parent = node.parent; !ts.isSourceFile(parent); parent = parent.parent) {
    const isLog =
      ts.isCallExpression(parent) &&
      /^(log|logger|console)\.|createLogger$/.test(parent.expression.getText());
    if (isLog) return true;
  }
  return false;
}

function straightApostrophes(fileName: string, source: string): string[] {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];

  function visit(node: ts.Node) {
    if (TEXT_KINDS.has(node.kind)) {
      const text = node.getText().replace(/'T'/g, "");
      if (STRAIGHT_APOSTROPHE.test(text) && !isInLogCall(node)) found.push(text.trim());
    }
    ts.forEachChild(node, visit);
  }

  visit(file);
  return found;
}

describe("visible copy uses curly apostrophes", () => {
  it("finds a straight apostrophe in each kind of copy, and leaves code alone", () => {
    const source = [
      `const a = "Couldn't save";`,
      "const b = `Pikos can't reach ${name}`;",
      `const c = <p>Pages you haven&apos;t filed</p>;`,
      `const d = <p>The pages' dates</p>;`,
      `const e = "Couldn’t save";`,
      `const f = format(day, "yyyy-MM-dd'T'HH:mm:ss");`,
      `const g = document.querySelector("[data-selected='true']");`,
      `log.warn("the rule isn't loaded");`,
      `// a comment that isn't copy`,
    ].join("\n");

    expect(straightApostrophes("sample.tsx", source)).toEqual([
      `"Couldn't save"`,
      "`Pikos can't reach ${",
      "Pages you haven&apos;t filed",
      "The pages' dates",
    ]);
  });

  it("writes every apostrophe in the app's copy as ’", () => {
    const offenders = COPY_ROOTS.flatMap(({ dir, skip }) =>
      sourceFiles(dir, skip).flatMap((file) =>
        straightApostrophes(file, readFileSync(file, "utf8")).map(
          (text) => `${relative(REPO, file)}: ${text}`
        )
      )
    );

    expect(offenders).toEqual([]);
  });
});
