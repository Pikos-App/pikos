import type { QuickAddHighlightToken } from "@pikos/core";
import { useRef, useState } from "react";
import type React from "react";

import { cn } from "@/lib/utils";

import { QuickAddSentence } from "./QuickAddSentence";

interface QuickAddInputProps extends React.ComponentProps<"input"> {
  /** The colour of the folder the text names, which its pill takes; grey when it names none. */
  folderColor: string | null;
  /** The line's type and padding, which the words drawn behind the input share. */
  textClassName: string;
  tokens: QuickAddHighlightToken[];
  value: string;
}

/**
 * A field read as Quick Add reads a line, with the words the parser read drawn as pills where they were typed.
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
  textClassName,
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
          className={cn("pointer-events-none absolute inset-0 text-foreground", textClassName)}
        >
          <div
            className="flex h-full items-center overflow-hidden whitespace-pre"
            ref={(node) => {
              backdropRef.current = node;
              const input = node?.parentElement?.nextElementSibling;
              if (node && input instanceof HTMLInputElement) node.scrollLeft = input.scrollLeft;
            }}
          >
            <QuickAddSentence folderColor={folderColor} tokens={tokens} value={value} />
          </div>
        </div>
      )}
      <input
        {...inputProps}
        className={cn(
          "relative w-full bg-transparent text-foreground caret-foreground outline-none",
          textClassName,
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
