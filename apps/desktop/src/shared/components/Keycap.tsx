import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";
import { comboLabel } from "@/shared/keyboard/formatCombo";

const TONE_CLASS = {
  default:
    "h-[calc(18px*var(--ui-text-scale,1))] border-border-hairline-strong text-text-secondary",
  /** On the tooltip, which draws in the text colour. */
  inverse: "h-[calc(16px*var(--ui-text-scale,1))] border-background/30 text-background/80",
  /** Inside a filled button, beside its label. */
  onFill: "h-[calc(16px*var(--ui-text-scale,1))] border-white/40 text-white/90",
  /** A list of shortcuts, as Settings' and the command palette's are: the glyphs alone, as a menu
   *  writes them, since a cap on every row draws a column of boxes. */
  plain: "border-transparent px-0 text-base font-normal tracking-[0.04em] text-text-tertiary",
};

/** A shortcut as one cap: the system font at 11/500, a hairline and no fill, the whole combo in
 *  it with its modifiers in the platform's order (formatCombo). */
export function Keycap({
  className,
  combo,
  tone = "default",
  ...props
}: ComponentProps<"kbd"> & {
  combo: string;
  tone?: keyof typeof TONE_CLASS;
}) {
  return (
    <kbd
      {...props}
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border px-[calc(5px*var(--ui-text-scale,1))] font-sans text-xs leading-none font-medium tracking-[0.02em] whitespace-nowrap",
        TONE_CLASS[tone],
        className
      )}
    >
      <span className="label-lift">{comboLabel(combo)}</span>
    </kbd>
  );
}
