// The menu bar's Format and Find items, run against the open page. The app shell owns the one
// menu callback, so the open page's editor and find bar register here for it to call into.

import type { Editor } from "@tiptap/core";

import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

import { SLASH_COMMANDS } from "../components/SlashMenu";

const log = createLogger("pageMenu");

const MARKS = {
  format_bold: (editor: Editor) => editor.chain().focus().toggleBold().run(),
  format_code: (editor: Editor) => editor.chain().focus().toggleCode().run(),
  format_italic: (editor: Editor) => editor.chain().focus().toggleItalic().run(),
  format_strike: (editor: Editor) => editor.chain().focus().toggleStrike().run(),
  format_underline: (editor: Editor) => editor.chain().focus().toggleUnderline().run(),
};

/** Each block item runs the slash menu's command of this title, so the two can't drift apart. */
const BLOCKS = {
  block_bullet_list: "Bullet list",
  block_code_block: "Code block",
  block_heading_1: "Heading 1",
  block_heading_2: "Heading 2",
  block_heading_3: "Heading 3",
  block_horizontal_rule: "Horizontal rule",
  block_image: "Image",
  block_numbered_list: "Numbered list",
  block_quote: "Quote",
  block_table: "Table",
  block_task_list: "Task list",
};

export interface FindCommands {
  open(): void;
  openWith(words: string): void;
  next(): void;
  previous(): void;
  useSelection(): void;
}

const FIND = {
  find: (find: FindCommands) => find.open(),
  find_next: (find: FindCommands) => find.next(),
  find_previous: (find: FindCommands) => find.previous(),
  find_use_selection: (find: FindCommands) => find.useSelection(),
};

export type PageMenuId = keyof typeof MARKS | keyof typeof BLOCKS | keyof typeof FIND;

let pageEditor: Editor | null = null;
let findCommands: FindCommands | null = null;

function setMenuEnabled(enabled: boolean) {
  getPlatform()
    .setPageMenuEnabled(enabled)
    .catch((error: unknown) => log.error("could not dim or restore the page menu", error));
}

/** Enables the page's menu items while a page is open in `editor`; the returned call dims them. */
export function attachPageMenu(editor: Editor): () => void {
  pageEditor = editor;
  setMenuEnabled(true);

  return () => {
    if (pageEditor !== editor) return;

    pageEditor = null;
    setMenuEnabled(false);
  };
}

/** Open Find on the page with `words`, at their first match. */
export function findInPage(words: string): void {
  findCommands?.openWith(words);
}

export function registerFindCommands(commands: FindCommands): () => void {
  findCommands = commands;

  return () => {
    if (findCommands === commands) findCommands = null;
  };
}

/** A format or block item acts only while the page body has focus, so its key pressed in the
 *  title or a search field never reformats a body the person isn't typing in. */
export function runPageMenuCommand(id: PageMenuId) {
  if (id in FIND) {
    if (findCommands) FIND[id as keyof typeof FIND](findCommands);
    return;
  }

  const editor = pageEditor;
  const isEditingBody = editor !== null && !editor.isDestroyed && editor.isFocused;
  if (!isEditingBody) return;

  if (id in MARKS) {
    MARKS[id as keyof typeof MARKS](editor);
    return;
  }

  const title = BLOCKS[id as keyof typeof BLOCKS];
  SLASH_COMMANDS.find((command) => command.title === title)?.command(editor);
}
