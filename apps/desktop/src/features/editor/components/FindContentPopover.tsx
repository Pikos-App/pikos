import { docMatches, wordsToFind } from "@pikos/editor-schema/find";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "@/shared/components/field";
import { FLOATING_CLASS } from "@/shared/components/floatingPanel";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";

import { useFindDecorations } from "../hooks/useFindDecorations";
import { registerFindCommands } from "../utils/pageMenu";

interface FindContentPopoverProps {
  editor: Editor;
  scroller: RefObject<HTMLElement | null>;
}

export function FindContentPopover({ editor, scroller }: FindContentPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const drawMatches = useFindDecorations(editor, scroller, isOpen);

  function selectedText(): string {
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, " ");
  }

  function show(withQuery?: string) {
    setIsOpen(true);
    if (withQuery !== undefined) {
      setQuery(withQuery);
      setActiveIndex(0);
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function handleOpen() {
    const selected = selectedText();
    const MAX_AUTO_POPULATE_LENGTH = 100;
    const fillsQuery = selected !== "" && selected.length <= MAX_AUTO_POPULATE_LENGTH;
    show(fillsQuery ? selected : undefined);
  }

  useKeyboardShortcut("Mod+F", handleOpen, {
    allowInInputs: true,
    group: "Editor",
    label: "Find in page",
  });

  // Close when focus leaves the popover (covers click-outside and tab-away).
  // relatedTarget can be null on macOS button clicks — treat that as "still
  // inside" and let a follow-up blur (if any) handle it.
  function handleFocusOut(e: React.FocusEvent) {
    if (
      popoverRef.current &&
      e.relatedTarget &&
      !popoverRef.current.contains(e.relatedTarget as Node)
    ) {
      handleClose();
    }
  }

  const { totalMatches } = useEditorState({
    editor,
    selector: (ctx) => ({
      totalMatches: docMatches(ctx.editor.state.doc, query).length,
    }),
  });

  const clamped = totalMatches > 0 ? activeIndex % totalMatches : 0;

  function syncDecorations(q: string, idx: number, isOpening = false) {
    if (editor.isDestroyed) return;
    drawMatches(q, idx, isOpening);
    if (q) {
      requestAnimationFrame(() => {
        document
          .querySelector(".find-match-active")
          ?.scrollIntoView({ behavior: "instant", block: isOpening ? "center" : "nearest" });
      });
    }
  }

  function openWith(words: string) {
    const toFind = wordsToFind(editor.state.doc, words);
    show(toFind);
    syncDecorations(toFind, 0, true);
  }

  function handleQueryChange(newQuery: string) {
    setQuery(newQuery);
    setActiveIndex(0);
    syncDecorations(newQuery, 0);
  }

  function handleClose() {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(0);
    syncDecorations("", 0);
  }

  function handleNext() {
    if (totalMatches === 0) return;
    const next = (activeIndex + 1) % totalMatches;
    setActiveIndex(next);
    syncDecorations(query, next);
  }

  function handlePrev() {
    if (totalMatches === 0) return;
    const prev = (activeIndex - 1 + totalMatches) % totalMatches;
    setActiveIndex(prev);
    syncDecorations(query, prev);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      handleClose();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) handlePrev();
      else handleNext();
    }
  }

  useEffect(() =>
    registerFindCommands({
      next: () => (isOpen ? handleNext() : handleOpen()),
      open: handleOpen,
      openWith,
      previous: () => (isOpen ? handlePrev() : handleOpen()),
      useSelection: () => {
        const selected = selectedText();
        if (selected !== "") show(selected);
      },
    })
  );

  if (!isOpen) return null;

  return (
    <div
      className={cn("absolute top-2 right-3 z-10 flex items-center gap-1 p-[4px]", FLOATING_CLASS)}
      onBlur={handleFocusOut}
      ref={popoverRef}
    >
      <input
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className={cn(FIELD_CLASS, "w-[calc(12rem*var(--ui-text-scale,1))]")}
        onChange={(e) => handleQueryChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Find…"
        ref={inputRef}
        spellCheck={false}
        value={query}
      />
      <span className="min-w-[4rem] text-center text-xs text-muted-foreground tabular-nums">
        {query ? `${totalMatches > 0 ? clamped + 1 : 0} of ${totalMatches}` : ""}
      </span>
      <TooltipIconButton
        disabled={totalMatches === 0}
        icon={<ChevronUp size={16} />}
        label="Previous match"
        onClick={handlePrev}
      />
      <TooltipIconButton
        disabled={totalMatches === 0}
        icon={<ChevronDown size={16} />}
        label="Next match"
        onClick={handleNext}
      />
      <TooltipIconButton icon={<X size={16} />} label="Close find" onClick={handleClose} />
    </div>
  );
}
