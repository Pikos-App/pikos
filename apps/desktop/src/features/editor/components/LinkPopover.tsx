import { withLinkScheme } from "@pikos/core";
import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useEditorState } from "@tiptap/react";
import { Check, Copy, ExternalLink, Pencil, Unlink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "@/shared/components/field";
import { FLOATING_CLASS } from "@/shared/components/floatingPanel";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const log = createLogger("LinkPopover");

const linkedWordsKey = new PluginKey("linkedWords");

/** Marks the selection while the link field has focus, since the browser hides an unfocused one. */
const linkedWordsPlugin = new Plugin({
  key: linkedWordsKey,
  props: {
    decorations({ doc, selection }) {
      return DecorationSet.create(doc, [
        Decoration.inline(selection.from, selection.to, { class: "linked-words" }),
      ]);
    },
  },
});

interface LinkPopoverProps {
  editor: Editor;
  isAddingLink: boolean;
  onAddingLinkChange: (adding: boolean) => void;
}

function getLinkMarkStart(editor: Editor): number | null {
  const { state } = editor;
  const { from } = state.selection;
  const linkMarkType = state.schema.marks["link"];
  if (!linkMarkType) return null;

  const anchorPos = state.doc
    .resolve(from)
    .marks()
    .some((m) => m.type === linkMarkType)
    ? from
    : from - 1;

  if (anchorPos < 0) return null;

  let markStart = anchorPos;
  while (markStart > 0) {
    const marks = state.doc.resolve(markStart - 1).marks();
    if (!marks.some((m) => m.type === linkMarkType)) break;
    markStart--;
  }
  return markStart;
}

function getAnchorRect(editor: Editor, isLink: boolean): DOMRect | null {
  if (isLink) {
    // Use the mark's start position in the doc — stable at all cursor positions
    // including end-of-link boundaries where DOM lookups can misfire.
    const markStart = getLinkMarkStart(editor);
    if (markStart !== null) {
      const coords = editor.view.coordsAtPos(markStart);
      return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top);
    }
  }
  const { from } = editor.state.selection;
  const coords = editor.view.coordsAtPos(from);
  return new DOMRect(coords.left, coords.top, 0, coords.bottom - coords.top);
}

function computePopoverPos(
  isVisible: boolean,
  editor: Editor,
  isLink: boolean,
  _selectionFrom: number,
  _posVersion: number
): { top: number; left: number; isAbove: boolean } | null {
  if (!isVisible) return null;
  const rect = getAnchorRect(editor, isLink);
  if (!rect) return null;
  const POPOVER_WIDTH = 320;
  // The edit row's height, input and padding included; the view row is shorter.
  const POPOVER_HEIGHT = 48;
  const EDGE_PADDING = 8;
  const GAP = 6;
  let left = rect.left;
  if (left + POPOVER_WIDTH > window.innerWidth - EDGE_PADDING) {
    left = window.innerWidth - POPOVER_WIDTH - EDGE_PADDING;
  }
  if (left < EDGE_PADDING) left = EDGE_PADDING;

  // Above the line, so the popover never covers the lines that follow the link.
  const fitsAbove = rect.top - GAP - POPOVER_HEIGHT >= EDGE_PADDING;
  if (fitsAbove) return { isAbove: true, left, top: rect.top - GAP };

  return { isAbove: false, left, top: rect.bottom + GAP };
}

function truncateUrl(url: string, max = 40): string {
  if (url.length <= max) return url;
  return url.slice(0, max - 1) + "\u2026";
}

export function LinkPopover({ editor, isAddingLink, onAddingLinkChange }: LinkPopoverProps) {
  const [editMode, setEditMode] = useState(false);
  const [urlValue, setUrlValue] = useState("");
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const { editorFocused, isLink, linkHref, selectionEmpty, selectionFrom } = useEditorState({
    editor,
    selector: (ctx) => {
      const { state } = ctx.editor;
      const { from } = state.selection;
      const linkMarkType = state.schema.marks["link"];

      // Check the document directly — not stored marks, not the DOM.
      // Stored marks persist on the cursor after deletion and would give a false positive.
      let hasLinkInDoc = false;
      let href = "";
      if (linkMarkType) {
        // Check only at `from` — checking from-1 would falsely show the popover
        // when the cursor is on a trailing space just after the link boundary.
        const positions = [from];
        for (const pos of positions) {
          const mark = state.doc
            .resolve(pos)
            .marks()
            .find((m) => m.type === linkMarkType);
          if (mark) {
            hasLinkInDoc = true;
            href = (mark.attrs["href"] as string) ?? "";
            break;
          }
        }
      }

      return {
        editorFocused: ctx.editor.isFocused,
        isLink: hasLinkInDoc,
        linkHref: href,
        selectionEmpty: state.selection.empty,
        selectionFrom: from,
      };
    },
  });

  const showViewMode = isLink && selectionEmpty && editorFocused && !editMode && !isAddingLink;
  const showEditMode = editMode || isAddingLink;
  const isVisible = showViewMode || showEditMode;

  const [prevIsAddingLink, setPrevIsAddingLink] = useState(false);
  if (isAddingLink && !prevIsAddingLink) {
    setPrevIsAddingLink(true);
    setEditMode(true);
    setUrlValue(isLink ? linkHref : "");
  } else if (!isAddingLink && prevIsAddingLink) {
    setPrevIsAddingLink(false);
  }

  useEffect(() => {
    if (editMode) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [editMode]);

  useEffect(() => {
    if (!isAddingLink) return;

    editor.registerPlugin(linkedWordsPlugin);
    return () => {
      if (!editor.isDestroyed) editor.unregisterPlugin(linkedWordsKey);
    };
  }, [editor, isAddingLink]);

  function close() {
    setEditMode(false);
    setCopied(false);
    onAddingLinkChange(false);
  }

  useEffect(() => {
    if (!isVisible) return;

    function handleMouseDown(e: MouseEvent) {
      if (popoverRef.current?.contains(e.target as Node)) return;
      if ((e.target as HTMLElement).closest?.("[data-format-toolbar]")) return;
      close();
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [isVisible, editor, close]);

  useEffect(() => {
    if (!showEditMode) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        editor.commands.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [showEditMode, editor, close]);

  const handleApply = () => {
    const href = withLinkScheme(urlValue);
    if (!href) return;

    if (isLink) {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    } else {
      if (!editor.state.selection.empty) {
        editor.chain().focus().setLink({ href }).run();
      } else {
        editor.chain().focus().insertContent(`<a href="${href}">${href}</a>`).run();
      }
    }

    setEditMode(false);
    onAddingLinkChange(false);
  };

  const handleEdit = () => {
    setUrlValue(linkHref);
    setEditMode(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const handleUnlink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    close();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(linkHref);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      log.warn("clipboard write failed", err);
    }
  };

  const handleOpen = () => {
    void getPlatform().openExternal(linkHref);
  };

  // Position is derived during render from editor state. A version counter
  // triggers re-renders on scroll/resize so the position stays current.
  const [posVersion, setPosVersion] = useState(0);

  useEffect(() => {
    if (!isVisible) return;

    function bump() {
      setPosVersion((v) => v + 1);
    }

    const scrollContainer = editor.view.dom.closest(".overflow-y-auto");
    scrollContainer?.addEventListener("scroll", bump);
    window.addEventListener("resize", bump);
    return () => {
      scrollContainer?.removeEventListener("scroll", bump);
      window.removeEventListener("resize", bump);
    };
  }, [isVisible, editor]);

  const pos = computePopoverPos(isVisible, editor, isLink, selectionFrom, posVersion);

  // Suppress unused-read lint — posVersion is only used to trigger recalculation
  void posVersion;

  if (!isVisible || !pos) return null;

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- preventDefault on mousedown is the standard pattern for preventing editor blur; popover content provides its own keyboard surface
    <div
      className={cn("link-popover", FLOATING_CLASS)}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      ref={popoverRef}
      style={{
        left: pos.left,
        top: pos.top,
        transform: pos.isAbove ? "translateY(-100%)" : undefined,
      }}
    >
      {showEditMode ? (
        <div className="flex items-center gap-1.5">
          <input
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className={cn(FIELD_CLASS, "min-w-[200px] flex-1")}
            onChange={(e) => setUrlValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleApply();
              }
            }}
            placeholder="Paste or type a URL…"
            ref={inputRef}
            spellCheck={false}
            type="url"
            value={urlValue}
          />
          <TooltipIconButton
            className="text-action hover:text-action"
            icon={<Check size={16} />}
            label="Apply"
            onClick={handleApply}
          />
          {isLink && (
            <TooltipIconButton
              icon={<Unlink size={16} />}
              label="Remove link"
              onClick={handleUnlink}
            />
          )}
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <button className="link-popover-url" onClick={handleOpen} type="button">
                {truncateUrl(linkHref)}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{linkHref}</TooltipContent>
          </Tooltip>
          <div className="link-popover-divider" />
          <TooltipIconButton
            icon={<ExternalLink size={16} />}
            label="Open link"
            onClick={handleOpen}
          />
          <TooltipIconButton
            icon={copied ? <Check size={16} /> : <Copy size={16} />}
            label="Copy URL"
            onClick={() => void handleCopy()}
          />
          <TooltipIconButton icon={<Pencil size={16} />} label="Edit link" onClick={handleEdit} />
          <TooltipIconButton
            icon={<Unlink size={16} />}
            label="Remove link"
            onClick={handleUnlink}
          />
        </div>
      )}
    </div>
  );
}
