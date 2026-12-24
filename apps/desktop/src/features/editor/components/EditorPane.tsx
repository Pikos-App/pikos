// Reuses a single ProseMirror instance across page switches
// (setContent instead of destroy/recreate) for instant switching.

import { isBodyFromNewerBuild, storageErrorUserMessage } from "@pikos/core";
import { createDocumentExtensions } from "@pikos/editor-schema";
import type { JSONContent } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import Typography from "@tiptap/extension-typography";
import type { Editor } from "@tiptap/react";
import { EditorContent, useEditor } from "@tiptap/react";
import { FileText, TriangleAlert } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/shared/components/EmptyState";
import { Keycap } from "@/shared/components/Keycap";
import { NOTICE_TONES } from "@/shared/components/noticeTones";
import { ScrollEdge } from "@/shared/components/ScrollEdge";
import { EDITOR_ATTRIBUTES, LINE_WIDTH_CLASS } from "@/shared/constants/editor";
import { editorTextScale, useEditorSettings } from "@/shared/context/EditorSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useSelection } from "@/shared/context/SelectionContext";
import { useUI } from "@/shared/context/UIContext";
import { useViewCacheController, useWorkspace } from "@/shared/context/WorkspaceContext";
import { Keyboard } from "@/shared/keyboard/registry";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { createLogger } from "@/shared/logger";
import { onFlushPending } from "@/shared/pendingWrites";
import { assetUrl } from "@/shared/utils/assetUrl";
import { EMPTY_TIPTAP_DOC, tryParseTiptapJson } from "@/shared/utils/jsonContent";

import { DesktopPageLink } from "../extensions/DesktopPageLink";
import { PikosCodeBlock } from "../extensions/PikosCodeBlock";
import { PikosImage } from "../extensions/PikosImage";
import { useAutosave } from "../hooks/useAutosave";
import { useEditorPage } from "../hooks/useEditorPage";
import { usePageLinkTargets } from "../hooks/usePageLinkTargets";
import { keepRoomBelowCaret } from "../utils/caretRoom";
import { registerActiveEditor } from "../utils/imageDropBridge";
import { looksLikeMarkdown } from "../utils/markdownPaste";
import { loadPageContent, openPageContent, type RestOfPage } from "../utils/pageLoad";
import { attachPageMenu, findInPage } from "../utils/pageMenu";
import { saveDelayFor } from "../utils/saveDelay";
import { FindContentPopover } from "./FindContentPopover";
import { FormatToolbar } from "./FormatToolbar";
import { LinkPopover } from "./LinkPopover";
import { MetadataHeader } from "./MetadataHeader";
import { PageInfoPopover } from "./PageInfoPopover";
import { PageLinkPicker } from "./PageLinkPicker";
import { SaveStatus } from "./SaveStatus";
import { SlashMenuExtension } from "./SlashMenu";
import { TableToolbar } from "./TableToolbar";

// The schema half comes from @pikos/editor-schema and is shared with the iOS webview: it decides what
// `getJSON()` produces, so both platforms must agree or documents stop round-tripping. PikosImage layers
// the desktop's Tauri node view and drop handling on the shared node. The behaviour half below is
// desktop's own and can't change a stored document.
export const editorExtensions = [
  ...createDocumentExtensions({
    codeBlock: PikosCodeBlock,
    image: PikosImage.configure({ allowBase64: false, inline: false }),
    onKeyHandled: (event) => Keyboard.markUsed(event),
    pageLink: DesktopPageLink,
    resolveAssetUrl: assetUrl,
  }),
  Placeholder.configure({
    placeholder: "Start writing, or press / for commands",
    showOnlyWhenEditable: true,
  }),
  Typography,
  SlashMenuExtension,
  PageLinkPicker,
];

// tiptap-markdown converts pasted markdown only when the clipboard has no text/html, but VS Code,
// browsers and ChatGPT all attach HTML. Force conversion when the plain text looks like markdown.
const log = createLogger("EditorPane");

function handleMarkdownPaste(editor: Editor | null, event: ClipboardEvent): boolean {
  if (!editor) return false;
  // Inside a code block, raw text is intended.
  if (editor.state.selection.$from.parent.type.spec.code) return false;
  const text = event.clipboardData?.getData("text/plain");
  if (!text || !looksLikeMarkdown(text)) return false;
  // insertContent is overridden by tiptap-markdown to parse strings as markdown.
  return editor.chain().setMeta("paste", true).insertContent(text).run();
}

/** Load a newer body into the page already open, keeping the caret and the scroll where they were. */
function reloadInPlace(editor: Editor, doc: JSONContent, scroller: HTMLElement | null): void {
  const { from, to } = editor.state.selection;
  const scrollTop = scroller?.scrollTop ?? 0;
  loadPageContent(editor, doc);
  editor.commands.setTextSelection({ from, to });

  requestAnimationFrame(() => {
    if (scroller) scroller.scrollTop = scrollTop;
  });
}

/** Typing not yet handed to the write queue, and its page. Only this is ever saved: writing back an
 *  unedited body would overwrite a newer one from outside. Holds the immutable document, not its JSON,
 *  so a keystroke copies nothing on a long page. */
interface PendingEdit {
  doc: Editor["state"]["doc"];
  pageId: string;
}

// Append at the very end of the doc, never at the cursor: the caller is a banner
// above the editor, so wherever the caret happens to sit is not where the user
// asked for this.
function appendDocument(editor: Editor | null, doc: JSONContent): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable || !doc.content) return false;
  return editor.chain().focus("end").insertContent(doc.content).run();
}

export function EditorPane() {
  const { error: loadError, isLoading, page, retry } = useEditorPage();
  const { getPageAfterWrites, updatePage } = usePages();
  const viewCache = useViewCacheController();
  const { on } = useWorkspace();
  const { fontSize, lineWidth } = useEditorSettings();
  const { clearSelection, selectedPageIds } = useSelection();
  const { findRequests, takeBodyFocus, takeFindWords } = useUI();

  const currentPageIdRef = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  // Captured for editorProps callbacks, which are created before useEditor returns.
  const editorRef = useRef<Editor | null>(null);

  const pendingEditRef = useRef<PendingEdit | null>(null);

  /** The open page's body as last loaded or saved: what typing is saved over, and how a change
   *  from outside is told from our own. */
  const shownContentRef = useRef<string>("");

  const restOfPageRef = useRef<RestOfPage | null>(null);

  /** Draw what a long page has left before anything that edits it or moves to its end. */
  function finishOpening(): void {
    restOfPageRef.current?.finish();
    restOfPageRef.current = null;
  }

  function cancelOpening(): void {
    restOfPageRef.current?.cancel();
    restOfPageRef.current = null;
  }

  /** An input handler that lets ProseMirror handle the event, on the whole page. */
  function finishOpeningFirst(): boolean {
    finishOpening();
    return false;
  }

  /** The last body handed to the write queue, with the body it was typed over, so retrying a
   *  failed save sends it again: by then nothing is pending, and a flush alone would send nothing. */
  const lastSentRef = useRef<{ baseContent: string; content: string; pageId: string } | null>(null);

  function savePendingEdit(): void {
    const edit = pendingEditRef.current;
    if (!edit) return;

    pendingEditRef.current = null;
    const content = JSON.stringify(edit.doc.toJSON());
    const baseContent = shownContentRef.current;
    shownContentRef.current = content;
    lastSentRef.current = { baseContent, content, pageId: edit.pageId };
    updatePage(edit.pageId, {
      baseContent,
      content,
    });
  }

  function retrySave(): void {
    const sent = lastSentRef.current;
    if (!sent) {
      void flush();
      return;
    }

    updatePage(sent.pageId, { baseContent: sent.baseContent, content: sent.content });
  }

  const { flush, isSaving, saveError, schedule } = useAutosave(
    () => {
      savePendingEdit();
      return Promise.resolve();
    },
    { what: () => `page ${currentPageIdRef.current ?? "(none)"}` }
  );

  const editor = useEditor({
    editorProps: {
      attributes: EDITOR_ATTRIBUTES,
      handleDOMEvents: {
        beforeinput: finishOpeningFirst,
        compositionstart: finishOpeningFirst,
        cut: finishOpeningFirst,
        drop: finishOpeningFirst,
        keydown: finishOpeningFirst,
        paste: finishOpeningFirst,
      },
      handlePaste: (_view, event) => handleMarkdownPaste(editorRef.current, event),
      handleScrollToSelection: (view) => keepRoomBelowCaret(view, scrollContainerRef.current),
    },
    extensions: editorExtensions,
    onBlur: () => Keyboard.popScope("editor"),
    onFocus: () => {
      Keyboard.pushScope("editor");
      if (selectedPageIds.size > 0) clearSelection();
    },
    onUpdate: ({ editor: e }) => {
      const pageId = currentPageIdRef.current;
      if (pageId === null) return;

      // An edit from a command rather than input, such as the toolbar, still saves the whole page.
      finishOpening();
      pendingEditRef.current = { doc: e.state.doc, pageId };
      schedule(saveDelayFor(e.state.doc.content.size));
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  /** Show a body newer than the one on screen, if this page is still open with nothing typed. */
  function showNewerBody(pageId: string, content: string): void {
    const isClean = currentPageIdRef.current === pageId && pendingEditRef.current === null;
    if (!editor || editor.isDestroyed || !isClean) return;

    cancelOpening();
    const doc = tryParseTiptapJson(content, `EditorPane reload page=${pageId}`);
    reloadInPlace(editor, doc ?? EMPTY_TIPTAP_DOC, scrollContainerRef.current);
    shownContentRef.current = content;
  }

  // Clicking a link only places the cursor; the LinkPopover opens links through its Open button.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const dom = editor.view.dom;
    function handleClick(e: Event) {
      const target = (e as MouseEvent).target as HTMLElement;
      if (target.closest("a")) {
        e.preventDefault();
      }
    }
    dom.addEventListener("click", handleClick);
    return () => dom.removeEventListener("click", handleClick);
  }, [editor]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    return registerActiveEditor(editor);
  }, [editor]);

  const hasPage = page !== null;
  useEffect(() => {
    if (!editor || editor.isDestroyed || !hasPage) return;
    return attachPageMenu(editor);
  }, [editor, hasPage]);

  // Page switch: only refs and Tiptap calls mutate here, never setState.
  useEffect(() => {
    if (!editor || editor.isDestroyed || isLoading) return;

    if (page === null) {
      savePendingEdit();
      cancelOpening();
      currentPageIdRef.current = null;
      if (!editor.isDestroyed) editor.commands.clearContent();
      shownContentRef.current = "";
      return;
    }

    if (page.id === currentPageIdRef.current) return;

    savePendingEdit();
    cancelOpening();
    currentPageIdRef.current = page.id;

    const doc = tryParseTiptapJson(page.content, `EditorPane page=${page.id}`);
    const openingId = page.id;

    // A page link is a React node view, which Tiptap draws with flushSync, and React drops a
    // flushSync called while it is still committing this effect.
    queueMicrotask(() => {
      const isStillOpening = currentPageIdRef.current === openingId && !editor.isDestroyed;
      if (!isStillOpening) return;

      cancelOpening();
      restOfPageRef.current = openPageContent(editor, doc ?? EMPTY_TIPTAP_DOC);
      // Which page the editor holds, for tests and the in-app benchmark to wait on.
      editor.view.dom.setAttribute("data-page-id", openingId);
    });
    shownContentRef.current = page.content;

    const focusBody = takeBodyFocus(page.id);
    const findWords = takeFindWords(page.id);
    // rAF defers the scroll until after Tiptap's DOM update.
    requestAnimationFrame(() => {
      scrollContainerRef.current?.scrollTo({ top: 0 });
      if (editor.isDestroyed) return;

      if (focusBody) {
        finishOpening();
        editor.commands.focus("end");
      }
      if (findWords) {
        finishOpening();
        findInPage(findWords);
      }
    });
  }, [editor, page, isLoading]);

  // A search result for the page already here switches nothing, so the effect above never sees it.
  useEffect(() => {
    const pageId = currentPageIdRef.current;
    const findWords = pageId === null ? null : takeFindWords(pageId);
    if (findWords === null) return;

    requestAnimationFrame(() => {
      if (!editor || editor.isDestroyed) return;

      finishOpening();
      findInPage(findWords);
    });
  }, [findRequests]);

  // A newer body from another process or a sync replaces the open one only while nothing typed
  // waits to be saved, checked again once the read lands.
  useEffect(() => {
    if (!viewCache || !editor) return;

    return viewCache.onOutsideChange(() => {
      const pageId = currentPageIdRef.current;
      if (pageId === null || pendingEditRef.current !== null) return;

      getPageAfterWrites(pageId)
        .then((newer) => {
          const isNewer = newer !== null && newer.content !== shownContentRef.current;
          if (isNewer) showNewerBody(pageId, newer.content);
        })
        .catch((e: unknown) => {
          // The open body stays as it is; the next outside change reads again.
          log.warn(`reading page ${pageId} after an outside change failed`, e);
        });
    });
  }, [viewCache, editor]);

  // A save that found a newer body stored saved a merge of the two; it replaces what was typed,
  // unless more has been typed since, whose save merges again.
  useEffect(() => {
    return on("page:merged", ({ page: merged, typed }) => {
      const isShowingTyped = shownContentRef.current === typed;
      if (isShowingTyped) showNewerBody(merged.id, merged.content);
    });
  }, [editor]);

  const pageId = page?.id ?? null;
  usePageLinkTargets(editor, pageId);

  const isReadOnly = page !== null && isBodyFromNewerBuild(page);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.setEditable(!isReadOnly, false);
  }, [editor, isReadOnly]);

  useEffect(() => {
    function handleBlur() {
      void flush();
    }
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, [flush]);

  // Body text sits behind two debounces: this one, then the write queue's. Both
  // have to run, in that order, before anything ends the process.
  useEffect(() => onFlushPending(flush), [flush]);

  const [isAddingLink, setIsAddingLink] = useState(false);

  // Only with a selection, which is what a link is made out of. Without one the registry falls through
  // to the global binding and the command palette opens, as in Notion, Linear and Docs. The gate reads
  // `editor.state` at key-press time because a selection changes without re-rendering this component.
  useKeyboardShortcut(
    "Mod+Shift+K",
    () => {
      if (!editor) return;
      editor.view.dom.blur();
      setIsAddingLink(true);
    },
    {
      allowInInputs: true,
      group: "Editor",
      label: "Link selected text",
      scope: "editor",
      when: () => !!editor && !editor.state.selection.empty,
    }
  );

  if (!page) {
    if (loadError) {
      return (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState icon={TriangleAlert} message="Couldn’t open this page">
            <p>{storageErrorUserMessage(loadError, "opening the page")}</p>
            <Button className="mt-1" onClick={retry}>
              Try again
            </Button>
          </EmptyState>
        </div>
      );
    }
    // While a new page loads, render a blank surface; the empty state would flash.
    if (isLoading) {
      return <div className="flex flex-1 flex-col bg-surface-content" />;
    }
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState icon={FileText} message="Select a page to start editing">
          <p>
            or press <Keycap combo="Mod+N" /> to create a new page
          </p>
        </EmptyState>
      </div>
    );
  }

  return (
    <div
      className="group/editor relative flex flex-1 flex-col overflow-hidden bg-surface-content"
      style={{ "--ui-text-scale": editorTextScale(fontSize) } as CSSProperties}
    >
      {page && (
        <MetadataHeader
          key={page.id}
          onAppendToBody={(doc) => {
            const isStillOpen = currentPageIdRef.current === page.id;
            if (!isStillOpen) return false;

            finishOpening();
            return appendDocument(editorRef.current, doc);
          }}
          onFocusEditor={() => !editor?.isDestroyed && editor?.commands.focus()}
          page={page}
        />
      )}
      {editor && <FindContentPopover editor={editor} scroller={scrollContainerRef} />}
      {editor && scroller && !isAddingLink && (
        <FormatToolbar
          editor={editor}
          onAddLink={() => setIsAddingLink(true)}
          scroller={scroller}
        />
      )}
      {editor && <TableToolbar editor={editor} />}
      {editor && (
        <LinkPopover
          editor={editor}
          isAddingLink={isAddingLink}
          onAddingLinkChange={setIsAddingLink}
        />
      )}
      <div
        className="relative isolate flex flex-1 flex-col overflow-y-auto"
        ref={(node) => {
          scrollContainerRef.current = node;
          setScroller(node);
        }}
      >
        <ScrollEdge />
        {/* flex-1 fills the rest of the scroll container so clicks below the text focus the editor */}
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- padding around the editor; clicks delegate focus to the ProseMirror surface which is the real keyboard target */}
        <div
          className={`mx-auto w-full flex-1 ${LINE_WIDTH_CLASS[lineWidth]} cursor-text px-8 pt-3 pb-[33vh]`}
          onMouseDown={(e) => {
            // Only focus editor on direct clicks on the empty padding area,
            // not after drag-selections that end outside text bounds.
            if (e.target === e.currentTarget && !editor?.isFocused) {
              // Defer so the mousedown doesn't interfere with ProseMirror's own handling
              requestAnimationFrame(() => {
                if (!editor || editor.isDestroyed) return;

                finishOpening();
                editor.commands.focus("end");
              });
            }
          }}
          style={{ "--editor-font-size": `${fontSize}px` } as CSSProperties}
        >
          {isReadOnly && (
            <p
              className={cn(
                "mb-3 flex items-center gap-2 rounded-md px-3 py-2 text-text-primary",
                NOTICE_TONES.warning.className
              )}
              role="status"
            >
              <TriangleAlert
                aria-hidden="true"
                className={cn("shrink-0", NOTICE_TONES.warning.iconClassName)}
                size={14}
              />
              <span className="type-ui-sm">
                This page was edited in a newer version of Pikos. Update to edit it.
              </span>
            </p>
          )}
          <EditorContent editor={editor} />
        </div>
        {/* Pinned to the right edge, so a status appearing grows leftward into the margin. */}
        <div className="sticky right-3 bottom-3 z-10 ml-auto flex w-fit items-center gap-1">
          <SaveStatus
            contentSaveError={saveError}
            isSaving={isSaving}
            onRetryContent={retrySave}
            pageId={page.id}
          />
          {editor && <PageInfoPopover editor={editor} page={page} />}
        </div>
      </div>
    </div>
  );
}
