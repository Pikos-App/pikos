import { useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

/**
 * A title's first word. It ends at a hyphen, where a line can break anyway. Scripts written
 * without spaces have none, since their lines break between any two letters.
 */
const FIRST_WORD = /^[^\s\p{Lo}-]+-?/u;

interface TwoLineTitleProps {
  className?: string;
  title: string;
}

/**
 * A block's title over two lines. A first word too wide for the block would break in the middle
 * onto the second line, so the two lines then shorten separately: "Impl…" over "sear…". The word
 * is measured because WebKit counts a box around it as a line of the clamp, which then puts an
 * ellipsis on titles shown whole.
 */
export function TwoLineTitle({ className, title }: TwoLineTitleProps) {
  const titleRef = useRef<HTMLParagraphElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const [isWordCut, setIsWordCut] = useState(false);
  const firstWord = FIRST_WORD.exec(title)?.[0] ?? "";
  const rest = title.slice(firstWord.length);

  useLayoutEffect(() => {
    const word = wordRef.current;
    if (!titleRef.current || !word) return;

    const measure = () => {
      const isBroken = word.getClientRects().length > 1;
      const isShortened = word.scrollWidth > word.clientWidth;
      setIsWordCut((wasCut) => (wasCut ? isShortened : isBroken));
    };
    measure();

    // A new column width or text size resizes the title. The size reaches the page as a CSS
    // variable set after this effect has run.
    const sizes = new ResizeObserver(measure);
    sizes.observe(titleRef.current);
    return () => sizes.disconnect();
  }, [firstWord]);

  // `break-words`: the clamp only ellipsizes where it clamps, so a second-line word wider than the
  // block would be sliced at the edge.
  return (
    <p
      className={cn(className, !isWordCut && "line-clamp-2 break-words")}
      data-block-title
      ref={titleRef}
    >
      <span className={cn(isWordCut && "block truncate")} ref={wordRef}>
        {firstWord}
      </span>
      {isWordCut ? <span className="block truncate">{rest}</span> : rest}
    </p>
  );
}
