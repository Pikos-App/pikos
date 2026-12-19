import { useState } from "react";

import { cn } from "@/lib/utils";
import { prefersReducedMotion } from "@/shared/reducedMotion";

interface Leaving {
  label: string;
  /** Which way the count went, so it rolls down for one fewer and up for one more. */
  direction: "down" | "up";
}

/**
 * A count that rolls to its new number: the old one slides out and fades while the new one slides
 * in from the other side, readable from its first frame. Only a number already on screen rolls, so
 * counts arriving at startup appear still. With Reduce Motion the number just swaps.
 */
export function RollingCount({
  className,
  label = undefined,
  value,
}: {
  value: number;
  /** What to show, when it isn't the number itself, such as "99+". */
  label?: string | undefined;
  className?: string;
}) {
  const text = label ?? String(value);
  // `turn` keys the pair, so a count that changes again mid-roll restarts with the new pair.
  const [shown, setShown] = useState({ text, turn: 0, value });
  const [leaving, setLeaving] = useState<Leaving | null>(null);

  const isNewText = text !== shown.text;
  if (isNewText) {
    setShown({ text, turn: shown.turn + 1, value });
    setLeaving(
      prefersReducedMotion()
        ? null
        : { direction: value < shown.value ? "down" : "up", label: shown.text }
    );
  }

  return (
    <span className={cn("inline-grid overflow-hidden tabular-nums", className)}>
      {leaving && (
        <span
          aria-hidden
          className={cn("[grid-area:1/1]", `animate-count-out-${leaving.direction}`)}
          key={`out-${shown.turn}`}
          onAnimationEnd={() => setLeaving(null)}
        >
          {leaving.label}
        </span>
      )}
      <span
        className={cn("[grid-area:1/1]", leaving && `animate-count-in-${leaving.direction}`)}
        key={`in-${shown.turn}`}
      >
        {text}
      </span>
    </span>
  );
}
