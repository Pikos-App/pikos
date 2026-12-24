import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { NoopPlatformAdapter } from "@pikos/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { setPlatform } from "@/shared/platform";

import { editorExtensions } from "../components/EditorPane";
import { FindContentPopover } from "../components/FindContentPopover";
import { attachPageMenu, type PageMenuId, runPageMenuCommand } from "./pageMenu";

const MENU_RS = readFileSync(resolve(__dirname, "../../../../src-tauri/src/menu.rs"), "utf8");

/** The Format menu's marks and their keys, read from the Rust menu so a key changed there is checked. */
function formatMarks(): { accelerator: string; id: PageMenuId }[] {
  const mark = /\("(format_[a-z]+)", "[^"]+", "([^"]+)"\)/g;

  return [...MENU_RS.matchAll(mark)].map(([, id = "", accelerator = ""]) => ({
    accelerator,
    id: id as PageMenuId,
  }));
}

function formatBlocks(): PageMenuId[] {
  return [...MENU_RS.matchAll(/\("(block_[a-z0-9_]+)", "[^"]+"\)/g)].map(
    ([, id = ""]) => id as PageMenuId
  );
}

/** Presses a Tauri accelerator in the page body. Ctrl stands for Cmd, as ProseMirror reads it off a Mac. */
function pressInBody(editor: Editor, accelerator: string) {
  const parts = accelerator.split("+");
  const key = (parts.pop() ?? "").toLowerCase();
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ctrlKey: parts.includes("CmdOrCtrl"),
      key,
      shiftKey: parts.includes("Shift"),
    })
  );
}

function openPage(text: string): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    content: { content: [{ content: [{ text, type: "text" }], type: "paragraph" }], type: "doc" },
    element,
    extensions: editorExtensions,
  });
  editor.commands.selectAll();

  return editor;
}

let platform: NoopPlatformAdapter;
let detach: (() => void) | null = null;

beforeEach(() => {
  platform = new NoopPlatformAdapter();
  setPlatform(platform);
});

afterEach(() => {
  detach?.();
  detach = null;
  setPlatform(null);
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function attach(editor: Editor, focused = true) {
  vi.spyOn(editor, "isFocused", "get").mockReturnValue(focused);
  detach = attachPageMenu(editor);
}

describe("the Format menu", () => {
  // qa: WIN-12:5
  it("gives each mark the effect its key has in the page body", () => {
    const marks = formatMarks();
    expect(marks.map(({ id }) => id)).toEqual([
      "format_bold",
      "format_italic",
      "format_underline",
      "format_strike",
      "format_code",
    ]);

    for (const { accelerator, id } of marks) {
      const fromMenu = openPage("Some words");
      attach(fromMenu);
      runPageMenuCommand(id);
      detach?.();

      const fromKey = openPage("Some words");
      pressInBody(fromKey, accelerator);

      expect(fromMenu.getJSON(), `${id} changes the page`).not.toEqual(
        openPage("Some words").getJSON()
      );
      expect(fromKey.getJSON(), `${id} and ${accelerator} agree`).toEqual(fromMenu.getJSON());
    }
  });

  // qa: WIN-12:5
  it("turns the selected text into each block type the slash menu offers", () => {
    const blocks = formatBlocks().filter((id) => id !== "block_image");
    expect(blocks).toHaveLength(10);

    for (const id of blocks) {
      const editor = openPage("Some words");
      const before = editor.getJSON();
      attach(editor);

      runPageMenuCommand(id);

      expect(editor.getJSON(), `${id} changes the page`).not.toEqual(before);
      detach?.();
    }
  });

  it("leaves the body alone while focus is elsewhere, such as the title", () => {
    const editor = openPage("Some words");
    const before = editor.getJSON();
    attach(editor, false);

    runPageMenuCommand("format_bold");
    runPageMenuCommand("block_heading_1");

    expect(editor.getJSON()).toEqual(before);
  });

  // qa: WIN-12:5
  it("is dimmed until a page is open, and again once it closes", () => {
    const editor = openPage("Some words");

    attach(editor);
    detach?.();
    detach = null;

    const toggles = platform.calls
      .filter(({ method }) => method === "setPageMenuEnabled")
      .map(({ args }) => args[0]);
    expect(toggles).toEqual([true, false]);
    expect(MENU_RS.match(/\.enabled\(false\)/g)).toHaveLength(8);
  });
});

describe("Edit › Find", () => {
  function renderFind(text: string) {
    const editor = openPage(text);
    editor.commands.setTextSelection(0);
    attach(editor);
    render(
      <TooltipProvider>
        <FindContentPopover editor={editor} scroller={{ current: null }} />
      </TooltipProvider>
    );

    return editor;
  }

  // qa: WIN-12:5
  it("opens the find bar as ⌘F does", () => {
    renderFind("one two one");

    act(() => runPageMenuCommand("find"));

    expect(screen.getByPlaceholderText("Find…")).toBeInTheDocument();
  });

  // qa: WIN-12:5
  it("steps through the matches with Find Next and Find Previous", () => {
    renderFind("one two one three one");
    act(() => runPageMenuCommand("find"));
    fireEvent.change(screen.getByPlaceholderText("Find…"), { target: { value: "one" } });
    expect(screen.getByText("1 of 3")).toBeInTheDocument();

    act(() => runPageMenuCommand("find_next"));
    act(() => runPageMenuCommand("find_next"));
    expect(screen.getByText("3 of 3")).toBeInTheDocument();

    act(() => runPageMenuCommand("find_previous"));
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
  });

  it("opens the find bar on Find Next when it is closed", () => {
    renderFind("one two");

    act(() => runPageMenuCommand("find_next"));

    expect(screen.getByPlaceholderText("Find…")).toBeInTheDocument();
  });

  it("searches for the selected text with Use Selection for Find", () => {
    const editor = renderFind("one two three");
    editor.commands.setTextSelection({ from: 5, to: 8 });

    act(() => runPageMenuCommand("find_use_selection"));

    expect(screen.getByPlaceholderText("Find…")).toHaveValue("two");
  });
});
