import {
  createFindPlugin,
  decoratedRange,
  docMatches,
  type FindParams,
  viewportRange,
  WHOLE_DOC,
  wordsToFind,
} from "@pikos/editor-schema/find";
import type { Editor } from "@tiptap/core";

import { send } from "./bridge";

export interface PageFind {
  openAt: (searched: string) => void;
  step: (by: 1 | -1) => void;
  close: () => void;
}

const CLOSED: FindParams = { activeIndex: 0, flash: false, query: "", range: WHOLE_DOC };

export function createPageFind(editor: Editor): PageFind {
  const params = { current: CLOSED };
  editor.registerPlugin(createFindPlugin(params));

  const screen = () => ({ bottom: window.innerHeight, top: 0 });
  const matches = () => docMatches(editor.state.doc, params.current.query);

  function report(): void {
    const { activeIndex, query } = params.current;
    const total = matches().length;
    const current = total === 0 ? 0 : (activeIndex % total) + 1;
    send("findResult", { current, total, words: query });
  }

  function show(query: string, activeIndex: number, flash: boolean): void {
    const start = docMatches(editor.state.doc, query)[activeIndex];
    const range = decoratedRange(editor.view, screen(), start);
    params.current = { activeIndex, flash, query, range };
    editor.view.dispatch(editor.state.tr);

    editor.view.dom
      .querySelector(".find-match-active")
      ?.scrollIntoView({ behavior: "instant", block: flash ? "center" : "nearest" });
    report();
  }

  let frame = 0;
  function followScroll(): void {
    frame = 0;
    const { query, range } = params.current;
    const viewport = query ? viewportRange(editor.view, screen()) : null;
    if (!viewport) return;

    const isDrawn = viewport.from >= range.from && viewport.to <= range.to;
    if (isDrawn) return;

    params.current = { ...params.current, range: decoratedRange(editor.view, screen()) };
    editor.view.dispatch(editor.state.tr);
  }

  window.addEventListener(
    "scroll",
    () => {
      if (!frame) frame = requestAnimationFrame(followScroll);
    },
    { passive: true }
  );

  editor.on("transaction", ({ transaction }) => {
    const mayChangeMatches = transaction.docChanged && params.current.query !== "";
    if (mayChangeMatches) report();
  });

  return {
    close: () => {
      const isClosed = params.current.query === "";
      if (isClosed) return;

      params.current = CLOSED;
      editor.view.dispatch(editor.state.tr);
    },
    openAt: (searched) => {
      // The second frame starts once the first has been painted.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => show(wordsToFind(editor.state.doc, searched), 0, true))
      );
    },
    step: (by) => {
      const total = matches().length;
      if (total === 0) return;

      show(params.current.query, (params.current.activeIndex + by + total) % total, false);
    },
  };
}
