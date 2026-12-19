import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname);

/** Names of two words or more, removed before the words are read, so their later capitals pass. */
const PROPER_PHRASES = ["Google Calendar", "Quick Add"];

/**
 * Words that keep their capital mid-sentence: names of products, platforms, folders, days and
 * Pikos's own views. A word in all capitals or with an inner capital (CSV, iCloud, macOS) passes unlisted.
 */
const PROPER_NOUNS = new Set([
  "Apple",
  "Bear",
  "Downloads",
  "Finder",
  "Fri",
  "Google",
  "Inbox",
  "Linux",
  "Mac",
  "Markdown",
  "Notion",
  "Obsidian",
  "Pikos",
  "Safari",
  "Settings",
  "Today",
  "Todoist",
  "Upcoming",
  "Windows",
]);

/** The visible-copy slots read: a label-like JSX attribute or object key with a string, or one-line JSX text. */
const COPY_PATTERNS = [
  /\b(?:label|title|aria-label|placeholder|description|heading)\s*[=:]\s*"([^"{}]+)"/g,
  />([A-Z][^<>{}"`]*)</g,
];

function componentFiles(dir: string): string[] {
  return readdirSync(dir, { encoding: "utf8", recursive: true })
    .filter(
      (path) =>
        path.endsWith(".tsx") && !path.includes(".test.") && !path.includes("components/ui/")
    )
    .map((path) => join(dir, path));
}

function titleCasedWords(text: string): string[] {
  const withoutNames = PROPER_PHRASES.reduce(
    (rest, phrase) => rest.split(phrase).join("name"),
    text
  );
  const sentences = withoutNames.split(/[.?!:;·—–(]\s*/);

  return sentences.flatMap((sentence) =>
    sentence
      .trim()
      .split(/\s+/)
      .slice(1)
      .filter((word) => /^[A-Z][a-z]+$/.test(word) && !PROPER_NOUNS.has(word))
  );
}

function titleCaseLabels(source: string): string[] {
  return COPY_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)]
      .map((match) => match[1] ?? "")
      .filter((text) => titleCasedWords(text).length > 0)
  );
}

describe("desktop copy is sentence case", () => {
  it("finds a Title Case label in each copy slot", () => {
    const source = [
      `<Button label="New Folder" />`,
      `{ key: "x", label: "Scheduled Start" }`,
      `<h2 className="a">Import Preview</h2>`,
      `<Button aria-label="Open in Pikos" title="Export page as Markdown" />`,
      `<p>Sync with iCloud. Then Settings opens.</p>`,
      `<Button label="Open Quick Add" title="Connect Google Calendar" />`,
    ].join("\n");

    expect(titleCaseLabels(source)).toEqual(["New Folder", "Scheduled Start", "Import Preview"]);
  });

  it("writes every label in a desktop component in sentence case", () => {
    const offenders = componentFiles(SRC).flatMap((file) =>
      titleCaseLabels(readFileSync(file, "utf8")).map(
        (label) => `${relative(SRC, file)}: "${label}"`
      )
    );

    expect(offenders).toEqual([]);
  });
});
