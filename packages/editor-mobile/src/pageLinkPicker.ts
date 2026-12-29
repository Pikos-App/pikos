import type { Editor } from "@tiptap/core";

import { send } from "./bridge";

type EditorState = Editor["state"];
type Transaction = EditorState["tr"];

const OPENER = "[[";
const CLOSER = "]]";

/** What a photo, a line break or another link reads as in a line's text: one character, as each is one
 *  position in the document. */
const NOT_TEXT = "\uFFFC";

/** `[[` and the title being typed after it, up to the caret. */
interface TypedLink {
  from: number;
  to: number;
  query: string;
}

/** A link `begin` started: where its opener is, and what closing it untouched selects again. */
interface Begun {
  at: number;
  query: string;
  selected: { from: number; to: number };
}

/** Marks the transaction that types a begun link's opener, and carries it. */
const BEGINS = "beginsPageLink";

const NOTHING_TYPED = JSON.stringify({ isBegun: false, isTyping: false, query: "" });

export interface PageLinkPicker {
  begin: () => void;
  insert: (pageId: string, title: string) => void;
  close: () => void;
}

function typedLink({ selection }: EditorState): TypedLink | null {
  const { $from, empty } = selection;
  const line = $from.parent;
  const isCode = Boolean(line.type.spec.code) || $from.marks().some((m) => m.type.name === "code");
  if (!empty || !line.isTextblock || isCode) return null;

  const before = line.textBetween(0, $from.parentOffset, undefined, NOT_TEXT);
  const opener = before.lastIndexOf(OPENER);
  if (opener === -1) return null;

  const query = before.slice(opener + OPENER.length);
  const isOver = query.includes(CLOSER) || query.includes(NOT_TEXT);
  if (isOver) return null;

  return { from: $from.start() + opener, query, to: $from.pos };
}

/** Where an opener is after an edit, or null once the edit deleted it. */
function follow(opener: number | null, { mapping }: Transaction): number | null {
  if (opener === null) return null;

  const moved = mapping.mapResult(opener, 1);
  return moved.deletedAfter ? null : moved.pos;
}

/**
 * Typing `[[` asks the host for the pages whose titles match what follows, as the Mac's picker does.
 * The list is the host's, so this only says what is being typed and puts in the page chosen.
 */
export function createPageLinkPicker(editor: Editor): PageLinkPicker {
  let closedAt: number | null = null;
  let begun: Begun | null = null;
  let reported = NOTHING_TYPED;

  function current(): TypedLink | null {
    const typed = typedLink(editor.state);
    const isClosed = typed?.from === closedAt;

    return isClosed ? null : typed;
  }

  function report(): void {
    const typed = current();
    const payload = {
      isBegun: typed !== null && typed.from === begun?.at,
      isTyping: typed !== null,
      query: typed?.query ?? "",
    };
    const next = JSON.stringify(payload);
    if (next === reported) return;

    reported = next;
    send("pageLinkTyped", payload);
  }

  editor.on("transaction", ({ transaction }) => {
    const at = follow(begun?.at ?? null, transaction);
    const kept = begun && at !== null ? { ...begun, at } : null;
    begun = (transaction.getMeta(BEGINS) as Begun | undefined) ?? kept;
    closedAt = follow(closedAt, transaction);
    report();
  });

  return {
    begin: () => {
      editor.commands.focus();
      if (current()) return;

      const { doc, selection } = editor.state;
      const { $from, $to, from, to } = selection;
      const selected = doc.textBetween(from, to, "\n", NOT_TEXT);
      const canBeTitle = $from.sameParent($to) && !selected.includes(NOT_TEXT);
      const at = canBeTitle ? from : to;
      const link: Begun = { at, query: canBeTitle ? selected : "", selected: { from, to } };

      editor
        .chain()
        .command(({ tr }) => Boolean(tr.insertText(OPENER, at).setMeta(BEGINS, link)))
        .setTextSelection(to + OPENER.length)
        .scrollIntoView()
        .run();
    },

    close: () => {
      const typed = current();
      if (!typed) return;

      if (begun?.at !== typed.from) {
        closedAt = typed.from;
        report();
        return;
      }

      const { query, selected } = begun;
      const chain = editor
        .chain()
        .deleteRange({ from: typed.from, to: typed.from + OPENER.length });
      const isUntouched = typed.query === query;
      if (isUntouched) chain.setTextSelection(selected);
      chain.run();
    },

    insert: (pageId, title) => {
      const typed = current();
      if (!typed) return;

      editor
        .chain()
        .focus()
        .insertContentAt({ from: typed.from, to: typed.to }, [
          { attrs: { pageId, title }, type: "pageLink" },
          { text: " ", type: "text" },
        ])
        .run();
    },
  };
}
