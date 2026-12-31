// The editor the iOS app loads into a WKWebView. The document comes from @pikos/editor-schema,
// so a page written here is byte-identical to one written on desktop; behaviour is local and
// differs on purpose (touch, a keyboard covering half the screen).
//
// The webview never talks to the database. It reports what changed; Swift decides what to store.

import { withLinkScheme } from "@pikos/core";
import {
  createDocumentExtensions,
  pasteMarkdown,
  setIndentForSelection,
} from "@pikos/editor-schema";
import { openPageContent, pageStats, type RestOfPage } from "@pikos/editor-schema/long-page";
import { createDocument, Editor, type EditorOptions } from "@tiptap/core";

import { bringsPhoto, goToBlankLineAt, showStoredPhoto } from "./addedPhotos";
import { resolveAssetUrl } from "./assetUrl";
import { debounce, hasHost, send } from "./bridge";
import { createPageFind, type PageFind } from "./find";
import { photoAt, revealCaretOnceDrawn, TappableImage } from "./image";
import { createInputTimings } from "./inputTimings";
import { createPageLinkPicker, type PageLinkPicker } from "./pageLinkPicker";
import { parseHostMessage, PROTOCOL_VERSION } from "./protocol";
import { sendDelayFor } from "./sendDelay";
import {
  keepRoomBelowCaret,
  leaveEnterToSplit,
  revealCaretWhenCovered,
  splitWithoutWebKit,
  tickWithoutTyping,
  withoutLinkUnderlines,
} from "./touch";

let currentPageId: string | null = null;

/** Guards against echoing the host's own `load` back as a change. */
let applyingHostDocument = false;

/** What a long page opened a moment ago has still to draw. */
let restOfPage: RestOfPage | null = null;

/** Draws the rest of a long page before anything that edits it, reads it or moves about in it. */
function finishOpening(): void {
  restOfPage?.finish();
}

/** An input handler that lets ProseMirror handle the event, on the whole page. */
function finishOpeningFirst(): boolean {
  finishOpening();
  return false;
}

/** docChanged messages sent since the open page loaded, matched against a reload's `changesSeen`. */
let changesSent = 0;

const inputTimings = createInputTimings();

/** Shown by the stylesheet, from the attribute. The Mac's goes on to name "/", which a phone lacks. */
const PLACEHOLDER = "Start writing";

interface Mounted {
  editor: Editor;
  find: PageFind;
  pageLinks: PageLinkPicker;
  /** Typing still inside the debounce, which no docChanged has carried yet. */
  hasUnsentChange: () => boolean;
  /** Sends that typing now, so it reaches the host before this evaluation's reply does. */
  flushChange: () => void;
}

function mount(): Mounted {
  const element = document.querySelector<HTMLElement>("#editor");
  if (!element) throw new Error("#editor element is missing from the document");

  const sendDocChanged = debounce(
    (editor: Editor) => {
      if (currentPageId === null) return;
      changesSent += 1;
      send("docChanged", { doc: JSON.stringify(editor.getJSON()), pageId: currentPageId });
      reportWordCount(editor);
      const timing = inputTimings.drain();
      if (timing) send("inputTiming", timing);
    },
    (editor) => sendDelayFor(editor.state.doc.content.size)
  );

  element.addEventListener("beforeinput", () => inputTimings.start());

  const editor: Editor = new Editor({
    editorProps: {
      attributes: bodyAttributes,
      handleDOMEvents: {
        beforeinput: (view, event) => {
          finishOpening();
          return splitWithoutWebKit(view, event);
        },
        drop: finishOpeningFirst,
        // Before the first letter, so the keyboard's rise hides the wait, and before Select All.
        focus: finishOpeningFirst,
        keydown: (view, event) => {
          finishOpening();
          return leaveEnterToSplit(view, event);
        },
      },
      handlePaste: (_view, event) => !bringsPhoto(event) && pasteMarkdown(editor, event),
      handleScrollToSelection: keepRoomBelowCaret,
      transformPastedHTML: withoutLinkUnderlines,
    },
    element,
    extensions: [
      ...createDocumentExtensions({
        image: TappableImage,
        resolveAssetUrl,
      }),
    ],
    onBlur: () => send("focusChanged", { focused: false }),
    // Tiptap's selection update fires only when the selection moves, so tapping in where the
    // caret already sits, or toggling a mark from the toolbar, reported nothing and the button
    // stayed unlit.
    onFocus: ({ editor: e }) => {
      send("focusChanged", { focused: true });
      reportSelection(e);
    },
    onTransaction: ({ editor: e, transaction }) => {
      const mayChangeToolbar =
        transaction.selectionSet || transaction.storedMarksSet || transaction.docChanged;
      if (mayChangeToolbar) reportSelection(e);
    },
    onUpdate: ({ editor: e }) => {
      // A host load fires onUpdate too; echoing it would make every page open look like an edit.
      if (applyingHostDocument) return;
      // A tick needs no focus, so it can come before the page is whole.
      finishOpening();
      inputTimings.finishOnNextFrame();
      sendDocChanged(e);
      reportHeight(element);
    },
  });

  // The schema sets `openOnClick: false`, so a tapped link is inert unless reported. The host
  // acts on it: a webview that navigated would replace the editor with a web page.
  element.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const linkedPageId = target.closest("[data-page-link]")?.getAttribute("data-page-id");
    const href = linkedPageId
      ? `pikos://page/${linkedPageId}`
      : target.closest("a")?.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    send("linkTapped", { url: href });
  });

  element.addEventListener("change", (event) => tickWithoutTyping(editor, event), {
    capture: true,
  });

  // Without this the tap would also put the caret beside the photo and raise the keyboard.
  element.addEventListener(
    "mousedown",
    (event) => {
      if (!photoAt(event.target)) return;

      event.preventDefault();
      event.stopPropagation();
    },
    { capture: true }
  );
  element.addEventListener("click", (event) => {
    const photo = photoAt(event.target);
    if (!photo) return;

    const { height, left, top, width } = photo.getBoundingClientRect();
    send("imageTapped", {
      height,
      label: photo.alt,
      url: photo.src,
      width,
      x: left + window.scrollX,
      y: top + window.scrollY,
    });
  });

  // iOS can suspend the process soon after backgrounding, taking a pending debounce with it.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") sendDocChanged.flush();
  });
  window.addEventListener("resize", () => revealCaretWhenCovered(editor));
  window.addEventListener("pagehide", () => sendDocChanged.flush());

  return {
    editor,
    find: createPageFind(editor),
    flushChange: sendDocChanged.flush,
    hasUnsentChange: sendDocChanged.isPending,
    pageLinks: createPageLinkPicker(editor),
  };
}

const bodyAttributes: NonNullable<EditorOptions["editorProps"]["attributes"]> = ({ doc }) => {
  const isPageLoaded = currentPageId !== null;
  const isBlank =
    doc.childCount === 1 &&
    doc.firstChild?.type.name === "paragraph" &&
    doc.firstChild.childCount === 0;

  return {
    "aria-label": "Page content",
    ...(isPageLoaded && isBlank && { "aria-placeholder": PLACEHOLDER }),
  };
};

function reportSelection(editor: Editor): void {
  const { $from, empty, head } = editor.state.selection;
  const block = $from.parent;
  const isHeading = block.type.name === "heading";
  const href: unknown = editor.getAttributes("link")["href"];

  send("selectionChanged", {
    caret: head,
    headingLevel: isHeading ? Number(block.attrs["level"]) : 0,
    isEmpty: empty,
    linkHref: typeof href === "string" ? href : "",
    marks: Object.keys(editor.schema.marks).filter((mark) => editor.isActive(mark)),
    nodeType: enclosingBlock(editor.state.selection),
  });
}

const LISTS_AND_QUOTES = new Set(["blockquote", "bulletList", "orderedList", "taskList"]);

/** The block the toolbar shows as on, as selectionChanged describes it. */
function enclosingBlock({ $from }: Editor["state"]["selection"]): string {
  const own = $from.parent.type.name;
  if (own !== "paragraph") return own;

  for (let depth = $from.depth - 1; depth > 0; depth -= 1) {
    const { name } = $from.node(depth).type;
    if (LISTS_AND_QUOTES.has(name)) return name;
  }

  return own;
}

/**
 * Puts the caret at `position`, or at the nearest text before it: the body loaded can be a moment
 * older than the caret, so the position may be past its end or between two blocks.
 */
function placeCaret(editor: Editor, position: number): void {
  const { doc } = editor.state;
  let caret = 0;
  doc.nodesBetween(0, Math.min(position, doc.content.size), (node, start) => {
    if (node.isTextblock) caret = Math.min(position, start + 1 + node.content.size);
  });

  editor.commands.setTextSelection(caret);
}

function reportWordCount(editor: Editor): void {
  send("wordCount", { words: pageStats(editor.state.doc).words });
}

let lastReportedHeight = 0;

function reportHeight(element: HTMLElement): void {
  const px = Math.ceil(element.getBoundingClientRect().height);
  // Sub-pixel jitter would otherwise send a message per keystroke.
  if (Math.abs(px - lastReportedHeight) < 1) return;
  lastReportedHeight = px;
  send("heightChanged", { px });
}

function applyTheme(scheme: string, accent: string): void {
  const root = document.documentElement;
  root.dataset["scheme"] = scheme === "dark" ? "dark" : "light";
  root.style.setProperty("--pikos-accent", accent);
}

/**
 * Replaces the document with `doc` by changing only the stretch that differs, so the caret and
 * scroll stay with the text around them. A full reset with the caret restored at the same offset
 * would land it in other text whenever the change sat above it.
 */
function showInPlace(editor: Editor, doc: string): boolean {
  const next = parseDocument(editor, doc);
  if (!next) return false;

  const current = editor.state.doc;
  const start = current.content.findDiffStart(next.content);
  if (start === null) return true;

  const ends = current.content.findDiffEnd(next.content);
  if (!ends) return true;

  // Counted back from the end, a change that repeats the text beside it can end before it starts.
  const overlap = Math.max(0, start - Math.min(ends.a, ends.b));
  const tr = editor.state.tr
    .replace(start, ends.a + overlap, next.slice(start, ends.b + overlap))
    .setMeta("addToHistory", false);

  applyingHostDocument = true;
  try {
    editor.view.dispatch(tr);
  } finally {
    applyingHostDocument = false;
  }
  return true;
}

function parseDocument(editor: Editor, doc: string): ReturnType<typeof createDocument> | null {
  try {
    return createDocument(JSON.parse(doc) as object, editor.schema, undefined, {
      errorOnInvalidContent: true,
    });
  } catch {
    // eslint-disable-next-line no-console
    console.error("[pikos-bridge] could not parse a newer body for", currentPageId);
    return null;
  }
}

/** The messages that neither edit, read nor move about in the page. `load` replaces it. */
const LEAVES_PAGE_AS_IT_IS = new Set([
  "blur",
  "closeFind",
  "closePageLink",
  "flush",
  "load",
  "setCursorBlinks",
  "setEditable",
  "setTextSize",
  "setTheme",
]);

function handleHostMessage(
  { editor, find, flushChange, hasUnsentChange, pageLinks }: Mounted,
  raw: unknown
): void {
  const parsed = parseHostMessage(raw);
  if (!parsed.ok) {
    // Logged, not thrown: the JS evaluation context swallows a throw and the host sees only a
    // generic failure.
    // eslint-disable-next-line no-console
    console.error("[pikos-bridge]", parsed.error);
    return;
  }

  if (!LEAVES_PAGE_AS_IT_IS.has(parsed.type)) finishOpening();

  switch (parsed.type) {
    case "load": {
      const { doc, pageId } = parsed.payload as { doc: string; pageId: string };
      currentPageId = pageId;
      changesSent = 0;
      restOfPage?.cancel();
      restOfPage = null;
      // Covers the transactions Tiptap runs while normalising, which would otherwise be sent back as
      // an edit.
      applyingHostDocument = true;
      try {
        restOfPage = openPageContent(editor, JSON.parse(doc) as object, () => {
          restOfPage = null;
          reportWordCount(editor);
        });
      } catch {
        // A corrupt document must not leave the previous page's content on screen.
        editor.commands.clearContent();
        // eslint-disable-next-line no-console
        console.error("[pikos-bridge] could not parse the document for", pageId);
      } finally {
        applyingHostDocument = false;
      }
      const isWhole = restOfPage === null;
      if (isWhole) reportWordCount(editor);
      return;
    }
    case "reload": {
      const { changesSeen, doc, pageId } = parsed.payload as {
        changesSeen: number;
        doc: string;
        pageId: string;
      };
      const isOpenPage = pageId === currentPageId;
      const hasHostEveryChange = changesSeen === changesSent && !hasUnsentChange();
      const applied = isOpenPage && hasHostEveryChange && showInPlace(editor, doc);
      send("reloadResult", { applied, pageId });
      if (applied) reportWordCount(editor);
      return;
    }
    case "restorePlace": {
      const { caret, focused, scrollY } = parsed.payload as {
        caret: number;
        focused: boolean;
        scrollY: number;
      };
      placeCaret(editor, caret);
      if (focused) editor.commands.focus();
      else window.scrollTo(0, scrollY);
      return;
    }
    case "setLink": {
      const { href } = parsed.payload as { href: string };
      setLink(editor, withLinkScheme(href));
      return;
    }
    case "setTextSize": {
      const { bodyPx } = parsed.payload as { bodyPx: number };
      document.documentElement.style.setProperty("--pikos-body-size", `${bodyPx}px`);
      return;
    }
    case "setTheme": {
      const { accent, scheme } = parsed.payload as { accent: string; scheme: string };
      applyTheme(scheme, accent);
      return;
    }
    case "setCursorBlinks": {
      const { blinks } = parsed.payload as { blinks: boolean };
      document.documentElement.dataset["cursorBlinks"] = String(blinks);
      return;
    }
    case "setEditable": {
      const { editable } = parsed.payload as { editable: boolean };
      // Tiptap reports this as an update unless told not to, and the host would save it as an edit.
      editor.setEditable(editable, false);
      // A read-only surface that kept the keyboard would show one for a page that cannot take a
      // keystroke.
      if (!editable) editor.commands.blur();
      return;
    }
    case "focus":
      editor.commands.focus();
      return;
    case "blur":
      editor.commands.blur();
      return;
    case "find": {
      const { words } = parsed.payload as { words: string };
      find.openAt(words);
      return;
    }
    case "stepFind": {
      const { back } = parsed.payload as { back: boolean };
      find.step(back ? -1 : 1);
      return;
    }
    case "closeFind":
      find.close();
      return;
    case "beginPageLink":
      pageLinks.begin();
      return;
    case "closePageLink":
      pageLinks.close();
      return;
    case "insertPageLink": {
      const { pageId, title } = parsed.payload as { pageId: string; title: string };
      pageLinks.insert(pageId, title);
      return;
    }
    case "flush":
      flushChange();
      return;
    case "insertImage": {
      const { assetPath } = parsed.payload as { assetPath: string };
      insertPhoto(editor, assetPath);
      return;
    }
    case "photoStored": {
      const { assetPath, url } = parsed.payload as { assetPath: string; url: string };
      showStoredPhoto(editor, url, assetPath);
      return;
    }
    case "indent": {
      const { outdent } = parsed.payload as { outdent: boolean };
      indent(editor, outdent);
      return;
    }
    case "toggleMark": {
      const { mark } = parsed.payload as { mark: string };
      toggleMark(editor, mark);
      return;
    }
    case "toggleBlock": {
      const { headingLevel, nodeType } = parsed.payload as {
        headingLevel: number;
        nodeType: string;
      };
      toggleBlock(editor, nodeType, headingLevel);
      return;
    }
  }
}

/** Marks the host may toggle. An allowlist because the name comes from outside the webview, and `chain()[name]()` on an arbitrary string calls anything the editor exposes. */
const TOGGLEABLE_MARKS = new Set(["bold", "italic", "underline", "strike", "code"]);

function toggleMark(editor: Editor, mark: string): void {
  if (!TOGGLEABLE_MARKS.has(mark)) {
    // eslint-disable-next-line no-console
    console.warn("[pikos-bridge] unknown mark:", mark);
    return;
  }
  // focus() first: the native toolbar takes focus when tapped, so the selection is stale otherwise.
  editor.chain().focus().toggleMark(mark).run();
}

function setLink(editor: Editor, href: string): void {
  // focus() first, for the reason toggleMark gives.
  const chain = editor.chain().focus();
  const isOnLink = editor.isActive("link");

  if (!href) {
    chain.extendMarkRange("link").unsetLink().run();
    return;
  }

  if (isOnLink) {
    chain.extendMarkRange("link").setLink({ href }).run();
    return;
  }

  if (!editor.state.selection.empty) {
    chain.setLink({ href }).run();
    return;
  }

  // Built as nodes, not HTML, so an address holding markup can't become markup. The link is
  // inclusive while autolink is on, so without the unset the next word typed would join it.
  chain
    .insertContent({ marks: [{ attrs: { href }, type: "link" }], text: href, type: "text" })
    .unsetMark("link")
    .run();
}

/** Puts a photo at the caret, splitting the line it's in, and the caret in the line under it. */
function insertPhoto(editor: Editor, assetPath: string): void {
  const { schema, selection, tr } = editor.state;
  const { $to, to } = selection;
  const line = $to.parent;
  const photo = schema.node("image", { "data-asset-path": assetPath, src: assetPath });
  const isTopLevel = $to.depth === 1;
  const isBlank = line.content.size === 0;
  const isAtStart = $to.parentOffset === 0;
  const isInText = line.isTextblock && $to.parentOffset < line.content.size;

  let place = line.isTextblock ? $to.after() : to;
  let end = place;
  if (isTopLevel && isBlank) {
    place = $to.before();
  } else if (isTopLevel && isAtStart) {
    place = $to.before();
    end = place;
  } else if (isInText) {
    place = to + 1;
    end = place;
    tr.split(to);
  }
  editor.view.dispatch(tr.replaceWith(place, end, photo));

  const under = place + photo.nodeSize;
  if (isInText) editor.commands.setTextSelection(under + 1);
  else goToBlankLineAt(editor, under);
  editor.commands.scrollIntoView();

  for (const drawn of editor.view.dom.querySelectorAll("img")) {
    if (drawn.dataset["assetPath"] === assetPath) revealCaretOnceDrawn(editor, drawn);
  }
}

function indent(editor: Editor, outdent: boolean): void {
  // focus() first, for the reason toggleMark gives.
  editor.commands.focus();
  const item = ["listItem", "taskItem"].find((name) => editor.isActive(name));

  if (!item) {
    setIndentForSelection(editor.state, editor.view.dispatch, outdent ? -1 : 1);
    return;
  }

  if (outdent) editor.commands.liftListItem(item);
  else editor.commands.sinkListItem(item);
}

function toggleBlock(editor: Editor, nodeType: string, headingLevel: number): void {
  const chain = editor.chain().focus();
  switch (nodeType) {
    case "paragraph":
      chain.setParagraph().run();
      return;
    case "heading": {
      // The schema declares levels 1-3; another level is dropped on the next parse.
      const level = Math.min(3, Math.max(1, Math.round(headingLevel))) as 1 | 2 | 3;
      chain.toggleHeading({ level }).run();
      return;
    }
    case "bulletList":
      chain.toggleBulletList().run();
      return;
    case "orderedList":
      chain.toggleOrderedList().run();
      return;
    case "taskList":
      chain.toggleTaskList().run();
      return;
    case "blockquote":
      chain.toggleBlockquote().run();
      return;
    case "codeBlock":
      chain.toggleCodeBlock().run();
      return;
    default:
      // eslint-disable-next-line no-console
      console.warn("[pikos-bridge] unknown block type:", nodeType);
  }
}

interface PikosWebviewApi {
  receive: (raw: unknown) => void;
}

declare global {
  interface Window {
    pikosEditor?: PikosWebviewApi;
  }
}

function start(): void {
  const mounted = mount();
  const { editor } = mounted;

  // One entry point for evaluateJavaScript, so there is one place to version and validate.
  window.pikosEditor = {
    receive: (raw: unknown) => handleHostMessage(mounted, raw),
  };

  send("ready", { protocolVersion: PROTOCOL_VERSION });

  if (!hasHost()) {
    // Standalone in a browser: give it content so the editor works without the app.
    editor.commands.setContent({
      content: [
        {
          content: [{ text: "Pikos editor — no host attached.", type: "text" }],
          type: "paragraph",
        },
      ],
      type: "doc",
    });
  }
}

start();
