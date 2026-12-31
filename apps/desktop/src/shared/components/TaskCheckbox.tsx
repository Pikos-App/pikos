import type { PageStatus } from "@pikos/core";
import { Check, Minus, Repeat2 } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

/**
 * The three sizes a checkbox comes in, each a `calc` against the interface text scale so the box
 * tracks the type beside it. A prop rather than a `className` because a plain `h-3.5` there wins
 * the tailwind-merge and silently pins the box while the calendar's text size moves around it.
 */
const SIZE_CLASS = {
  /** A list row's box, the polish's 14pt. */
  lg: "h-[calc(14px*var(--ui-text-scale,1))] w-[calc(14px*var(--ui-text-scale,1))]",
  md: "h-[calc(1rem*var(--ui-text-scale,1))] w-[calc(1rem*var(--ui-text-scale,1))]",
  sm: "h-[calc(0.875rem*var(--ui-text-scale,1))] w-[calc(0.875rem*var(--ui-text-scale,1))]",
  /** Month chips, and any row too short for the default. */
  xs: "h-[calc(0.75rem*var(--ui-text-scale,1))] w-[calc(0.75rem*var(--ui-text-scale,1))]",
} as const;

/** The list row's 4pt corner on its 14pt box, as a share, so a smaller or clamped box stays a rounded
 *  square instead of closing into a circle. */
const CORNER_CLASS = "rounded-[29%]";

/** How lately a page must have been finished for a box that appears already done to play its tick. */
const JUST_FINISHED_MS = 1500;

function isJustFinished(completedAt: string | null | undefined): boolean {
  if (!completedAt) return false;

  const age = Date.now() - new Date(completedAt).getTime();
  return age >= 0 && age < JUST_FINISHED_MS;
}

interface TaskCheckboxProps {
  /** Done draws a tick and skipped a dash. */
  status: PageStatus;
  onChange: (e: React.MouseEvent) => void;
  /** Option-click on an open box. A plain click is always `onChange`, so nothing is skipped by
   *  accident. */
  onSkip?: ((e: React.MouseEvent) => void) | undefined;
  /** Stroke color for an unchecked box. Pass it whenever the box sits on a colored fill: the default
   *  neutral border sinks into a folder-colored chip, worst on the dark theme. */
  borderColor?: string | undefined;
  as?: "button" | "span";
  size?: keyof typeof SIZE_CLASS;
  /** Ceiling in px, for a box whose container cannot grow to hold it. A calendar block is as tall
   *  as its duration, so a short one is smaller than the scaled box and would clip it to two
   *  slivers of its own border. Clamps the sized class rather than replacing it, so the box still
   *  tracks the type until it runs out of room. */
  maxPx?: number | undefined;
  className?: string | undefined;
  /** For a box on the calendar, where a finished date of a repeating page is a new block, so its box
   *  first appears already done and would never play the tick. */
  completedAt?: string | null | undefined;
  /** Names the page in the button's label, so Voice Control and VoiceOver can tell one row's box
   *  from the next. A span has no label: its interactive parent names the page. */
  pageTitle?: string;
}

export function TaskCheckbox({
  as: Tag = "button",
  borderColor,
  className,
  completedAt,
  maxPx,
  onChange,
  onSkip,
  pageTitle,
  size = "md",
  status,
}: TaskCheckboxProps) {
  // Rendered as a `<span>` the box is nested in an interactive parent (a calendar block <button>),
  // and role="checkbox" there trips axe-core's nested-interactive rule.
  const isSpan = Tag === "span";
  const isOpenBox = status === "not_started";
  const checked = status === "done";
  const skipped = status === "skipped";
  const [shownStatus, setShownStatus] = useState(status);
  const [isTicking, setIsTicking] = useState(() => checked && isJustFinished(completedAt));
  if (shownStatus !== status) {
    setShownStatus(status);
    setIsTicking(checked);
  }

  const verb = isOpenBox ? "Complete" : "Reopen";
  const label = pageTitle ? `${verb} ${pageTitle}` : verb;

  return (
    <Tag
      aria-checked={isSpan ? undefined : skipped ? "mixed" : checked}
      aria-label={isSpan ? undefined : label}
      // The checked look keys off data-checked and the tick off data-ticking (app.css), so a ticked
      // row's copy (shared/motion/listMotion.ts) can tick its box by setting both.
      className={cn(
        "task-checkbox group/box flex shrink-0 items-center justify-center border-[1.5px] [transition:background-color_var(--motion-quick)_var(--ease-out),border-color_var(--motion-quick)_var(--ease-out),scale_80ms_var(--ease-out)] active:scale-[0.86] data-checked:border-muted-foreground/40 data-checked:bg-muted-foreground/40 data-skipped:border-muted-foreground/40 motion-reduce:active:scale-100",
        CORNER_CLASS,
        SIZE_CLASS[size],
        isOpenBox && !borderColor && "border-border-control",
        className
      )}
      data-checked={checked ? "" : undefined}
      data-skipped={skipped ? "" : undefined}
      data-ticking={isTicking ? "" : undefined}
      onAnimationEnd={(e: React.AnimationEvent) => {
        if (e.animationName === "tick-hold") setIsTicking(false);
      }}
      onClick={(e: React.MouseEvent) => {
        e.stopPropagation();
        const isSkipClick = e.altKey && isOpenBox && onSkip;
        if (isSkipClick) onSkip(e);
        else onChange(e);
      }}
      onMouseDown={(e: React.MouseEvent) => e.stopPropagation()}
      role={isSpan ? undefined : "checkbox"}
      style={{
        ...(isOpenBox && borderColor ? { borderColor } : {}),
        ...(maxPx === undefined ? {} : { maxHeight: maxPx, maxWidth: maxPx }),
      }}
      tabIndex={isSpan ? undefined : -1}
    >
      {skipped ? (
        <Minus className="text-muted-foreground" size={9} strokeWidth={2.5} />
      ) : (
        <Check
          className="task-check relative text-white opacity-0 transition-opacity group-data-checked/box:opacity-100"
          size={9}
          strokeWidth={2}
        />
      )}
    </Tag>
  );
}

interface RepeatMarkProps {
  size?: keyof typeof SIZE_CLASS;
  maxPx?: number | undefined;
  className?: string | undefined;
}

/**
 * A repeating occurrence's mark, drawn in the checkbox's place and at its size where the occurrence
 * can't be ticked, so its title starts where a tickable block's does.
 */
export function RepeatMark({ className, maxPx, size = "md" }: RepeatMarkProps) {
  return (
    <span
      className={cn("flex shrink-0 items-center justify-center", SIZE_CLASS[size], className)}
      style={maxPx === undefined ? undefined : { maxHeight: maxPx, maxWidth: maxPx }}
    >
      <Repeat2 aria-label="Repeat" className="size-full" strokeWidth={2} />
    </span>
  );
}
