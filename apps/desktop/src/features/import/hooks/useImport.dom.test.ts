import type { JSONContent } from "@tiptap/core";
import { afterAll, describe, expect, it } from "vitest";

import { convertMarkdownToTiptap, insertBlankLineParagraphs } from "./useImport";

const p = (text: string): JSONContent => ({
  content: [{ text, type: "text" }],
  type: "paragraph",
});

const emptyP: JSONContent = { type: "paragraph" };

const doc = (...nodes: JSONContent[]): JSONContent => ({
  content: nodes,
  type: "doc",
});

function convert(md: string): JSONContent {
  return JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
}

function nodeTypes(json: JSONContent): string[] {
  return (json.content ?? []).map((n) => n.type ?? "unknown");
}

function isEmptyParagraph(node: JSONContent): boolean {
  return node.type === "paragraph" && (!node.content || node.content.length === 0);
}

function textOf(node: JSONContent): string {
  if (!node.content) return "";
  return node.content
    .filter((c) => c.type === "text")
    .map((c) => c.text ?? "")
    .join("");
}

describe("insertBlankLineParagraphs", () => {
  it("returns unchanged when fewer than 2 nodes", () => {
    const json = doc(p("only one"));
    expect(insertBlankLineParagraphs(json, [])).toEqual(json);
  });

  it("inserts each gap's empty paragraphs after its block", () => {
    const json = doc(p("A"), p("B"), p("C"));
    const result = insertBlankLineParagraphs(json, [0, 2]);
    expect(result.content).toEqual([p("A"), p("B"), emptyP, emptyP, p("C")]);
  });

  it("returns unchanged for empty doc", () => {
    const json: JSONContent = { content: [], type: "doc" };
    expect(insertBlankLineParagraphs(json, [])).toEqual(json);
  });

  it("returns unchanged when content is undefined", () => {
    const json: JSONContent = { type: "doc" };
    expect(insertBlankLineParagraphs(json, [])).toEqual(json);
  });

  it("inserts nothing where the counts fall short", () => {
    const json = doc(p("A"), p("B"), p("C"));
    const result = insertBlankLineParagraphs(json, [1]);
    expect(result.content).toEqual([p("A"), emptyP, p("B"), p("C")]);
  });
});

describe("convertMarkdownToTiptap", () => {
  afterAll(() => {
    // Shared editor cleanup isn't strictly needed (process exits), but be tidy
  });

  it("converts a simple paragraph", () => {
    const json = convert("Hello world");
    expect(nodeTypes(json)).toEqual(["paragraph"]);
    expect(textOf(json.content![0]!)).toBe("Hello world");
  });

  it("converts single \\n to hardBreak (Obsidian behavior)", () => {
    const json = convert("Line one\nLine two");
    expect(json.content).toHaveLength(1);
    const para = json.content![0]!;
    expect(para.type).toBe("paragraph");
    const types = (para.content ?? []).map((c) => c.type);
    expect(types).toContain("hardBreak");
  });

  it("converts \\n\\n to two paragraphs with nothing between", () => {
    const json = convert("Paragraph one\n\nParagraph two");
    expect(json.content!.filter(isEmptyParagraph)).toHaveLength(0);
    expect(json.content!.map(textOf)).toEqual(["Paragraph one", "Paragraph two"]);
  });

  it("keeps each blank line past the first as an empty paragraph", () => {
    const json = convert("A\n\n\n\nB");
    expect(json.content!.map(textOf)).toEqual(["A", "", "", "B"]);
  });

  it("leaves a blank line inside a loose list to the list, not the next gap", () => {
    const json = convert("- one\n\n- two\n\nA\n\n\nB");
    expect(nodeTypes(json)).toEqual(["bulletList", "paragraph", "paragraph", "paragraph"]);
    expect(json.content!.slice(1).map(textOf)).toEqual(["A", "", "B"]);
  });

  it("leaves blank lines inside a code block to the code block", () => {
    const json = convert("```\nx\n\n\n\ny\n```\n\nA\n\nB");
    expect(json.content!.slice(1).map(textOf)).toEqual(["A", "B"]);
  });

  it("counts the blank lines after a list that ends the gap", () => {
    const json = convert("- one\n- two\n\n\n\nA");
    expect(json.content!.slice(1).map(textOf)).toEqual(["", "", "A"]);
  });

  it("reads a line of spaces as a blank line", () => {
    const json = convert("A\n\n   \nB");
    expect(json.content!.map(textOf)).toEqual(["A", "", "B"]);
  });

  it("converts headings", () => {
    const json = convert("# Title\n\nBody text");
    const types = nodeTypes(json);
    expect(types).toContain("heading");
    expect(types).toContain("paragraph");
  });

  it("converts bullet lists", () => {
    const json = convert("- Item one\n- Item two");
    const types = nodeTypes(json);
    expect(types).toContain("bulletList");
  });

  it("converts task lists", () => {
    const json = convert("- [ ] Todo\n- [x] Done");
    const types = nodeTypes(json);
    expect(types).toContain("taskList");
  });

  it("converts bold and italic inline marks", () => {
    const json = convert("**bold** and *italic*");
    const para = json.content![0]!;
    const marks = (para.content ?? []).flatMap((c) => (c.marks ?? []).map((m) => m.type));
    expect(marks).toContain("bold");
    expect(marks).toContain("italic");
  });

  it("handles empty input", () => {
    const json = convert("");
    expect(json.type).toBe("doc");
  });

  it("handles mixed content: heading, paragraphs with blank lines, list", () => {
    const md = "# Notes\n\nFirst paragraph\n\nSecond paragraph\n\n- bullet one\n- bullet two";
    const json = convert(md);
    const types = nodeTypes(json);
    expect(types).toEqual(["heading", "paragraph", "paragraph", "bulletList", "paragraph"]);
    expect(json.content!.filter(isEmptyParagraph)).toHaveLength(1);
  });
});
