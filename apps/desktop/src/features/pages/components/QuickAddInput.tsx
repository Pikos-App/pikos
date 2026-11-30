import type { QuickAddHighlightKind, QuickAddHighlightToken } from "@pikos/core";
import { useRef, useState } from "react";
import type React from "react";

import { cn } from "@/lib/utils";

/** A pill's padding is cancelled by an equal negative margin, so it widens the fill without moving a letter. */
const PILL_CLASS = "-mx-0.5 rounded-[4px] px-0.5";

const KIND_CLASS: Record<QuickAddHighlightKind, string> = {
  folder: cn(PILL_CLASS, "bg-surface-chip"),
  note: "text-subtle",
  priority: cn(PILL_CLASS, "bg-due-soon/15 text-due-soon"),
  tag: cn(PILL_CLASS, "bg-surface-chip text-muted-foreground"),
  when: cn(PILL_CLASS, "bg-interactive-primary/15 text-action"),
};

interface QuickAddInputProps extends React.ComponentProps<"input"> {
  /** The colour of the folder the text names, which its pill takes; grey when it names none. */
  folderColor: string | null;
  tokens: QuickAddHighlightToken[];
  value: string;
}

/**
 * The quick-add field, with the words the parser read drawn as pills where they were typed.
 *
 * An `<input>` can't colour part of its value, so a backdrop draws the same text in spans and the
 * input's own text is transparent over it, keeping its caret and selection. Font, padding and
 * horizontal scroll must match exactly or the pills slide off their words. While an IME is
 * composing, the backdrop steps aside and the input draws its own text, so the composition
 * underline and candidate text stay visible.
 */
export function QuickAddInput({
  className,
  folderColor,
  onCompositionEnd,
  onCompositionStart,
  onScroll,
  tokens,
  value,
  ...inputProps
}: QuickAddInputProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const [isComposing, setIsComposing] = useState(false);
  const showsBackdrop = !isComposing && tokens.length > 0;

  return (
    <div className="relative">
      {showsBackdrop && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center overflow-hidden text-2xl whitespace-pre text-foreground"
          ref={(node) => {
            backdropRef.current = node;
            const input = node?.nextElementSibling;
            if (node && input instanceof HTMLInputElement) node.scrollLeft = input.scrollLeft;
          }}
        >
          <span>{segments(value, tokens, folderColor)}</span>
        </div>
      )}
      <input
        {...inputProps}
        className={cn(
          "relative w-full bg-transparent text-2xl text-foreground caret-foreground outline-none",
          showsBackdrop && "text-transparent",
          className
        )}
        onCompositionEnd={(event) => {
          setIsComposing(false);
          onCompositionEnd?.(event);
        }}
        onCompositionStart={(event) => {
          setIsComposing(true);
          onCompositionStart?.(event);
        }}
        onScroll={(event) => {
          if (backdropRef.current) backdropRef.current.scrollLeft = event.currentTarget.scrollLeft;
          onScroll?.(event);
        }}
        value={value}
      />
    </div>
  );
}

function segments(
  value: string,
  tokens: QuickAddHighlightToken[],
  folderColor: string | null
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.start > cursor) nodes.push(value.slice(cursor, token.start));

    const isColouredFolder = token.kind === "folder" && folderColor !== null;
    nodes.push(
      <span
        className={KIND_CLASS[token.kind]}
        data-token={token.kind}
        key={token.start}
        style={
          isColouredFolder
            ? { backgroundColor: `color-mix(in srgb, ${folderColor} 22%, transparent)` }
            : undefined
        }
      >
        {value.slice(token.start, token.end)}
      </span>
    );
    cursor = token.end;
  }

  if (cursor < value.length) nodes.push(value.slice(cursor));

  return nodes;
}
