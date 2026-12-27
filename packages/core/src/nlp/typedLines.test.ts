import { describe, expect, it } from "vitest";

import typedLines from "../../../../crates/pikos-core/tests/corpus/typed-lines.json";
import { type ParsedInput, parseInput } from "./parser";
import { quickAddHighlightTokens } from "./quickAddHighlight";

/** Lines as people type and dictate them, with what each one means written by hand. The Rust parser
 * is graded on the same file in `crates/pikos-core/tests/typed_lines.rs`. `why` says why a line is
 * read the way it is when another reading was possible. */
interface TypedLine {
  line: string;
  /** When it was typed, if not the file's own `now`. */
  now?: string;
  title: string;
  start?: string;
  /** One per page, for a line that makes several. */
  starts?: string[];
  end?: string;
  minutes?: number;
  rrule?: string;
  tags?: string[];
  folder?: string;
  priority?: string;
  reminders?: number[];
  body?: string;
  why?: string;
}

const { cases, now }: { cases: TypedLine[]; now: string } = typedLines;

function read(typed: TypedLine): Omit<TypedLine, "line" | "now" | "why"> {
  const result = parseInput(typed.line, new Date(typed.now ?? now));
  const input: ParsedInput = result.type === "finite" ? result.inputs[0]! : result.input;

  return {
    title: input.title,
    ...(result.type === "finite"
      ? { starts: result.inputs.map((page) => page.scheduledStart ?? "") }
      : input.scheduledStart && { start: input.scheduledStart }),
    ...(input.scheduledEnd && { end: input.scheduledEnd }),
    ...(input.durationMinutes !== undefined && { minutes: input.durationMinutes }),
    ...(result.type === "recurring" && { rrule: result.rrule }),
    ...(input.tags.length > 0 && { tags: input.tags }),
    ...(input.folderQuery && { folder: input.folderQuery }),
    ...(input.priority && { priority: input.priority }),
    ...(input.reminderMinutes && { reminders: input.reminderMinutes }),
    ...(input.content && { body: input.content }),
  };
}

describe("lines the way people type them", () => {
  it.each(cases)("$line", (typed) => {
    const { line: _line, now: _now, why: _why, ...expected } = typed;
    expect(read(typed)).toEqual(expected);
  });
});

describe("what was read is lit in the line", () => {
  const read = cases.filter(({ rrule, start, starts }) => rrule ?? start ?? starts);

  it.each(read)("$line", ({ line, title }) => {
    const lit = quickAddHighlightTokens(line, title).map((token) => token.kind);
    expect(lit).toContain("when");
  });
});

describe("a renamed page keeps every word it isn't using", () => {
  it.each([
    "call mom tmrw at 3",
    "rent every 1st",
    "gym every morning",
    "yoga weeknights 7pm",
    "dentist tues 3ish",
    "trip fri - sun",
  ])("%s", (line) => {
    const result = parseInput(line, new Date(now), { rename: true });
    expect(result).toEqual({ input: { tags: [], title: line }, type: "single" });
  });

  it("still reads a repeat typed short", () => {
    const result = parseInput("bins every tues", new Date(now), { rename: true });
    expect(result).toEqual({
      input: { tags: [], title: "bins" },
      rrule: "FREQ=WEEKLY;BYDAY=TU",
      type: "recurring",
    });
  });
});
