import { Editor } from "@tiptap/core";
import { describe, expect, it } from "vitest";

import { editorExtensions } from "../components/EditorPane";
import { createFindPlugin, type FindParams, WHOLE_DOC, wordsToFind } from "./findDecorations";

const BLOCK_TEXTS = ["fox 0", "fox 1", "fox 2", "fox 3", "fox 4"];

function editorOf(texts: string[]): Editor {
  const content = texts.map((text) => ({
    content: [{ text, type: "text" }],
    type: "paragraph",
  }));
  return new Editor({
    content: { content, type: "doc" },
    element: document.createElement("div"),
    extensions: editorExtensions,
  });
}

function drawn(params: FindParams): string[] {
  const editor = editorOf(BLOCK_TEXTS);
  editor.registerPlugin(createFindPlugin({ current: params }));

  const marks = [...editor.view.dom.querySelectorAll(".find-match")];
  const result = marks.map((mark) => {
    const block = mark.closest("p")?.textContent ?? "";
    return mark.classList.contains("find-match-active") ? `${block}*` : block;
  });
  editor.destroy();

  return result;
}

describe("find decorations", () => {
  it("draws every match when the whole page is in range", () => {
    expect(drawn({ activeIndex: 1, flash: false, query: "fox", range: WHOLE_DOC })).toEqual([
      "fox 0",
      "fox 1*",
      "fox 2",
      "fox 3",
      "fox 4",
    ]);
  });

  it("draws only matches in range, plus the active one outside it", () => {
    const blockSize = "fox 0".length + 2;
    const range = { from: 2 * blockSize, to: 3 * blockSize };

    expect(drawn({ activeIndex: 4, flash: false, query: "fox", range })).toEqual([
      "fox 2",
      "fox 4*",
    ]);
    expect(drawn({ activeIndex: 0, flash: false, query: "fox", range })).toEqual([
      "fox 0*",
      "fox 2",
    ]);
  });
});

describe("the words a search hands Find", () => {
  const editor = editorOf(["Coupon: check RetailMeNot first", "Delivery address: home"]);

  it("are the searched words as typed when the page holds them together", () => {
    expect(wordsToFind(editor.state.doc, "check retail")).toBe("check retail");
  });

  it("are the first word the page holds when the words are apart", () => {
    expect(wordsToFind(editor.state.doc, "coupon home")).toBe("coupon");
    expect(wordsToFind(editor.state.doc, "parcel home")).toBe("home");
  });

  it("flash the match a search opens the page at", () => {
    const flashing = editorOf(["fox 0"]);
    flashing.registerPlugin(
      createFindPlugin({ current: { activeIndex: 0, flash: true, query: "fox", range: WHOLE_DOC } })
    );

    expect(flashing.view.dom.querySelector(".find-match-flash")?.textContent).toBe("fox");
    flashing.destroy();
  });
});
