import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { __unstable__loadDesignSystem } from "tailwindcss";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";

const NODE_MODULES = join(__dirname, "../node_modules");

/** Classes no stylesheet styles, kept as handles for e2e selectors. */
const HOOK_CLASSES = new Set(["table-toolbar", "editor-code-block"]);

const GROUP_MARKER = /^(group|peer)(\/[\w-]+)?$/;

const EQUALITY = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

type DesignSystem = Awaited<ReturnType<typeof __unstable__loadDesignSystem>>;
type CompileOptions = NonNullable<Parameters<typeof __unstable__loadDesignSystem>[1]>;
type LoadedModule = Awaited<ReturnType<NonNullable<CompileOptions["loadModule"]>>>["module"];

let designSystem: DesignSystem;

function stylesheetPath(id: string, base: string): string {
  const isRelative = id.startsWith(".");

  if (isRelative) return join(base, id);

  const packageDir = join(NODE_MODULES, id);
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as {
    exports: { ".": { style: string } };
  };

  return join(packageDir, manifest.exports["."].style);
}

function loadAppDesignSystem(): Promise<DesignSystem> {
  return __unstable__loadDesignSystem(readFileSync(join(__dirname, "app.css"), "utf8"), {
    base: __dirname,
    loadModule: async (id) => {
      const module = (await import(pathToFileURL(join(NODE_MODULES, id)).href)) as {
        default: LoadedModule;
      };

      return { base: NODE_MODULES, module: module.default, path: id };
    },
    loadStylesheet: (id, base) => {
      const path = stylesheetPath(id, base);

      return Promise.resolve({ base: dirname(path), content: readFileSync(path, "utf8"), path });
    },
  });
}

/**
 * Every class-list string in a `className` (or `*ClassName`) attribute or a `cn(...)` call.
 * A word touching a template substitution is dropped, since it is only part of a class.
 */
function classStrings(source: string): string[] {
  const file = ts.createSourceFile(
    "source.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const strings: string[] = [];

  const collect = (node: ts.Node): void => {
    const parent = node.parent;
    const isComparand = ts.isBinaryExpression(parent) && EQUALITY.has(parent.operatorToken.kind);
    const isKey =
      ts.isElementAccessExpression(parent) ||
      ts.isCaseClause(parent) ||
      (ts.isPropertyAssignment(parent) && parent.name === node);

    if (isComparand || isKey) return;

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      strings.push(node.text);
      return;
    }

    if (ts.isTemplateExpression(node)) {
      strings.push(node.head.text.replace(/\S+$/, ""));
      for (const span of node.templateSpans) {
        collect(span.expression);
        strings.push(span.literal.text.replace(/^\S+/, "").replace(/\S+$/, ""));
      }
      return;
    }

    ts.forEachChild(node, collect);
  };

  const visit = (node: ts.Node): void => {
    const isClassAttribute =
      ts.isJsxAttribute(node) && /^className$|ClassName$/.test(node.name.getText());
    const isCnCall = ts.isCallExpression(node) && node.expression.getText() === "cn";

    if (isClassAttribute || isCnCall) {
      collect(node);
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(file);

  return strings;
}

function stylesheetClasses(): Set<string> {
  const cssFiles = readdirSync(__dirname, { encoding: "utf8", recursive: true }).filter((path) =>
    path.endsWith(".css")
  );

  return new Set(
    cssFiles.flatMap((path) =>
      [...readFileSync(join(__dirname, path), "utf8").matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(
        (match) => match[1] ?? ""
      )
    )
  );
}

function unknownClasses(source: string, known: Set<string>): string[] {
  const names = [...new Set(classStrings(source).flatMap((text) => text.split(/\s+/)))].filter(
    (name) => name !== "" && !known.has(name) && !GROUP_MARKER.test(name) && !HOOK_CLASSES.has(name)
  );
  const css = designSystem.candidatesToCss(names);

  return names.filter((_, index) => css[index] === null);
}

beforeAll(async () => {
  designSystem = await loadAppDesignSystem();
});

describe("every desktop class name is one Tailwind or a stylesheet defines", () => {
  it("finds a fused class and leaves real ones, comparisons and partial template words alone", () => {
    const source = [
      `<div className="flexitems-center gap-2" />`,
      `<div className={cn("flex items-center", isOpen && "bg-primary/10", { "font-semibold": active })} />`,
      `<div className={variant === "compact" ? "py-1" : "py-2"} />`,
      `<div className={\`w-\${size} text-ink-secondary\`} />`,
      `<div className="group/row peer" />`,
    ].join("\n");

    expect(unknownClasses(source, new Set())).toEqual(["flexitems-center"]);
  });

  it("uses no class that generates no CSS in a desktop source file", () => {
    const known = stylesheetClasses();
    const offenders = readdirSync(__dirname, { encoding: "utf8", recursive: true })
      .filter((path) => /\.tsx?$/.test(path) && !path.includes(".test."))
      .flatMap((path) =>
        unknownClasses(readFileSync(join(__dirname, path), "utf8"), known).map(
          (name) => `${path}: ${name}`
        )
      );

    expect(offenders).toEqual([]);
  });
});
