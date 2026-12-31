import { describe, expect, it } from "vitest";

import { parseInput } from "./parser";
import { quickAddHighlightTokens } from "./quickAddHighlight";

function read(line: string, title: string): [string, string][] {
  return quickAddHighlightTokens(line, title).map((token) => [
    line.slice(token.start, token.end),
    token.kind,
  ]);
}

describe("quickAddHighlightTokens", () => {
  it("marks the words the parser took by what they are", () => {
    expect(
      read("Call the dentist tomorrow at 3pm !high #health ~Personal", "Call the dentist")
    ).toEqual([
      ["tomorrow at 3pm", "when"],
      ["!high", "priority"],
      ["#health", "tag"],
      ["~Personal", "folder"],
    ]);
  });

  it("reads a run of date and time words as one phrase, and splits it where a title word sits", () => {
    expect(read("Lunch tomorrow at noon with Sam", "Lunch with Sam")).toEqual([
      ["tomorrow at noon", "when"],
    ]);
    expect(read("Gym tomorrow #fit at 6pm", "Gym")).toEqual([
      ["tomorrow", "when"],
      ["#fit", "tag"],
      ["at 6pm", "when"],
    ]);
  });

  it("finds a marker in the middle of the title where it was typed", () => {
    expect(read("Buy #home milk", "Buy milk")).toEqual([["#home", "tag"]]);
    expect(read("Pack #errand-1 bags", "Pack bags")).toEqual([["#errand-1", "tag"]]);
  });

  it("does not mark a title word that repeats a date word", () => {
    expect(read("Plan tomorrow tomorrow", "Plan tomorrow")).toEqual([["tomorrow", "when"]]);
  });

  it("keeps a title word whose case or accent the parser changed", () => {
    expect(read("call Mom today", "Call mom")).toEqual([["today", "when"]]);
    expect(read("Café today", "cafe")).toEqual([["today", "when"]]);
  });

  it("keeps a title word the parser moved an end mark onto", () => {
    expect(read("Call the dentist thursday 3pm !", "Call the dentist!")).toEqual([
      ["thursday 3pm", "when"],
    ]);
    expect(read("Lunch tomorrow? with Sam", "Lunch? with Sam")).toEqual([["tomorrow", "when"]]);
    expect(read("Party tomorrow ! !", "Party!!")).toEqual([["tomorrow", "when"]]);
  });

  it("keeps an end mark the parser dropped with the word it ends", () => {
    expect(read("Call mum at 3 p.m. #family.", "Call mum")).toEqual([
      ["at 3 p.m.", "when"],
      ["#family.", "tag"],
    ]);
  });

  it("reads everything after the note marker as the note", () => {
    expect(read("Groceries today // eggs, milk", "Groceries")).toEqual([
      ["today", "when"],
      ["// eggs, milk", "note"],
    ]);
  });

  it("lights the date after a web address, which isn't a note", () => {
    expect(read("read https://example.com tomorrow", "read https://example.com")).toEqual([
      ["tomorrow", "when"],
    ]);
  });

  it("marks nothing on a line the parser left alone", () => {
    expect(read("Water the plants", "Water the plants")).toEqual([]);
    expect(read("", "")).toEqual([]);
  });

  it("agrees with the parser while a priority is being typed", () => {
    const line = "Call the dentist thursday 3pm !";
    const result = parseInput(line, new Date(2026, 2, 16));
    const title = result.type === "finite" ? (result.inputs[0]?.title ?? "") : result.input.title;

    expect(read(line, title)).toEqual([["thursday 3pm", "when"]]);
  });

  it("agrees with the parser on the line the phone is tested with", () => {
    const line = "Call the dentist tomorrow at 3pm !high #health";
    const result = parseInput(line, new Date(2026, 2, 16));
    const title = result.type === "finite" ? (result.inputs[0]?.title ?? "") : result.input.title;

    expect(read(line, title).map(([word]) => word)).toEqual([
      "tomorrow at 3pm",
      "!high",
      "#health",
    ]);
  });
});
